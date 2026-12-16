import assert from 'node:assert/strict';
import test from 'node:test';
import type { Bento, Session } from '../lib/data';
import type { Mac } from '../lib/mac';
import { idOfLink, itemsOf, lineOf, linkOf, pictureName, publish } from '../lib/home-screen';
import type { Shelf } from '../modules/coconut-widgets';

const session = (fields: Partial<Session> & Pick<Session, 'id' | 'kind' | 'title'>): Session => ({
  body: '', tiles: [], page: null, working: false, failed: false, pinned: false, cost: null, at: '2026-12-16T10:00:00Z',
  thread: null, chat: null, owner: null, by: '', url: null, ...fields,
});
const me = { id: 'm1', name: 'Juno' };
const bento = (sessions: Session[], of = me): Bento => ({ room: 'r1', company: 'Acme', agent: null, me, people: [me], of, sessions, repos: [], kept: true });

test('a link of a widget gives back its id, and other links give none', () => {
  assert.equal(linkOf('ask:t 1/x'), 'coconut://widget/ask%3At%201%2Fx');
  assert.equal(idOfLink(linkOf('ask:t 1/x')), 'ask:t 1/x');
  assert.equal(idOfLink('coconut://pair/abc'), null);
  assert.equal(idOfLink('coconut://widget/%E0%A4%A'), null);
});

test('each thing of the bento becomes an item, a page with a picture name for each size and appearance', () => {
  const growth = session({ id: 'ask:growth', kind: 'chat', title: 'Growth', body: 'A report', page: 'growth' });
  const spend = session({ id: 'spend', kind: 'display', title: 'AI spend', tiles: [{ id: 'a', kind: 'hero', label: 'Today', value: '$4.10' }, { id: 'b', kind: 'list', label: 'Top', rows: [{ title: 'gp', detail: '', urgent: false }] }] });
  const top = session({ id: 'top-priority', kind: 'priority', title: 'Top priority', body: 'Fix payouts', url: 'https://github.com/x' });
  const items = itemsOf(bento([growth, spend, top]));
  assert.deepEqual(items.map((i) => [i.id, i.title, i.line, i.url]), [
    ['ask:growth', 'Growth', 'A report', 'coconut://widget/ask%3Agrowth'],
    ['spend', 'AI spend', 'Today: $4.10\nTop\ngp', 'coconut://widget/spend'],
    ['top-priority', 'Fix payouts', 'Top priority', 'coconut://widget/top-priority'],
  ]);
  assert.deepEqual(Object.keys(items[0].pictures), ['small-light', 'small-dark', 'medium-light', 'medium-dark', 'large-light', 'large-dark']);
  assert.match(items[0].pictures['large-dark'], /^ask_growth-[a-z0-9]+-large-dark\.png$/);
  assert.deepEqual(items[1].pictures, {});
  assert.notEqual(pictureName(growth, 'small', 'light'), pictureName({ ...growth, at: '2026-12-16T11:00:00Z' }, 'small', 'light'));
  assert.equal(lineOf(session({ id: 'x', kind: 'chat', title: 't', body: 'w'.repeat(400) })).length, 280);
});

const shelf = (kept: string[] = []): Shelf & { saved: { json: string; pictures: Record<string, string> }[] } => {
  const saved: { json: string; pictures: Record<string, string> }[] = [];
  return { saved, has: (name) => kept.includes(name), save: async (json, pictures) => { saved.push({ json, pictures }); } };
};

test('publish fetches only the pictures that are not kept, and drops one the Mac cannot draw', async () => {
  const growth = session({ id: 'ask:growth', kind: 'chat', title: 'Growth', page: 'growth' });
  const asked: string[] = [];
  const mac = { picture: async (path: string) => {
    asked.push(path);
    if (path.includes('size=large&appearance=dark')) throw new Error('Your Mac refused (503).');
    return 'data:image/png;base64,iVBORw0K';
  } } as unknown as Mac;
  const kept = shelf([pictureName(growth, 'small', 'light')]);
  await publish(mac, bento([growth]), kept, 3);
  assert.equal(asked.length, 5);
  assert.ok(asked.every((path) => path.startsWith('/v1/team/rooms/r1/widgets/picture?page=growth&size=') && path.endsWith('&scale=3')));
  const [{ json, pictures }] = kept.saved;
  const item = JSON.parse(json).items[0];
  assert.equal(item.pictures['large-dark'], undefined);
  assert.equal(item.pictures['small-light'], pictureName(growth, 'small', 'light'));
  assert.equal(Object.keys(pictures).length, 4);
  assert.ok(Object.values(pictures).every((b64) => b64 === 'iVBORw0K'));
  // The same bento again, with each picture kept: nothing is drawn again.
  const again = shelf(Object.keys(pictures).concat(pictureName(growth, 'small', 'light')));
  await publish({ picture: async () => { throw new Error('no'); } } as unknown as Mac, bento([growth]), again, 3);
  assert.equal(again.saved.length, 0);
});

test('publish gives nothing for the bento of another member or without the native widgets', async () => {
  const mac = { picture: async () => { throw new Error('no'); } } as unknown as Mac;
  const kept = shelf();
  await publish(mac, bento([], { id: 'm2', name: 'Ann' }), kept, 2);
  await publish(mac, bento([]), null, 2);
  assert.equal(kept.saved.length, 0);
});
