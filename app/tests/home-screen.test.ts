import assert from 'node:assert/strict';
import test from 'node:test';
import type { Bento, Session } from '../lib/data';
import type { Mac } from '../lib/mac';
import { idOfLink, itemsOf, lineOf, linkOf, pictureName, publish } from '../lib/home-screen';
import type { Shelf } from '../modules/coconut-widgets';

const session = (fields: Partial<Session> & Pick<Session, 'id' | 'title'>): Session => ({
  state: 'ready', pinned: false, as_of: '2026-12-16T10:00:00Z', ...fields,
});
const me = { id: 'm1', name: 'Juno' };
const bento = (sessions: Session[], of = me): Bento => ({ companyId: 'acme', company: 'Acme', agent: null, me, people: [me], of, sessions });

test('a link of a widget gives back its id, and other links give none', () => {
  assert.equal(linkOf('ask:t 1/x'), 'coconut://widget/ask%3At%201%2Fx');
  assert.equal(idOfLink(linkOf('ask:t 1/x')), 'ask:t 1/x');
  assert.equal(idOfLink('coconut://pair/abc'), null);
  assert.equal(idOfLink('coconut://widget/%E0%A4%A'), null);
});

test('each thing of the bento becomes an item, a display with a picture name for each size and appearance', () => {
  const growth = session({ id: 'ask:growth', title: 'Growth', line: 'A report', picture: true });
  const spend = session({ id: 'spend', title: 'AI spend', display: { tiles: [{ id: 'a', kind: 'hero', label: 'Today', value: '$4.10' }, { id: 'b', kind: 'list', label: 'Top', rows: [{ title: 'gp', detail: '', urgent: false }] }] } });
  const top = session({ id: 'top-priority', title: 'Top priority', line: 'Fix payouts', url: 'https://github.com/x' });
  const items = itemsOf(bento([growth, spend, top]));
  assert.deepEqual(items.map((i) => [i.id, i.title, i.line, i.url]), [
    ['ask:growth', 'Growth', 'A report', 'coconut://widget/ask%3Agrowth'],
    ['spend', 'AI spend', 'Today: $4.10\nTop\ngp', 'coconut://widget/spend'],
    ['top-priority', 'Fix payouts', 'Top priority', 'coconut://widget/top-priority'],
  ]);
  assert.deepEqual(Object.keys(items[0].pictures), ['small-light', 'small-dark', 'medium-light', 'medium-dark', 'large-light', 'large-dark']);
  assert.match(items[0].pictures['large-dark'], /^ask_growth-[a-z0-9]+-large-dark\.png$/);
  assert.deepEqual(items[1].pictures, {});
  assert.notEqual(pictureName(growth, 'small', 'light'), pictureName({ ...growth, as_of: '2026-12-16T11:00:00Z' }, 'small', 'light'));
  assert.equal(lineOf(session({ id: 'x', title: 't', line: 'w'.repeat(400) })).length, 280);
});

test('the Home Screen lets the total and repository counts wrap together, including zero', () => {
  const prs = session({ id: 'prs', title: 'Pull requests', size: 'medium', display: { tiles: [
    { id: 'total', kind: 'hero', label: 'Open PRs', value: '7' },
    { id: 'repos', kind: 'list', label: 'By repository', rows: [
      { title: 'payments-dashboard', detail: '4', urgent: false },
      { title: 'customer-support', detail: '3', urgent: false },
      { title: 'accounting', detail: '0', urgent: false },
    ] },
  ] } });
  for (const size of ['small', 'medium', 'large'] as const) {
    assert.equal(lineOf({ ...prs, size }), 'Open PRs: 7\u2009·\u2009By repository\u2009·\u2009payments-dashboard:\u202f4, customer-support:\u202f3, accounting:\u202f0');
  }
});

test('a single repository keeps its count below the list label', () => {
  const list = { id: 'repos', kind: 'list' as const, label: 'By repository', rows: [
    { title: 'api', detail: '4', urgent: false },
  ] };
  assert.equal(lineOf(session({ id: 'prs', title: 'Pull requests', display: { tiles: [list] } })), 'By repository\napi: 4');
});

test('three long repository names leave space for the last count', () => {
  const rows = ['alpha', 'bravo', 'delta'].map((suffix, i) => ({
    title: 'project-'.padEnd(75, 'a') + suffix, detail: String(i + 1), urgent: false,
  }));
  const prs = session({ id: 'prs', title: 'Pull requests', display: { tiles: [
    { id: 'total', kind: 'hero', label: 'Open PRs', value: '6' },
    { id: 'repos', kind: 'list', label: 'By repository', rows },
  ] } });
  assert.match(lineOf(prs), /alpha:\s1, .*bravo:\s2, .*delta:\s3$/);
});

test('counts stay distinct when repository names share both ends', () => {
  const rows = ['US-west', 'EU-east'].map((region, i) => ({
    title: `payments-${region}-prod`, detail: String(i + 1), urgent: false,
  }));
  const list = { id: 'repos', kind: 'list' as const, label: 'By repository', rows };
  const line = lineOf(session({ id: 'prs', title: 'Pull requests', display: { tiles: [list] } }));
  assert.match(line, /US-west.*:\s1, .*EU-east.*:\s2$/);
  const long = ['alpha', 'bravo', 'delta'].map((region, i) => ({
    title: `payments-${'a'.repeat(30)}${region}${'b'.repeat(31)}-prod`, detail: String(i + 1), urgent: false,
  }));
  const text = lineOf(session({ id: 'prs', title: 'Pull requests', display: { tiles: [{ ...list, rows: long }] } }));
  assert.match(text, /alpha.*:\s1, .*bravo.*:\s2, .*delta.*:\s3$/);
  assert.ok(text.length < 80);
});

