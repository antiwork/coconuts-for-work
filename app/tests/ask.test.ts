import assert from 'node:assert/strict';
import test from 'node:test';
import { ask, type Bento } from '../lib/data';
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
const bento = { room: 'r 1', agent: { id: 'gus', name: 'Gus' }, me: { id: 'ann', name: 'Ann' } } as Bento;
const widgets = '/v1/team/rooms/r%201/widgets';

test('the ask makes a widget on the Mac, with the GitHub repository when one is chosen', async () => {
  const { mac, calls } = macOf({ [`POST ${widgets}`]: { widget: { id: 'ask:9', open: { thread: '9', chat: 'gus' } } } });
  const made = await ask(mac, bento, 'Cash?', 'acme/shop');
  assert.deepEqual(calls[0].body, { text: 'Cash?', repo: 'acme/shop' });
  assert.deepEqual([made.id, made.kind, made.title, made.working, made.pinned, made.thread, made.chat, made.owner], ['ask:9', 'chat', 'Cash?', true, false, '9', 'gus', 'ann']);
  await ask(mac, bento, 'Churn?', null);
  assert.deepEqual(calls[1].body, { text: 'Churn?' });
});

test('a Mac without widgets gets the ask as a message in a new thread, and other refusals stay', async () => {
  const { mac, calls } = macOf({ 'POST /v1/team/rooms/r%201/directs/gus/messages': { thread: '7' } });
  const made = await ask(mac, bento, 'Cash?', null);
  assert.deepEqual(calls.map((c) => c.path), [widgets, '/v1/team/rooms/r%201/directs/gus/messages']);
  assert.deepEqual(calls[1].body, { text: 'Cash?', thread: 'new' });
  assert.deepEqual([made.id, made.thread, made.working], ['ask:7', '7', true]);
  await assert.rejects(ask(macOf({ [`POST ${widgets}`]: 500 }).mac, bento, 'Cash?', null), { status: 500 });
  await assert.rejects(ask(macOf({}).mac, { ...bento, agent: null }, 'Cash?', null), /no agent yet/);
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
