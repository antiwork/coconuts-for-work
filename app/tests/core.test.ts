import assert from 'node:assert/strict';
import test from 'node:test';
import * as c from '../lib/crypto';
import { hasAgent, loadBento, moved, onHomeScreen, updated, type Session } from '../lib/data';
import { gridOf } from '../lib/grid';
import type { Mac } from '../lib/mac';
import * as t from '../lib/tunnel';

const bytes = (n: number, s: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7 + s) & 255);
const hex = (u: Uint8Array): string => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');
const key = bytes(32, 1), nonce = bytes(12, 2), plain = bytes(45, 3), aad = bytes(9, 4), priv = bytes(32, 5);
const want = {"sha256":"98ce1f7bd0cb468ff2efc7e1cace2d2e56c4b61f7376e98194a6139579608513","hmac":"1da869386c1385ef40e83dffaa95ad362e45d42cd9bdb6e3852180fb9a327665","derive":"dddbaf8cd34da8db5de82921e9bed486b23f9435c39ee088e53235524003cb76","hkdf":["81918180d0ee99a7a62733b04b5480607dd6beca661367fa5b0c5305a5fae1cb","412eada1b7fd0c30b7d8fd535b646048f3fcd5e26ba3de299761647d9a4d0a3c","c0c3463355ed64850450d30082daeaa8ccaf4a9e657e7273832b854bbb408b48"],"seal":"10da30b9a3811551f0b731e5b9c51f7006b757d8d9f43e43467553fc5945b1746b222670bc9d3f96180fc7333fafa972dedad47cf4999d9e2275db6e45","public":"0ff8125a05ca7357c68e0b3f7ee6d330ae57a9f398c359af9c4c74aa54184b77","shared":"7458d7415c048dadf7c1f110ca9f61133f7cd51e01b99fdfca9e76228e46c235","ticket":"51355dfab5557a46f95b55e223cd36aaf26a2c7c2d942122da44ccd1b27b401e","client":"138e5881d83f8603e1ab01dbbaa4d1570ae5d1fe6749880db1472db968b05649","boxId":"570b9367e55b2801b67ff87f22043572d30d1136da55bae8aae4831ad0d07da6","boxKey":"7e564f466c0187fbea76f1b6cc086b298d8e2a326857786e383a930bb4df21a5","boxCode":"bahrmhjefmzdsqchjzkvyy3koe"};

test('the crypto gives what the Exact app gave', async () => {
  assert.equal(hex(c.sha256(plain)), want.sha256);
  assert.equal(hex(c.hmac(key, plain)), want.hmac);
  assert.equal(hex(c.derive(key, 'coconut pairing psk')), want.derive);
  assert.deepEqual(c.noiseHkdf(key, plain, 3).map(hex), want.hkdf);
  const sealed = await c.seal(key, nonce, plain, aad);
  assert.equal(hex(sealed), want.seal);
  assert.deepEqual(await c.open(key, nonce, sealed, aad), plain);
  assert.equal(await c.open(key, nonce, sealed, bytes(9, 5)), null);
  assert.equal(hex(await c.publicKeyOf(priv)), want.public);
  assert.equal(hex(await c.x25519(priv, await c.publicKeyOf(bytes(32, 6)))), want.shared);
});

test('a pairing derives the same tickets and the same box', () => {
  assert.equal(t.relayTicket(key), want.ticket);
  assert.equal(t.clientToken(key), want.client);
  const box = t.boxOf(bytes(16, 8), '');
  assert.deepEqual([box.id, hex(box.key), box.code], [want.boxId, want.boxKey, want.boxCode]);
});

test('a link of the Mac opens as its setup, and other words do not', () => {
  const setup = t.parseSetup('coconut://pair/aov2xk5lvov2xk5lvov2xk5lvov2xk5lvov2xk5lvov2xk5lvov2waabaibqibiga4eascqlbqgq4dyqcejbgfavcylrqgi2dmob2hq7eaqseizeeutcokbjfivsyljof4ydcmrtgq2tmnzyhe5dwpb5hy7xcp5taaabo2duoryhgorpf5zgk3dbpexgcy3nmuxhizltorgwcyzan5tcaqldnvsq');
  assert.ok(setup);
  assert.deepEqual([setup.relay, setup.route, setup.name, setup.expires], ['https://relay.acme.test', 'ab'.repeat(32), 'Mac of Acme', 1900000000]);
  assert.deepEqual([...setup.macKey], Array.from({ length: 32 }, (_, i) => i));
  assert.deepEqual([...setup.secret], Array.from({ length: 32 }, (_, i) => i + 32));
  assert.equal(t.parseSetup('https://example.com/pair'), null);
  assert.equal(t.parseSetup('coconut://pair/aaaa'), null);
});

