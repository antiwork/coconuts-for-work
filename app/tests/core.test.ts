import assert from 'node:assert/strict';
import test from 'node:test';
import * as c from '../lib/crypto';
import { fromWidgets, moved } from '../lib/data';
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

test('the bento shows what the service gives, in its order', () => {
  const me = { id: 'ann', name: 'Ann' };
  const sessions = fromWidgets({
    widgets: [
      { id: 'sessions', kind: 'sessions', title: 'Sessions', as_of: '', pinned: true },
      { id: 'top-priority', kind: 'top_priority', title: 'Top priority', as_of: '', pinned: true },
      { id: 'spend', kind: 'spend', title: 'AI spend', as_of: 's', pinned: true, display: { tiles: [{ id: 'today', kind: 'hero', label: 'AI spend today', value: '$4.20', bars: [1, 4.2] }] } },
      { id: 'page:grow', kind: 'display', title: 'Finance', as_of: '', page: 'grow', pinned: true },
      { id: 'page:empty', kind: 'display', title: 'Empty', as_of: '', page: 'empty', pinned: true },
      { id: 'ask:1', kind: 'asked', title: 'Cash?', as_of: 'a', state: 'ready', line: 'Plenty.', by: { member: 'ben', name: 'Ben' }, cost: { cost_usd: 0.08, turns: 1 }, open: { chat: 'c', thread: '1', member: 'ben' } },
      { id: 'ask:2', kind: 'asked', title: 'Churn?', as_of: 'b', state: 'failed', reason: 'No access.', by: { member: 'ann', name: 'Ann' }, cost: { cost_usd: 0, turns: 0 }, open: { chat: 'c', thread: '2', member: 'ann' } },
    ],
    sessions: { items: [] },
    top_priority: { state: 'ok', as_of: 'p', title: 'Ship the app', url: 'https://github.com/acme/shop/issues/1' },
    displays: [{ key: 'grow', title: 'Finance', updated_at: 'd', tiles: [{ id: '1', kind: 'stat', label: 'Revenue' }] }, { key: 'empty', title: 'Empty', updated_at: 'd', tiles: [] }],
  }, me);
  assert.deepEqual(sessions.map((s) => [s.id, s.kind]), [['top-priority', 'priority'], ['spend', 'display'], ['page:grow', 'display'], ['ask:1', 'chat'], ['ask:2', 'chat']]);
  const [priority, spend, , asked, failed] = sessions;
  assert.deepEqual([spend.title, spend.tiles[0].value, spend.pinned, spend.thread], ['AI spend', '$4.20', true, null]);
  assert.equal(priority.body, 'Ship the app');
  assert.deepEqual([asked.body, asked.by, asked.cost, asked.owner, asked.pinned], ['Plenty.', 'Ben', 0.08, 'ben', false]);
  assert.deepEqual([failed.body, failed.failed, failed.by, failed.cost], ['No access.', true, '', null]);
});

test('a page with no tile shows as a picture, on the bento and as the answer of a session', () => {
  const sessions = fromWidgets({
    widgets: [
      { id: 'page:growth', kind: 'display', title: 'Growth', as_of: 'g', page: 'growth', picture: true },
      { id: 'page:gone', kind: 'display', title: 'Gone', as_of: '', page: 'gone', picture: false },
      { id: 'ask:1', kind: 'asked', title: 'Growth?', as_of: 'a', state: 'ready', line: 'Up 4%.', page: 'ask-1', picture: true, by: { member: 'ann', name: 'Ann' }, cost: { cost_usd: 0, turns: 0 }, open: { chat: 'c', thread: '1', member: 'ann' } },
    ],
    sessions: { items: [] },
    top_priority: { state: 'none', as_of: null },
    displays: [{ key: 'growth', title: 'Growth report', updated_at: 'd', tiles: [] }],
  } as never, { id: 'ann', name: 'Ann' });
  assert.deepEqual(sessions.map((s) => [s.id, s.kind, s.title, s.page]), [['page:growth', 'display', 'Growth report', 'growth'], ['ask:1', 'chat', 'Growth?', 'ask-1']]);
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
