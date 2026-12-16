import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 as curve } from '@noble/curves/ed25519.js';
import { hmac as nobleHmac } from '@noble/hashes/hmac.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';

export type Pause = () => Promise<void>;
export const noPause: Pause = () => Promise.resolve();

export const random = (length: number): Uint8Array => crypto.getRandomValues(new Uint8Array(length));

export const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export const sha256 = (data: Uint8Array): Uint8Array => nobleSha256(data);
export const hmac = (key: Uint8Array, data: Uint8Array): Uint8Array => nobleHmac(nobleSha256, key, data);

export const derive = (input: Uint8Array, label: string): Uint8Array =>
  hmac(hmac(new Uint8Array(32), input), concat(new TextEncoder().encode(label), Uint8Array.of(1)));

export function noiseHkdf(chainingKey: Uint8Array, input: Uint8Array, outputs: 2 | 3): Uint8Array[] {
  const temp = hmac(chainingKey, input);
  const first = hmac(temp, Uint8Array.of(1));
  const second = hmac(temp, concat(first, Uint8Array.of(2)));
  return outputs === 2 ? [first, second] : [first, second, hmac(temp, concat(second, Uint8Array.of(3)))];
}

export async function seal(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, ad: Uint8Array, _pause: Pause = noPause): Promise<Uint8Array> {
  return chacha20poly1305(key, nonce, ad).encrypt(plaintext);
}

export async function open(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array, ad: Uint8Array, _pause: Pause = noPause): Promise<Uint8Array | null> {
  try {
    return chacha20poly1305(key, nonce, ad).decrypt(sealed);
  } catch {
    return null;
  }
}

export async function x25519(privateKey: Uint8Array, publicKey: Uint8Array, _pause: Pause = noPause): Promise<Uint8Array> {
  return curve.getSharedSecret(privateKey, publicKey);
}

export const publicKeyOf = async (privateKey: Uint8Array, _pause: Pause = noPause): Promise<Uint8Array> => curve.getPublicKey(privateKey);