test('a single read gives the list in order, with the time and display of each widget', async () => {
  const me = { id: 'ann', name: 'Ann' };
  const widgets = [
    { id: 'finance', display: { tiles: [{ label: 'Revenue' }] } },
    { id: 'ask:1', title: 'Cash', question: 'Cash?', as_of: 'a', state: 'ready', line: 'Plenty.', by: { member: 'ben', name: 'Ben' }, picture: true },
    { id: 'ask:2', title: 'Churn?', state: 'failed', reason: 'No access.' },
  ];
  const mac = { get: async (path: string) => {
    assert.equal(path, '/v1/bento');
    return { name: 'Acme', vision: 'Faster delivery', values: 'Keep promises', me, member: 'ann', member_name: 'Ann', people: [me], widgets };
  } } as unknown as Mac;
  const bento = await loadBento(mac);
  assert.equal(bento.me, me);
  assert.deepEqual(bento.sessions, widgets);
  assert.deepEqual([bento.vision, bento.values], ['Faster delivery', 'Keep promises']);
});

test('a widget says when it was last updated', () => {
  const at = (seconds: number) => ({ id: 'a', as_of: new Date(Date.now() - seconds * 1000).toISOString() }) as Session;
  assert.deepEqual([updated(at(5)), updated(at(300)), updated(at(7200)), updated({ id: 'a' } as Session)],
    ['Updated just now', 'Updated 5m ago', 'Updated 2h ago', 'No update yet']);
  // A failed refresh keeps the time of the display that still shows.
  assert.equal(updated({ ...at(5), shown_at: new Date(Date.now() - 3 * 86400000).toISOString() }), 'Updated 3d ago');
});

test('the tiles of a list lie as on a Home Screen, and a later small one fills a gap', () => {
  const boxes = (room: number) => gridOf(room, ['small', 'medium', 'small', 'large']).boxes.map(({ left, top, width, height }) => [left, top, width, height]);
  assert.deepEqual(boxes(390), [[0, 0, 172, 172], [0, 224, 358, 172], [186, 0, 172, 172], [0, 448, 358, 396]]);
  assert.deepEqual(boxes(820), [[0, 0, 186, 186], [200, 0, 386, 186], [600, 0, 186, 186], [0, 238, 386, 424]]);
});

test('a choice on the Home Screen with no id shows the first widget of the list', () => {
  const list = ['a', 'b', 'c'].map((id) => ({ id }) as Session);
  const ids = (...choices: string[]) => onHomeScreen(list, choices.map((id) => ({ id }))).map(({ id }) => id);
  assert.deepEqual([ids(), ids('b'), ids(''), ids('', 'c', 'gone')], [[], ['b'], ['a'], ['a', 'c']]);
});

test('an agent counts when it is a device of this person', async () => {
  const mac = (people: unknown) => ({ get: async () => ({ people }) }) as unknown as Mac;
  const ben = { id: 'ben', devices: 2 }, juno = (...agents: boolean[]) => ({ id: 'juno', paired: agents.map((agent) => ({ agent })) });
  assert.equal(await hasAgent(mac([ben, juno(false, true)])), true);
  assert.equal(await hasAgent(mac([ben, juno(false)])), false);
});

test('a session dragged onto another takes its place', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moved(order, 'a', 'c'), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moved(order, 'd', 'b'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moved(order, 'b', 'a'), ['b', 'a', 'c', 'd']);
  assert.deepEqual(moved(order, 'c', 'd'), ['a', 'b', 'd', 'c']);
  assert.deepEqual(moved(order, 'b', 'b'), order);
  assert.deepEqual(moved(order, 'b', 'x'), order);
});

test('the loader starts as the mark of the coconut and juggles its three holes inside its box', async () => {
  const { BOX, MARK, holes } = await import('../lib/juggle');
  holes(0).forEach((hole, index) => {
    assert.ok(Math.abs(hole.x - MARK[index].x) < 1e-9 && Math.abs(hole.y - MARK[index].y) < 1e-9);
  });
  for (let seconds = 0; seconds < 20; seconds += 0.05) {
    const now = holes(seconds);
    assert.equal(now.length, 3);
    for (const hole of now) assert.ok(hole.x >= 0 && hole.x <= BOX.width && hole.y >= 0 && hole.y <= BOX.height + 0.2, `${seconds}`);
  }
  assert.notDeepEqual(holes(3), holes(3.3));
});
