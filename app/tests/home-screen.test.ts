import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import test from 'node:test';
import type { Bento, Session } from '../lib/data';
import type { Mac } from '../lib/mac';
import { clearWidgets, idOfLink, itemsOf, lineOf, linkOf, pictureName, publish } from '../lib/home-screen';
import type { Shelf } from '../modules/coconut-widgets';

const session = (fields: Partial<Session> & Pick<Session, 'id' | 'title'>): Session => ({
  state: 'ready', pinned: false, as_of: '2026-12-16T10:00:00Z', ...fields,
});
const me = { id: 'm1', name: 'Juno' };
const bento = (sessions: Session[]): Bento => ({ companyId: 'acme', company: 'Acme', agent: null, me, people: [], sessions });

test('a link of a widget gives back its id, and other links give none', () => {
  assert.equal(linkOf('ask:t 1/x'), 'coconut://widget/ask%3At%201%2Fx');
  assert.equal(idOfLink(linkOf('ask:t 1/x')), 'ask:t 1/x');
  assert.equal(idOfLink('coconut://pair/abc'), null);
  assert.equal(idOfLink('coconut://widget/%E0%A4%A'), null);
});

test('each thing of the bento becomes an item, a display with a picture name for each size and appearance', () => {
  const growth = session({ id: 'ask:growth', title: 'Growth', line: 'A report', picture: true });
  const spend = session({ id: 'spend', title: 'AI spend', display: { tiles: [{ id: 'a', kind: 'hero', label: 'Today', value: '$4.10' }, { id: 'b', kind: 'list', label: 'Top', rows: [{ title: 'gp', detail: '', urgent: false }] }] } });
  const items = itemsOf(bento([growth, spend]));
  assert.deepEqual(items.map((i) => [i.id, i.title, i.line, i.url]), [
    ['ask:growth', 'Growth', 'A report', 'coconut://widget/ask%3Agrowth'],
    ['spend', 'AI spend', 'Today: $4.10\nTop\ngp', 'coconut://widget/spend'],
  ]);
  assert.deepEqual(Object.keys(items[0].pictures), ['small-light', 'small-dark', 'medium-light', 'medium-dark', 'large-light', 'large-dark']);
  assert.match(items[0].pictures['large-dark'], /^ask_growth-[a-z0-9]+-large-dark\.png$/);
  assert.deepEqual(items[1].pictures, {});
  assert.notEqual(pictureName(growth, 'small', 'light'), pictureName({ ...growth, as_of: '2026-12-16T11:00:00Z' }, 'small', 'light'));
  assert.equal(lineOf(session({ id: 'x', title: 't', line: 'w'.repeat(400) })).length, 280);
  assert.equal(lineOf({ ...growth, first_view: { tiles: [{ id: 'a', kind: 'hero', label: 'Signups', value: '37', note: 'this week' }] } }), 'Signups: 37\nthis week');
});

