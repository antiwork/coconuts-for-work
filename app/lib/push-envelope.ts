// Both ends of the envelope that app/notification-service/PushEnvelope.swift opens on iPhone: Android opens an envelope,
// and the company seals one. One authenticated HPKE message per
// envelope (RFC 9180 sections 4, 5 and 6). The tunnel already supplies all four primitives.
import { concat, hmac, noPause, open, publicKeyOf, random, seal, sha256, x25519, type Pause } from './crypto';
import { text, toHex, utf8 } from './tunnel';

export type Envelope = { version: number; id: string; keyId: string; expires: number; encapsulatedKey: string; ciphertext: string };
type Alert = { title: string; body: string; tag: string; navigate: string };

const decode = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const encode = (data: Uint8Array): string => btoa(String.fromCharCode(...data));
const empty = new Uint8Array();
// X25519 (0x0020), HKDF-SHA256 (0x0001) and ChaCha20-Poly1305 (0x0003).
const kem = concat(utf8('HPKE-v1KEM'), Uint8Array.of(0, 32));
const suite = concat(utf8('HPKE-v1HPKE'), Uint8Array.of(0, 32, 0, 1, 0, 3));
const extract = (prefix: Uint8Array, label: string, input: Uint8Array, salt: Uint8Array = empty): Uint8Array =>
  hmac(salt, concat(prefix, utf8(label), input));
// Each output in this suite fits in the first HKDF block.
const expand = (prefix: Uint8Array, key: Uint8Array, label: string, info: Uint8Array, size: number): Uint8Array =>
  hmac(key, concat(Uint8Array.of(0, size), prefix, utf8(label), info, Uint8Array.of(1))).slice(0, size);

const infoOf = ({ id, keyId, expires }: Pick<Envelope, 'id' | 'keyId' | 'expires'>) => utf8(`coconut-push-v1:${id}:${keyId}:${expires}`);
// The key and the nonce of one envelope, in the authenticated mode (2).
const keysOf = (dh: Uint8Array, ephemeral: Uint8Array, recipient: Uint8Array, sender: Uint8Array, info: Uint8Array) => {
  const shared = expand(kem, extract(kem, 'eae_prk', dh), 'shared_secret', concat(ephemeral, recipient, sender), 32);
  const context = concat(Uint8Array.of(2), extract(suite, 'psk_id_hash', empty), extract(suite, 'info_hash', info));
  const root = extract(suite, 'secret', empty, shared);
  return [expand(suite, root, 'key', context, 32), expand(suite, root, 'base_nonce', context, 12)];
};

// `sender` is the private key of the company and `to` the public key of the phone.
export async function sealNotification(payload: object, to: string, sender: Uint8Array, id: string, expires: number): Promise<Envelope> {
  const recipient = decode(to), secret = random(32), ephemeral = await publicKeyOf(secret), keyId = toHex(sha256(recipient));
  const info = infoOf({ id, keyId, expires }), dh = concat(await x25519(secret, recipient), await x25519(sender, recipient));
  const [key, nonce] = keysOf(dh, ephemeral, recipient, await publicKeyOf(sender), info);
  return { version: 1, id, keyId, expires, encapsulatedKey: encode(ephemeral), ciphertext: encode(await seal(key, nonce, utf8(JSON.stringify(payload)), info, noPause)) };
}

// A data message is untrusted until it opens with this phone's key and the paired Mac's sender key.
// A stale pairing, expired message or failed authentication shows nothing, even on the lock screen.
export async function openNotification(data: string, kept: string | null | undefined, device: string,
  now: number, pause: Pause): Promise<Alert | 'widgets' | null> {
  if (!device || !kept || !Number.isFinite(now) || now <= 0 || data.length > 8192) return null;
  try {
    const keys = JSON.parse(kept);
    if (keys.deviceId !== device || !keys.sender) return null;
    const packet: Envelope = JSON.parse(JSON.parse(data).coconut_encrypted);
    if (packet.version !== 1 || typeof packet.id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(packet.id)
        || !Number.isSafeInteger(packet.expires) || packet.expires * 1000 <= now) return null;
    const recipient = decode(keys.publicKey);
    const keyId = toHex(sha256(recipient));
    if (recipient.length !== 32 || packet.keyId !== keyId) return null;
    const secret = decode(keys.privateKey), sender = decode(keys.sender), ephemeral = decode(packet.encapsulatedKey);
    const ciphertext = decode(packet.ciphertext);
    if (ciphertext.length < 16 || ciphertext.length > 2216) return null;
    const info = infoOf(packet);
    const dh = concat(await x25519(secret, ephemeral, pause), await x25519(secret, sender, pause));
    const [key, nonce] = keysOf(dh, ephemeral, recipient, sender, info);
    const clear = await open(key, nonce, ciphertext, info, pause);
    if (!clear) return null;
    const payload = JSON.parse(text(clear));
    if (payload.coconut?.device_id !== device) return null;
    if (payload.coconut.version === 1 && payload.coconut.kind === 'widgets') return 'widgets';
    const alert = payload.aps?.alert;
    const navigate = payload.navigate;
    if (typeof alert?.title !== 'string' || typeof alert.body !== 'string'
        || typeof navigate !== 'string' || !(navigate.startsWith('/session/') || navigate.startsWith('/chat/') || navigate.startsWith('/issue/')) || !navigate.endsWith('&device=' + encodeURIComponent(device))) return null;
    return { title: alert.title, body: alert.body, tag: packet.id, navigate };
  } catch {
    return null;
  }
}
