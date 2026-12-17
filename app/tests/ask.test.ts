import assert from 'node:assert/strict';
import test from 'node:test';
import { ask, changeSession } from '../lib/data';
import { Handshake } from '../lib/tunnel';
import { publicKeyOf, sha256 } from '../lib/crypto';
import type { Mac } from '../lib/mac';

type Call = { method: string; path: string; body: unknown };
const hex = (u: Uint8Array): string => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');

// A Mac that answers `METHOD path` from `routes`; a number is a refusal with that status, a missing route a 404.
const macOf = (routes: Record<string, unknown>): { mac: Mac; calls: Call[] } => {
  const calls: Call[] = [];
  const send = (method: string, path: string, body: unknown) => {
    calls.push({ method, path, body });
    const found = routes[`${method} ${path}`] ?? 404;
    return typeof found === 'number' ? Promise.reject(Object.assign(new Error('refused'), { status: found })) : Promise.resolve(found);
  };
  return { mac: { send } as unknown as Mac, calls };
};
test('watch makes a working widget with the chosen repository and a change keeps its ID', async () => {
  const widget = { id: 'ask:9', title: 'Cash?', question: 'Cash?', state: 'working', by: { name: 'Ann', member: 'ann' } };
  const { mac, calls } = macOf({ 'POST /v1/bento': { widget }, 'POST /v1/sessions/ask%3A9': widget });
  const made = await ask(mac, 'Cash?', 'acme/shop');
  assert.deepEqual(made, widget);
  assert.deepEqual(await changeSession(mac, made.id, 'Use dollars'), widget);
  await ask(mac, 'Churn?', null);
  assert.deepEqual(calls, [
    { method: 'POST', path: '/v1/bento', body: { text: 'Cash?', repo: 'acme/shop' } },
    { method: 'POST', path: '/v1/sessions/ask%3A9', body: { text: 'Use dollars' } },
    { method: 'POST', path: '/v1/bento', body: { text: 'Churn?' } },
  ]);
});

test('a refusal never starts a second request', async () => {
  for (const status of [404, 409, 500]) {
    const { mac, calls } = macOf({ 'POST /v1/bento': status });
    await assert.rejects(ask(mac, 'Cash?'), { status });
    assert.equal(calls.length, 1);
  }
});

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