test('a large widget keeps the full title of a counted row', () => {
  const rows = [{ title: 'Fix checkout after sign-in', detail: '18', urgent: false }];
  const list = { id: 'tasks', kind: 'list' as const, label: 'Tasks', rows };
  const tasks = session({ id: 'tasks', title: 'Tasks', size: 'large', display: { tiles: [list] } });
  assert.equal(lineOf(tasks), 'Tasks\nFix checkout after sign-in: 18');
});

test('a widget shows its last good update through a refresh, and no cost, with no update time for a first request', () => {
  const working = session({ id: 'ask:x', title: 'Open issues', shown_at: null, state: 'working' });
  const [initial] = itemsOf(bento([working]));
  assert.deepEqual([initial.line, initial.at, initial.caption], ['Working…', '', '']);
  const previous = { ...working, shown_at: working.as_of, cost: { cost_usd: 0.03, turns: 2 } as unknown,
    display: { tiles: [{ id: '1', kind: 'list' as const, label: 'Open', rows: [], empty: 'All answered' }] } };
  const [refreshing, failed] = itemsOf(bento([previous, { ...previous, state: 'failed' }]));
  assert.deepEqual([refreshing.at, refreshing.caption], [working.as_of, 'Refreshing…']);
  assert.deepEqual([failed.line, failed.at, failed.caption], ['Open\nAll answered', working.as_of, 'Update failed']);
});

const shelf = (kept: string[] = []): Shelf & { saved: { json: string; pictures: Record<string, string> }[] } => {
  const saved: { json: string; pictures: Record<string, string> }[] = [];
  return { saved, has: (name) => kept.includes(name), save: async (json, pictures) => { saved.push({ json, pictures }); } };
};

test('publish fetches only the pictures that are not kept, and drops one the Mac cannot draw', async () => {
  const growth = session({ id: 'ask:growth', title: 'Growth', picture: true });
  const asked: string[] = [];
  const mac = { picture: async (path: string) => {
    asked.push(path);
    if (path.includes('size=large&appearance=dark')) throw new Error('Your Mac refused (503).');
    return 'data:image/png;base64,iVBORw0K';
  } } as unknown as Mac;
  const kept = shelf([pictureName(growth, 'small', 'light')]);
  await publish(mac, bento([growth]), kept, 3);
  assert.equal(asked.length, 5);
  assert.ok(asked.every((path) => path.startsWith('/v1/sessions/ask%3Agrowth/picture?size=') && path.endsWith('&scale=3')));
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

test('a Home Screen widget follows order and bento size unless the OS sets a session or a frame', async () => {
  const one = session({ id: 'a', title: 'Issues', size: 'small', picture: true });
  const two = session({ id: 'b', title: 'Reviews', size: 'large', picture: true });
  const kept = shelf();
  const mac = { picture: async () => 'data:image/png;base64,iVBORw0K' } as unknown as Mac;
  await publish(mac, bento([one, two]), kept, 2, [{ id: '', size: '' }]);
  await publish(mac, bento([two, one]), kept, 2, [{ id: '', size: '' }, { id: 'a', size: 'medium' }]);
  const [first, second] = kept.saved.filter((entry) => Object.keys(entry.pictures).length).map(({ json }) => JSON.parse(json).items);
  assert.deepEqual([first[0].size, second[0].size, second[1].size], ['small', 'large', 'small']);
  assert.deepEqual(Object.keys(first[0].pictures), ['small-light', 'small-dark']);
  assert.deepEqual(first[1].pictures, {});
  assert.deepEqual(Object.keys(second[0].pictures), ['large-light', 'large-dark']);
  assert.deepEqual(Object.keys(second[1].pictures), ['medium-light', 'medium-dark']);
});

test('text can reach the Home Screen before pictures, and late drawings cannot undo a newer update', async () => {
  const kept = shelf();
  const pending = Promise.withResolvers<string>();
  const drawing = Promise.withResolvers<void>();
  const mac = { picture: () => { drawing.resolve(); return pending.promise; } } as unknown as Mac;
  const issues = session({ id: 'open', title: 'Open issues', picture: true });
  const spend = session({ id: 'spend', title: 'AI spend', pinned: true, line: '$7' });
  const first = publish(mac, bento([issues, spend]), kept, 2, [{ id: 'open', size: 'small' }]);
  await drawing.promise;
  assert.equal(JSON.parse(kept.saved[0].json).items[1].line, '$7');
  await publish(mac, bento([spend]), kept, 2);
  pending.resolve('data:image/png;base64,iVBORw0K');
  await first;
  await publish(mac, bento([{ ...spend, as_of: '2026-12-16T10:01:00Z' }]), kept, 2);
  assert.equal(kept.saved.length, 2);
  assert.deepEqual(JSON.parse(kept.saved[1].json).items.map((item: { id: string }) => item.id), ['spend']);
});
