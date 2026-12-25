// The Mac's end of a Noise handshake with a phone, as docs/relay-transport.md defines it. The phone is always the
// initiator (`Handshake` in ../lib/tunnel). Both ends share the ciphers and the frames of that file.
import { concat, noiseHkdf, x25519 } from '../lib/crypto';
import { Cipher, newKeys, Session, SymmetricState, type Keys } from '../lib/tunnel';

const EMPTY = new Uint8Array(0);

// Reads message 1 (`-> e, es, s, ss`) and gives message 2 (`<- e, ee, se[, psk]`) with the session after it. `allow`
// gets the static key of the phone before anything is answered: a phone that it refuses gets no message.
export async function respond(keys: Keys, message: Uint8Array, psk: Uint8Array | null, allow: (peer: Uint8Array) => boolean): Promise<{ peer: Uint8Array; reply: Uint8Array; session: Session }> {
  if (message.length !== 96) throw new Error('The first message of the phone is not valid.');
  const state = new SymmetricState(psk ? 'Noise_IKpsk2_25519_ChaChaPoly_SHA256' : 'Noise_IK_25519_ChaChaPoly_SHA256');
  state.mixHash(EMPTY);
  state.mixHash(keys.publicKey);
  const remote = message.slice(0, 32);
  state.mixHash(remote);
  if (psk) state.mixKey(remote);
  state.mixKey(await x25519(keys.privateKey, remote));
  const peer = await state.decryptAndHash(message.slice(32, 80));
  state.mixKey(await x25519(keys.privateKey, peer));
  await state.decryptAndHash(message.slice(80));
  if (!allow(peer)) throw new Error('The phone is not paired.');

  const ephemeral = await newKeys();
  state.mixHash(ephemeral.publicKey);
  if (psk) state.mixKey(ephemeral.publicKey);
  state.mixKey(await x25519(ephemeral.privateKey, remote));
  state.mixKey(await x25519(ephemeral.privateKey, peer));
  if (psk) state.mixKeyAndHash(psk);
  const reply = concat(ephemeral.publicKey, await state.encryptAndHash(EMPTY));
  const [receive, send] = noiseHkdf(state.chainingKey, EMPTY, 2);
  return { peer, reply, session: new Session(new Cipher(send), new Cipher(receive), state.hash) };
}