test('an item carries the tiles of the first view, with short lists and only https addresses', () => {
  const row = { title: 'Fix receipts', detail: '#18', urgent: true, note: 'Lee asked again', url: 'https://github.com/acme/shop/issues/18' };
  const list = { id: '2', kind: 'list' as const, label: 'Open issues', rows: [row, { ...row, url: 'http://acme.example' }, ...Array(10).fill(row)] };
  const hero = { id: '1', kind: 'hero' as const, label: 'Open', value: '12', bars: [3, 2] };
  const page = session({ id: 'x', title: 'Issues', picture: true });
  const [first, plain, html, words] = itemsOf(bento([
    { ...page, first_view: { accent: 'teal', tiles: [hero, list] } }, { ...page, display: { tiles: [hero] } }, page, { ...page, line: 'Two are late', home_view: { tiles: [hero] } }]));
  assert.equal(first.accent, 'teal');
  assert.deepEqual(first.tiles![0], hero);
  assert.deepEqual([first.tiles![1].count, first.tiles![1].rows!.length], [12, 12]);
  assert.deepEqual(first.tiles![1].rows!.slice(0, 2), [
    { title: 'Fix receipts', detail: '#18', urgent: true, url: row.url }, { title: 'Fix receipts', detail: '#18', urgent: true }]);
  assert.deepEqual(plain.tiles, [hero]);
  assert.equal(html.tiles, undefined); // A page with no first view keeps its picture or its line, or shows its words.
  assert.deepEqual([words.line, words.tiles], ['Two are late', [hero]]);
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

test('a single repository shows the count before its full name so wrapping cannot hide the count', () => {
  const title = 'payments-service-api-'.padEnd(80, 'a');
  const total = { id: 'total', kind: 'hero' as const, label: 'Open PRs', value: '4' };
  const list = { id: 'repos', kind: 'list' as const, label: 'By repository', rows: [{ title, detail: '4', urgent: false }] };
  const prs = session({ id: 'prs', title: 'Pull requests', display: { tiles: [total, list] } });
  assert.equal(lineOf(prs), 'Open PRs: 4\u2009·\u2009By repository\n4\u2009·\u2009' + title);
});

test('a breakdown keeps its counts alongside other tiles', () => {
  const total = { id: 'total', kind: 'hero' as const, label: 'Open PRs', value: '2' };
  const list = { id: 'repos', kind: 'list' as const, label: 'By repository', rows: [{ title: 'api', detail: '2', urgent: false }] };
  const drafts = { id: 'drafts', kind: 'stat' as const, label: 'Drafts', value: '1' };
  const prs = session({ id: 'prs', title: 'Pull requests', display: { tiles: [total, list, drafts] } });
  const grouped = 'Open PRs: 2\u2009·\u2009By repository\n2\u2009·\u2009api';
  assert.equal(lineOf(prs), grouped + '\nDrafts: 1');
  assert.equal(lineOf({ ...prs, size: 'small' }), grouped);
  assert.equal(lineOf({ ...prs, display: { tiles: [drafts, total, list] } }), 'Drafts: 1\n' + grouped);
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
  const total = { id: 'total', kind: 'hero' as const, label: 'Open PRs', value: '3' };
  const line = lineOf(session({ id: 'prs', title: 'Pull requests', display: { tiles: [total, list] } }));
  assert.match(line, /US-west.*:\s1, .*EU-east.*:\s2$/);
  const long = ['alpha', 'bravo', 'delta'].map((region, i) => ({
    title: `payments-${'a'.repeat(30)}${region}${'b'.repeat(31)}-prod`, detail: String(i + 1), urgent: false,
  }));
  const text = lineOf(session({ id: 'prs', title: 'Pull requests', display: { tiles: [{ ...total, value: '6' }, { ...list, rows: long }] } }));
  assert.match(text, /alpha.*:\s1, .*bravo.*:\s2, .*delta.*:\s3$/);
  assert.ok(text.length < 80);
});

test('issue numbers do not turn a list of titles into a breakdown', () => {
  const total = { id: 'total', kind: 'hero' as const, label: 'Total', value: '2' };
  const list = { id: 'tasks', kind: 'list' as const, label: 'Open issues', rows: [
    { title: 'Fix checkout after sign-in', detail: '18', urgent: false },
    { title: 'Update receipts', detail: '27', urgent: false },
  ] };
  const titles = 'Open issues\nFix checkout after sign-in\nUpdate receipts';
  for (const size of ['small', 'medium', 'large'] as const) {
    const tasks = session({ id: 'tasks', title: 'Tasks', size, display: { tiles: [list] } });
    assert.equal(lineOf(tasks), titles);
    assert.equal(lineOf({ ...tasks, display: { tiles: [total, list] } }), size === 'small' ? 'Total: 2' : 'Total: 2\n' + titles);
  }
});

test('one issue numbered 1 is still an issue when the total is 1', () => {
  const tasks = session({ id: 'tasks', title: 'Tasks', display: { tiles: [
    { id: 'total', kind: 'hero', label: 'Total', value: '1' },
    { id: 'tasks', kind: 'list', label: 'Open issues', rows: [{ title: 'Fix receipts', detail: '1', urgent: false }] },
  ] } });
  assert.equal(lineOf(tasks), 'Total: 1\nOpen issues\nFix receipts');
  assert.equal(lineOf({ ...tasks, size: 'small' }), 'Total: 1');
});

test('numbers under a group label must account for the total', () => {
  const tasks = session({ id: 'tasks', title: 'Tasks', display: { tiles: [
    { id: 'total', kind: 'hero', label: 'Open issues', value: '2' },
    { id: 'teams', kind: 'list', label: 'By team', rows: [{ title: 'Support', detail: '18', urgent: false }] },
  ] } });
  assert.equal(lineOf(tasks), 'Open issues: 2\nBy team\nSupport');
});

test('a partial breakdown keeps counts when the service omits rows', () => {
  const rows = ['api', 'web', 'docs', 'ios'].map((title) => ({ title, detail: '1', urgent: false }));
  const prs = session({ id: 'prs', title: 'Pull requests', display: { tiles: [
    { id: 'total', kind: 'hero', label: 'Open PRs', value: '5' },
    { id: 'repos', kind: 'list', label: 'By repository', count: 5, rows },
  ] } });
  assert.match(lineOf(prs), /api:\s1, web:\s1, docs:\s1$/);
});

test('a breakdown preserves thousands separators in the total and counts', () => {
  const prs = session({ id: 'prs', title: 'Pull requests', size: 'small', display: { tiles: [
    { id: 'total', kind: 'hero', label: 'Open PRs', value: '1,500' },
    { id: 'repos', kind: 'list', label: 'By repository', rows: [
      { title: 'api', detail: '1,000', urgent: false },
      { title: 'web', detail: '500', urgent: false },
    ] },
  ] } });
  assert.match(lineOf(prs), /Open PRs: 1,500.*api:\s1,000, web:\s500$/);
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

test('publish gives nothing without the native widgets', async () => {
  const mac = { picture: async () => { throw new Error('no'); } } as unknown as Mac;
  const kept = shelf();
  await publish(mac, bento([session({ id: 'ask:growth', title: 'Growth', picture: true })]), null, 2);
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

test('the widgets get a key of their own, once for each pairing, and it goes with the pairing', async () => {
  const kept = shelf(), asked: string[] = [], held = { address: '', key: '' };
  let answer = async () => ({ key: `k${asked.length}` });
  const mac = { hosted: true, send: async (method: string, path: string) => { asked.push(`${method} ${path}`); return answer(); } } as unknown as Mac;
  kept.key = (address, key) => {
    if (key || held.address !== address) Object.assign(held, { address: key ? address : '', key: key ?? '' });
    return held.key !== '';
  };
  const show = async (company = 'acme') => { await publish(mac, { ...bento([]), companyId: company }, kept, 2); await new Promise(setImmediate); };
  await Promise.all([show(), show()]);
  await show();
  assert.deepEqual(asked, ['POST /v1/device/widget-key']);
  assert.match(held.address, /\/company\/acme\/v1\/home-screen#m1$/);
  await show('other');
  assert.deepEqual([asked.length, held.key], [2, 'k2']);
  // A key that comes after the phone signed out is not kept.
  held.key = held.address = '';
  let give = (_: { key: string }) => {};
  answer = () => new Promise((done) => { give = done; });
  await show();
  await clearWidgets(kept);
  give({ key: 'late' });
  await new Promise(setImmediate);
  assert.equal(held.key, '');
  // An older server has no such key. The app asks it once.
  answer = async () => { throw Object.assign(new Error('no'), { status: 404 }); };
  const before = asked.length;
  await show();
  await show();
  assert.equal(asked.length, before + 1);
  // A phone that cannot keep the key is asked once too, not at each read of the list.
  answer = async () => ({ key: 'lost' });
  kept.key = () => false;
  await show('third');
  await show('third');
  await show('third');
  assert.equal(asked.length, before + 2);
});

test('the Android app of this Expo opens the link of a tap that starts it again', async () => {
  const need = createRequire(import.meta.url), app = need('../plugins/home-screen.js')({ name: 'Acme', slug: 'acme' });
  const built = async (contents: string): Promise<string> => (await app.mods.android.mainActivity({
    ...app, modResults: { contents, language: 'kt' }, modRequest: { nextMod: (config: object) => config } })).modResults.contents;
  const activity = await built(execFileSync('tar', ['-xOzf', need.resolve('expo/template.tgz'),
    'package/android/app/src/main/java/com/helloworld/MainActivity.kt'], { encoding: 'utf8' }));
  assert.match(activity, /^class MainActivity : ReactActivity\(\) \{\n(.*\n){4}    if \(!shown\) setIntent\(intent\)\n    super\.onNewIntent\(intent\)\n/m);
  assert.equal(await built(activity), activity); // The build runs it again on the project it made.
  await assert.rejects(built('class MainActivity : Other() {\n'), /app\/plugins\/home-screen\.js/);
});
