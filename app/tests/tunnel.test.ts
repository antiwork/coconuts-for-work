import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAME, frame, Handshake, newKeys, utf8, type Frame } from '../lib/tunnel';
import { publicKeyOf, sha256 } from '../lib/crypto';
import { respond } from '../service/responder';

const hex = (u: Uint8Array): string => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');

test('the first message of the handshake is the one of the Exact app, for a session and for a pairing', async () => {
  // Fixed keys: the phone 7s, the Mac 9s, the ephemeral key 1s. The curve library draws 16 random bytes of its own,
  // which change nothing in the message. The values are those of exact/tunnel.ts on 2026-12-16.
  const privateKey = new Uint8Array(32).fill(7);
  const keys = { privateKey, publicKey: await publicKeyOf(privateKey) };
  const macKey = await publicKeyOf(new Uint8Array(32).fill(9));
  const real = crypto.getRandomValues.bind(crypto);
  const first = async (psk: Uint8Array | null): Promise<string> => {
    crypto.getRandomValues = (<T extends ArrayBufferView | null>(array: T): T =>
      array instanceof Uint8Array && array.length === 32 ? (array.fill(1) as unknown as T) : real(array as never) as T) as typeof crypto.getRandomValues;
    try {
      return hex(sha256(await new Handshake(keys, macKey, psk).first()));
    } finally {
      crypto.getRandomValues = real;
    }
  };
  assert.equal(await first(null), '06db604ad7ca82ad77585d1ed4d3b1dab97395f38ed2ef78b94783461a8fce8e');
  assert.equal(await first(new Uint8Array(32).fill(3)), '7c8134f92f92cbe7d04789c52cbfce8dc2287679aa4e44a8ade1aec62da22889');
});

test('the end of the Mac answers a phone, for a session and for a pairing, and both ends change their keys together', async () => {
  const mac = await newKeys(), phone = await newKeys();
  for (const psk of [null, new Uint8Array(32).fill(3)]) {
    const handshake = new Handshake(phone, mac.publicKey, psk);
    const first = await handshake.first();
    await assert.rejects(respond(mac, first, psk, () => false), /not paired/);
    await assert.rejects(respond(mac, first, new Uint8Array(32).fill(4), () => true).then(({ reply }) => handshake.finish(reply)));
    const again = new Handshake(phone, mac.publicKey, psk);
    const { peer, reply, session: there } = await respond(mac, await again.first(), psk, () => true);
    const here = await again.finish(reply);
    assert.equal(hex(peer), hex(phone.publicKey));
    assert.equal(hex(there.handshakeHash), hex(here.handshakeHash));
    const pass = async (from: typeof here, to: typeof here, f: Frame): Promise<(Frame | null)[]> => {
      const read = [];
      for (const { bytes, after } of await from.seal(f)) {
        from.went(after);
        read.push(await to.open(bytes));
      }
      return read;
    };
    const ping = frame(FRAME.ping, 5, utf8('one'));
    assert.deepEqual(await pass(there, here, ping), [ping]);
    assert.deepEqual(await pass(there, here, frame(FRAME.rekey, 0)), [null]);
    assert.deepEqual(await pass(there, here, ping), [ping]);
    assert.deepEqual(await pass(here, there, ping), [ping]);
  }
});
