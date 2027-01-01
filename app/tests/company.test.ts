import assert from 'node:assert/strict';
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { Company as CompanyObject } from '../connector/company';
import type { Keys } from '../connector/plan';
import { noPause, publicKeyOf, random } from '../lib/crypto';
import { openNotification } from '../lib/push-envelope';
import { fromBase64Url, parseSetup } from '../lib/tunnel';

process.env.EXPO_PUBLIC_COCONUTS_WEB = 'https://app.example.com';
process.env.EXPO_PUBLIC_COCONUTS_RELAY = 'https://relay.example.com';

const app = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' } });
const env = { MCP_KEY: '7'.repeat(64), GITHUB_CLIENT_SECRET: 'secret', GITHUB_APP_PRIVATE_KEY: app.privateKey, GITHUB_APP_CLIENT_SECRET: 'app-secret', SOURCE_CLIENT_SECRETS: '{"google-1":"google-secret"}', CHECKOUT_TOKEN: 'secret', RELAY: { fetch: async (request: Request) => relay(request) } };
let relay = (_request: Request): Response | Promise<Response> => { throw new Error('No message is due.'); };
const route = 'a'.repeat(64);
const DISPLAY = { accent: '', tiles: [{ kind: 'hero', label: 'Open', value: '{{open}}' }] };

// A build defines the sign-in and the plan of the server. A test of an organization or of a plan sets its own.
const build = globalThis as { SIGNIN?: unknown; PLAN?: unknown; GITHUB_APP?: unknown; SOURCES?: unknown };
build.SIGNIN ??= null;
build.PLAN ??= null;
build.GITHUB_APP ??= null;
build.SOURCES ??= null;

async function company(route = 'a'.repeat(64)) {
  const { Company } = await import('../connector/company');
  const stored = new Map<string, string>();
  let alarm: number | undefined;
  const ctx = { id: { toString: () => 'object' }, storage: {
    list: async ({ end }: { end: string }) => new Map([...stored].filter(([name]) => name < end)),
    get: async (names: string[]) => {
      assert.ok(names.length <= 128);
      return new Map(names.flatMap((name) => stored.has(name) ? [[name, stored.get(name)!] as const] : []));
    },
    put: async (values: Record<string, string>) => {
      assert.ok(Object.keys(values).length <= 128);
      for (const [name, value] of Object.entries(values)) {
        assert.ok(value.length < 2 ** 21);
        stored.set(name, value);
      }
    },
    delete: async (names: string[]) => {
      assert.ok(names.length <= 128);
      for (const name of names) stored.delete(name);
    },
    deleteAll: async () => { stored.clear(); alarm = undefined; },
    setAlarm: async (at: number) => { alarm = at; },
  } };
  let object: CompanyObject = new Company(ctx, env);
  const call = async (token: string, method: string, path: string, body?: object, status = 200, scheme = 'Bearer') => {
    const response = await object.fetch(new Request('https://company' + path, { method,
      headers: { ...(token ? { Authorization: `${scheme} ${token}` } : {}), ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) }));
    const answer = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(answer)}`);
    return answer;
  };
  const { token } = await call('', 'POST', '/start', { route, name: 'Acme', member: 'Ann', device_name: 'Browser' });
  const pair = async (link: string, status = 200) => {
    const code = parseSetup(link)!.secret;
    return (await call('', 'POST', '/v1/pair', { code: Buffer.from(code).toString('base64url'), device_name: 'Device' }, status)).token as string;
  };
  const forget = async (one: string) => call(one, 'DELETE', '/v1/account', { revision: (await call(one, 'GET', '/v1/account')).revision });
  return { call, forget, token: token as string, pair, stored, fetch: (request: Request) => object.fetch(request), restart: () => { object = new Company(ctx, env); },
    wake: () => object.alarm(), // An alarm that starts at any time.
    // The Worker starts the alarm at its time.
    alarm: async () => { const at = alarm; if (at === undefined || at > Date.now()) return false; alarm = undefined; await object.alarm(); return true; } };
}

test('the hosted company draws the tiles that the Mac draws', async () => {
  const { prepared } = await import('../connector/tiles');
  for (const { name, content, first_view, data, display } of JSON.parse(readFileSync(resolve(import.meta.dirname, 'tiles.json'), 'utf8'))) {
    let got = null;
    try { const { html, display, first } = prepared({ content, first_view, data }); got = display ?? { html, ...(first && { first }) }; } catch (error) { assert.ok('status' in (error as object), `${name}: ${error}`); }
    assert.deepEqual(JSON.parse(JSON.stringify(got)), display, name);
  }
});

test('the hosted company counts the spend that the Mac counts', async () => {
  const { sessionCost, spend } = await import('../connector/spend');
  const { answers, runs: given, now, ...names } = JSON.parse(readFileSync(resolve(import.meta.dirname, 'spend.json'), 'utf8'));
  const runs = given.map((run: object) => ({ harness: 'mcp', model: '', provider: '', cost_usd: null, input_tokens: 0, output_tokens: 0,
    cache_read_tokens: 0, cache_write_tokens: 0, reasoning_tokens: 0, ...run }));
  const day = spend(runs, 'day', now, 0, names), week = spend(runs, 'week', now, -480, names), month = spend(runs, 'month', now, 330, names);
  const got = { day, week, month: { ...month.total, start: month.start }, costs: Object.fromEntries(
    Object.keys(names.titles).map((key) => [key, sessionCost(runs.filter((run: { chat_id: string }) => run.chat_id === key))])) };
  assert.deepEqual(JSON.parse(JSON.stringify(got)), answers);
});

test('a company keeps its widgets, encrypted, when the Worker starts again', async () => {
  const { call, token, stored, restart } = await company();
  const { key } = await call(token, 'POST', '/v1/sessions/display', { title: 'Secret plan', content: DISPLAY, data: { open: 3 } });
  await call(token, 'POST', '/v1/bento', { add: key });
  assert.doesNotMatch([...stored.values()].join(), /Secret|Acme|"Ann"/);
  assert.ok(![...stored.values()].join().includes(token));
  restart();
  const bento = await call(token, 'GET', '/v1/bento');
  assert.equal(bento.name, 'Acme');
  assert.equal(bento.widgets[0].display.tiles[0].value, '3');
  assert.deepEqual(bento.widgets.slice(1).map((one: { id: string }) => one.id), ['finance', 'product', 'support', 'marketing']);
  await call('', 'GET', '/v1/bento', undefined, 401);
  await call('x'.repeat(43), 'GET', '/v1/bento', undefined, 401);
  await call('', 'POST', '/start', { route, name: 'Other', member: 'Eve', device_name: 'Browser' }, 409);
});

test('a saved list that names a missing widget still opens and changes', async () => {
  const { call, token, stored, restart } = await company();
  const { Vault } = await import('../connector/access');
  const vault = new Vault(env.MCP_KEY), starters = ['finance', 'product', 'support', 'marketing'];
  const saved = (await vault.unlock<{ people: { id: string }[]; bentos: object }>('object/company', stored.get('company')!))!;
  saved.bentos = { [saved.people[0].id]: { ids: ['missing', ...starters], sizes: { missing: 'large' } } };
  stored.set('company', await vault.lock('object/company', saved));
  restart();
  const shown = async () => (await call(token, 'GET', '/v1/bento')).widgets.map((one: { id: string }) => one.id);
  assert.deepEqual(await shown(), starters);
  await call(token, 'PUT', '/v1/bento', { order: [...starters].reverse() });
  assert.deepEqual(await shown(), [...starters].reverse());
});

test('an invite works once, and it pairs only the devices of the person who made it', async () => {
  const { call, token, pair, join } = await duo();
  const invited = await call(token, 'POST', '/v1/device/invite', { phone: true });
  const phone = await pair(invited.phone);
  await pair(invited.phone, 401);
  const agent = await pair(invited.link);
  await call(agent, 'GET', '/v1/bento');
  const ben = await join('Ben');
  const own = await pair((await call(ben, 'POST', '/v1/device/invite', {})).link);
  const { people, lead } = await call(own, 'GET', '/v1/people');
  assert.equal(lead, false);
  assert.deepEqual(people.map((one: { name: string; devices: number }) => [one.name, one.devices]), [['Ann', 3], ['Ben', 2]]);
  // Nobody invites, removes or unpairs another person.
  await call(token, 'POST', '/v1/device/invite', { name: 'Eve' }, 400);
  await call(token, 'POST', '/v1/device/invite', { member: people[1].id }, 400);
  await call(token, 'DELETE', '/v1/people/' + people[1].id, {}, 404);
  await call(ben, 'DELETE', '/v1/devices/' + (await call(token, 'GET', '/v1/people')).people[0].paired[0].id, {}, 404);
  // Removing a device cancels the invites that it made, and keeps those of the person's other devices and of other people.
  const lost = await call(agent, 'POST', '/v1/device/invite', { phone: true });
  const kept = await call(ben, 'POST', '/v1/device/invite', {});
  const mine = await call(phone, 'POST', '/v1/device/invite', {});
  const helper = (await call(token, 'GET', '/v1/people')).people[0].paired.find((one: { agent: boolean }) => one.agent);
  await call(phone, 'DELETE', '/v1/devices/' + helper.id);
  await call(agent, 'GET', '/v1/bento', undefined, 401);
  await pair(lost.phone, 401);
  await pair(kept.link);
  await pair(mine.link);
});

test('an invite stops after a day', async (context) => {
  const { call, token, pair } = await company();
  const { phone } = await call(token, 'POST', '/v1/device/invite', { phone: true });
  const later = Date.now() + 86400_000 + 1000;
  const code = Buffer.from(parseSetup(phone)!.secret).toString('base64url');
  context.mock.method(Date, 'now', () => later);
  await call('', 'POST', '/v1/pair', { code, device_name: 'Device' }, 401);
});

test('a webhook sets the named values of its widget only', async () => {
  const { call, token, pair, join } = await duo();
  const { key } = await call(token, 'POST', '/v1/sessions/display', { title: 'Open', content: DISPLAY, data: { open: 3 } });
  const { url, next: where } = await call(token, 'POST', '/v1/sessions/webhook', { key });
  assert.match(where, /write the whole url in your answer.*anyone who has it can change the values/);
  const [, path, macKey, secret] = /^https:\/\/app\.example\.com\/webhook\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(url)!;
  assert.equal(path, route);
  assert.deepEqual(fromBase64Url(macKey), new Uint8Array(32));
  const send = (data: object, status = 200, value = secret) => call(value, 'POST', '/v1/widget-data', data, status, 'Webhook');
  await send({ open: 9 });
  assert.equal((await call(token, 'GET', '/v1/sessions/' + key)).display.tiles[0].value, '9');
  await send({ other: 1 }, 400);
  await send({ open: 1 }, 404, 'b'.repeat(64));
  const ben = await join('Ben');
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 1 } }); // Anyone in the company sends values.
  assert.equal((await call(token, 'GET', '/v1/sessions/' + key)).display.tiles[0].value, '1');
  await call(ben, 'POST', '/v1/sessions/webhook', { key }, 403);
  const next = await call(token, 'POST', '/v1/sessions/webhook', { key, rotate: true });
  await send({ open: 1 }, 404);
  await send({ open: 2 }, 200, next.url.split('/').pop());
  assert.deepEqual(await call(token, 'POST', '/v1/sessions/webhook', { key, off: true }), { key, url: null });
  await send({ open: 1 }, 404, next.url.split('/').pop());
});

test('a page of HTML takes new values, and its records leave with it', async () => {
  const { call, token, stored, restart, fetch } = await company();
  const save = (body: object, status = 200) => call(token, 'POST', '/v1/sessions/display', body, status);
  const pages = () => [...stored.keys()].filter((name) => name.startsWith('~page')).length;
  const long = `<p>${'é'.repeat(250_000)}</p><b>{{open}}</b>`;
  const { key, refresh } = await save({ title: 'Page', content: long, data: { open: 3 } });
  assert.equal(refresh, 'data');
  assert.equal(pages(), 2);
  await call(token, 'POST', '/v1/sessions/set_data', { key, data: { open: '<4>' } });
  await call(token, 'POST', '/v1/sessions/set_data', { key, data: { other: 1 } }, 400);
  restart();
  const { display, picture, size, state } = await call(token, 'GET', `/v1/sessions/${key}`);
  assert.deepEqual([display, picture, size, state], [null, true, 'large', 'ready']);
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}/html`)).html, long.replace('{{open}}', '&lt;4&gt;'));
  await save({ key, content: '<b>1</b><script>1</script>' }, 400);
  await save({ key, content: '<b>1</b><IFrame src="https://example.com">' }, 400);
  await save({ key, content: '<b>1</b><META HTTP-EQUIV="refresh" content="0;url=https://example.com">' }, 400);
  await save({ key, content: 'x'.repeat(1024 * 1024 + 1) }, 400);
  await save({ key, title: 'Orders' });
  assert.equal(pages(), 2);
  await save({ key, content: '<b>1</b>' });
  assert.equal(pages(), 1);
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}/html`)).html, '<b>1</b>');
  await save({ key, content: { tiles: [{ label: 'A' }] } });
  assert.equal(pages(), 0);
  await call(token, 'GET', `/v1/sessions/${key}/html`, undefined, 404);
  const refused = new Request('https://company/v1/sessions/display', { method: 'POST', headers: { Authorization: 'Bearer ' + 'x'.repeat(43) }, body: '{}' });
  assert.equal((await fetch(refused)).status, 401);
  assert.ok(refused.bodyUsed); // An unread body can break the next request on the connection.
});

test('a page has a first view, and both take the same new values', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call, token, pair, restart } = await company();
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const save = (body: object, status = 200) => call(agent, 'POST', '/v1/sessions/display', body, status);
  const shown = async (key: string) => {
    const { widgets } = await call(token, 'GET', '/v1/bento');
    const { first_view, size, picture } = widgets.find((one: { id: string }) => one.id === key);
    return [first_view?.tiles[0].value, first_view?.tiles[0].bars, size, picture];
  };
  const content = '<p>{{open}} of {{all}}</p>', first_view = { tiles: [{ kind: 'hero', label: 'Open', value: '{{open}}', bars: '{{days}}' }] };
  const { key } = await save({ title: 'Orders', content, first_view, data: { open: 3, all: 9, days: [1, 3] } });
  assert.deepEqual(await shown(key), ['3', [1, 3], 'medium', true]);
  await call(agent, 'POST', '/v1/sessions/set_data', { key, data: { open: 4, all: 9 } }, 400); // The first view names the days.
  await call(agent, 'POST', '/v1/sessions/set_data', { key, data: { open: 4, all: 9, days: [3, 4] } });
  restart();
  assert.deepEqual(await shown(key), ['4', [3, 4], 'medium', true]);
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}/html`)).html, '<p>4 of 9</p>');
  await save({ key, first_view }, 400);

  // The agent of a scheduled refresh reads the first view that it replaces. New content without one removes it.
  await save({ key, content: '<p>5</p>', first_view: { tiles: [{ label: 'Open', value: 5 }] }, refresh_minutes: 60 });
  assert.deepEqual(await shown(key), ['5', undefined, 'small', true]);
  t.mock.timers.tick(3600_000);
  const due = await call(agent, 'POST', '/v1/sessions/next');
  assert.deepEqual([due.display, due.first_view.tiles[0].value], [{ html: '<p>5</p>' }, '5']);
  await save({ key, content: '<p>6</p>' });
  assert.equal((await shown(key))[0], '5');
  await call(agent, 'POST', '/v1/sessions/answer', { id: due.id, text: 'Six' });
  assert.deepEqual(await shown(key), [undefined, undefined, 'large', true]);
});

test('a member reads the list of another member, and people with widgets of their own come first', async () => {
  const { call, token, join } = await duo();
  const [ben, cy] = [await join('Ben'), await join('Cy')];
  const made = await call(cy, 'POST', '/v1/sessions/display', { title: 'Prints', content: { tiles: [{ label: 'Sold', value: 7 }] } });
  const { people, widgets } = await call(token, 'GET', '/v1/bento');
  assert.deepEqual(people.map((one: { name: string }) => one.name), ['Cy', 'Ben']);
  assert.equal(widgets.length, 4);
  const his = await call(token, 'GET', '/v1/bento?member=' + people[0].id);
  assert.deepEqual([his.member_name, his.me.name, his.widgets.length, his.widgets[0].id], ['Cy', 'Ann', 5, made.key]);
  assert.deepEqual((await call(ben, 'GET', '/v1/bento')).people.map((one: { name: string }) => one.name), ['Cy', 'Ann']);
  await call(token, 'GET', '/v1/bento?member=nobody', undefined, 404);
  await call('', 'GET', '/v1/bento?member=' + people[0].id, undefined, 401);
});

test('a new widget goes to the list of the person who asked, and stays with its author', async () => {
  const { call, token, join } = await duo(), ben = await join('Ben');
  const mine = async (one: string) => (await call(one, 'GET', '/v1/bento')).widgets.map((it: { title: string }) => it.title);
  const save = (body: object, status = 200) => call(ben, 'POST', '/v1/sessions/display', body, status);
  const starters = await mine(token), people = (await call(ben, 'GET', '/v1/people')).people, ann = people.find((one: { name: string }) => one.name === 'Ann').id;
  const { key } = await save({ title: 'For Ann', working: true, for: ' ann ' });
  await save({ key, content: DISPLAY, data: { open: 3 } });
  await save({ title: 'By ID', content: DISPLAY, data: { open: 1 }, for: ann });
  assert.deepEqual([await mine(token), await mine(ben)], [['By ID', 'For Ann', ...starters], starters]);
  await save({ key, for: ann, line: 'Moved' }, 409); // It says already who asked.
  await save({ title: 'Nobody', content: DISPLAY, data: { open: 1 }, for: 'Zed' }, 404);
  await call(token, 'DELETE', '/v1/bento/' + key);
  await save({ key, data: { open: 4 }, content: DISPLAY });
  assert.deepEqual(await mine(token), ['By ID', ...starters]); // A widget that they removed does not come back.
  assert.equal((await call(ben, 'GET', '/v1/bento?member=Ann')).member_name, 'Ann');
  await join('Ann'); // The same account again. It adds no second person.
  await save({ title: 'For me', content: DISPLAY, data: { open: 1 }, for: 'Ben' });
  assert.equal((await mine(ben))[0], 'For me');
  // One author never fills the list of another person, and Ann still adds her own.
  const plain = { title: 'More', content: DISPLAY, data: { open: 1 }, for: ann };
  assert.deepEqual((await save(plain)).for, { id: ann, name: 'Ann' });
  for (let i = 0; i < 8; i++) await save(plain);
  assert.match((await save(plain, 409)).error, /Only Ann can remove one/);
  await call(token, 'POST', '/v1/sessions/display', { title: 'Mine', content: DISPLAY, data: { open: 1 } });
});

test('the person who asked is named on a widget and can change it, and the author keeps it current', async () => {
  const { call, token, join } = await duo(), ben = await join('Ben'), cy = await join('Cy');
  const send = (who: string, body: object, status = 200) => call(who, 'POST', '/v1/sessions/display', body, status);
  const read = async (key: string) => call(token, 'GET', '/v1/sessions/' + encodeURIComponent(key));
  const names = async (key: string) => { const { by, author } = await read(key); return [by?.name, author?.name]; };
  const look = (label: string, name = 'open') => ({ tiles: [{ kind: 'stat', label, value: `{{${name}}}` }] });
  const { key } = await send(ben, { title: 'Orders', content: look('Open'), data: { open: 3 }, for: 'Ann' });
  assert.deepEqual(await names(key), ['Ann', 'Ben']);

  // Ann changes the look. The webhook and the schedule stay with Ben.
  const { url } = await call(ben, 'POST', '/v1/sessions/webhook', { key });
  await send(token, { key, title: 'Late orders', content: look('Late'), line: 'Mine', color: 'pink' });
  const { title, line, display, data } = await read(key);
  assert.deepEqual([title, line, display.tiles[0].label, display.tiles[0].value, data], ['Late orders', 'Mine', 'Late', '3', { open: 3 }]);
  assert.match((await send(token, { key, content: look('Late'), data: { open: 9 } }, 400)).error, /Ben keeps this widget current/);
  await send(token, { key, refresh_minutes: 1 }, 400);
  await send(token, { key, content: look('Late', 'total') }, 400); // The script of Ben sends "open".
  await send(token, { key, working: true }, 400); // It would stop the values of Ben.
  await call(token, 'POST', '/v1/sessions/set_data', { key, data: { open: 9 } });
  await call(token, 'POST', '/v1/sessions/webhook', { key }, 403);
  await send(token, { key, for: 'Cy' }, 409);
  await send(cy, { key, line: 'Not mine' }, 403);
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 4 } });
  assert.equal((await call(ben, 'POST', '/v1/sessions/webhook', { key })).url, url);
  assert.deepEqual([(await read(key)).display.tiles[0].label, (await read(key)).display.tiles[0].value], ['Late', '4']);

  // A widget from before says once who asked. It stays in the lists where it is.
  const old = (await send(ben, { title: 'Old', content: look('Open'), data: { open: 1 } })).key;
  assert.deepEqual(await names(old), ['Ben', undefined]);
  await send(ben, { key: old, for: 'Ben' }); // The author alone adds no second name.
  await send(cy, { key: old, for: 'Cy' }, 403);
  await send(ben, { key: old, for: 'Ann' });
  assert.deepEqual(await names(old), ['Ann', 'Ben']);
  assert.ok(!(await call(token, 'GET', '/v1/bento')).widgets.some(({ id }: { id: string }) => id === old));
  await send(token, { key: 'finance', for: 'Ben' }, 409);
});

test('the layout of the person who asked takes each value that the author can send', async () => {
  const { call, token, join } = await duo(), ben = await join('Ben');
  const send = (who: string, body: object, status = 200) => call(who, 'POST', '/v1/sessions/display', body, status);
  const stat = { kind: 'stat', label: 'Open', value: '{{open}}' }, chart = { kind: 'hero', label: 'Week', value: '1', bars: '{{days}}', before: '{{last}}' };
  const list = { kind: 'list', label: 'Late', rows: '{{late}}' }, lone = { text: true, value: '{{says}}' };
  const data = { open: 1, days: [1, 2], last: [2, 1], late: [], says: 'Fine' };
  const { key } = await send(ben, { title: 'Orders', content: { tiles: [stat, chart, list, lone] }, data, for: 'Ann' });
  const wrong = (...tiles: object[]) => send(token, { key, content: { tiles } }, 400);
  assert.match((await wrong({ ...stat, level: '{{open}}' }, chart, list, lone)).error, /keeps its fields.*{{open}}/); // 2 is no level.
  await wrong(stat, { ...chart, bars: '{{last}}', before: '{{days}}' }, list, lone);
  await wrong({ ...stat, label: { title: 'Late' } }, chart, list, lone); // This is no label.
  await wrong(stat, chart, { kind: 'list', rows: '{{late}}' }, lone); // An empty list leaves nothing to show.
  await wrong({ ...stat, periods: [{ label: 'A', value: 1 }, { label: 'B', value: 2 }] }, chart, list, lone); // It hides the value.
  await send(token, { key, content: '<p>{{open}} {{days}} {{last}} {{late}} {{says}}</p>' }, 400);
  await send(token, { key, content: { tiles: [lone, { ...list, label: 'Too late', empty: 'None' }, { ...chart, note: 'Each day' }, { ...stat, kind: 'hero' }, { label: 'Goal', value: 9 }] } });
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: '', days: [1, 2, 3], last: [3, 2, 1], late: [{ title: 'One' }], says: 'Late' } });
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 'many', days: [], last: [], late: [], says: 'Fine' } });
  const page = (await send(ben, { title: 'Page', content: '<p>{{open}}</p>', data: { open: 1 }, for: 'Ann' })).key;
  await send(token, { key: page, content: '{{open}}' }, 400);
  const part = (await send(ben, { title: 'Part', content: '<p>Orders</p>', first_view: { tiles: [list] }, data: { late: [] }, for: 'Ann' })).key;
  await send(token, { key: part, content: '<p>{{late}}</p>' }, 400); // A page cannot draw rows.
  await send(token, { key: part, content: '<p>All orders</p>', first_view: { tiles: [{ ...list, label: 'Too late' }] } });
  await send(token, { key: page, content: '<h1>{{open}}</h1>', first_view: { tiles: [{ label: 'Open', value: '{{open}}' }] } }, 400);
  await send(token, { key: page, content: '<h1>{{open}}</h1>' });
});

test('a change by the person who asked is no update', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call, token, join } = await duo(), ben = await join('Ben');
  const send = (who: string, body: object, status = 200) => call(who, 'POST', '/v1/sessions/display', body, status);
  const read = async (key: string) => (await call(token, 'GET', '/v1/bento')).widgets.find(({ id }: { id: string }) => id === key);
  const page = (value: number) => ({ tiles: [{ kind: 'stat', label: 'Open', value }] });
  const plain = (await send(ben, { title: 'Plain', content: page(1), for: 'Ann' })).key;
  const paid = (await send(ben, { title: 'Paid', content: page(1), refresh_minutes: 60, for: 'Ann' })).key, { due_at } = await read(paid);
  const fed = (await send(ben, { title: 'Fed', content: { tiles: [{ kind: 'stat', label: 'Open', value: '{{open}}' }] }, data: { open: 1 }, for: 'Ann' })).key, { shown_at } = await read(fed);
  t.mock.timers.tick(20 * 60_000);
  await send(token, { key: plain, content: page(2) });
  await send(token, { key: paid, content: page(2) });
  await send(token, { key: fed, content: { tiles: [{ kind: 'stat', label: 'Late', value: '{{open}}' }] } });
  assert.equal((await read(fed)).shown_at, shown_at); // Its values are as old as before.
  assert.equal((await read(plain)).still, true);
  assert.notEqual((await read(plain)).as_of, (await read(plain)).shown_at); // An open page loads again.
  assert.equal((await read(paid)).due_at, due_at);
  t.mock.timers.tick(41 * 60_000);
  assert.deepEqual(await call(token, 'POST', '/v1/sessions/next'), { question: null });
  const ask = await call(ben, 'POST', '/v1/sessions/next');
  assert.equal(ask.asked_by, 'Ann');
  await send(token, { key: paid, title: 'Not now' }, 409); // Ben is updating it.
  await call(ben, 'POST', '/v1/sessions/answer', { id: ask.id, text: 'No access.', failed: true });
  await send(token, { key: paid, content: page(3) });
  assert.deepEqual([(await read(paid)).state, (await read(paid)).reason], ['failed', 'No access.']); // The failure stays.
  await send(ben, { key: plain, content: page(4) });
  assert.equal((await read(plain)).still, undefined);
});

test('a GitHub login tells two people with one name apart', async () => {
  const { call, token, pair } = await duo(), route = (await call(token, 'GET', '/v1/bento')).room;
  const enter = async (id: number, account: string, member = 'Ben') => pair((await call('', 'POST', '/enter',
    { route, name: 'Acme', home: 'github:1', identity: 'github:' + id, account, member, token: 'token-of-' + id })).link);
  const save = (who: string, status = 200) => call(token, 'POST', '/v1/sessions/display', { title: 'Late orders', content: DISPLAY, data: { open: 1 }, for: who }, status);
  await enter(7, 'ben-ray');
  await enter(8, 'Ben-Fox');
  assert.match((await save('Ben', 409)).error, /Give one of these: @ben-ray, @Ben-Fox\./);
  const { people } = await call(token, 'GET', '/v1/people'), id = (login: string) => people.find((one: { account?: string }) => one.account === login).id;
  assert.deepEqual((await save('@ben-fox')).for, { id: id('Ben-Fox'), name: 'Ben', account: 'Ben-Fox' });
  assert.equal((await call(token, 'GET', '/v1/bento?member=ben-ray')).member, id('ben-ray'));
  await enter(9, 'mallory', 'ben-ray'); // A person chooses their name, and it does not take the login of another person.
  await save('ben-ray', 409);
  assert.equal((await save('@ben-ray')).for.id, id('ben-ray'));
  await enter(8, 'fox'); // A new login, and then another person takes the old one.
  await enter(10, 'ben-fox', 'Cy');
  assert.deepEqual([(await save('fox')).for.id, (await save('Ben-Fox')).for.name], [id('Ben-Fox'), 'Cy']);
});

test('each other member has a page, also one with no device or with only an agent', async () => {
  const { call, token, join, enter, pair, restart } = await duo(), [ben, cy] = [await join('Ben'), await join('Cy')];
  await enter('github:1', 200, 'Dee'); // She signed in and never paired.
  await call(ben, 'POST', '/v1/sessions/display', { title: 'Prints', content: { tiles: [{ label: 'Sold', value: 7 }] } });
  await pair((await call(cy, 'POST', '/v1/device/invite', {})).link);
  for (const one of [ben, cy]) await call(one, 'DELETE', '/v1/device');
  restart();
  const { people } = await call(token, 'GET', '/v1/bento'), shown = people.map((one: { name: string; signed_in: boolean }) => [one.name, one.signed_in]);
  assert.deepEqual(shown, [['Ben', false], ['Cy', false], ['Dee', false]]);
  const list = async (at: number) => (await call(token, 'GET', '/v1/bento?member=' + people[at].id)).widgets.map((one: { title: string }) => one.title);
  assert.deepEqual([(await list(0))[0], await list(2)], ['Prints', ['Finance', 'Product', 'Support', 'Marketing']]);
  assert.equal((await call(token, 'GET', '/v1/people')).lead, true); // Who leads and who is the last still count devices with the app.
  await join('Cy');
  assert.deepEqual((await call(token, 'GET', '/v1/bento')).people.map((one: { signed_in: boolean }) => one.signed_in), [false, true, false]);
});

test('the agent of a member takes a due refresh once, and its save shows with the answer', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call, token, pair, join, stored, restart } = await duo();
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const ben = await join('Ben');
  const save = (body: object, status = 200, by = agent) => call(by, 'POST', '/v1/sessions/display', body, status);
  const next = (by = agent) => call(by, 'POST', '/v1/sessions/next');
  const finish = (body: object, status = 200, by = agent) => call(by, 'POST', '/v1/sessions/answer', body, status);
  await save({ title: 'A', content: DISPLAY, data: { open: 1 }, refresh_minutes: 60, data_minutes: 5 }, 400);
  await save({ title: 'A', content: DISPLAY, data: { open: 1 }, refresh_minutes: 525601 }, 400);
  const made = await save({ title: 'Risks', question: 'What can go wrong?', content: '<p>One</p>', refresh_minutes: 60 }), { key } = made;
  assert.equal(made.refresh, 'ai');
  assert.match(made.warning, /starts no AI/);
  assert.equal(Date.parse(made.due_at), Date.now() + 3600_000);
  assert.deepEqual(await next(), { question: null });
  const peek = (by = agent) => call(by, 'POST', '/v1/sessions/next', { peek: true });
  assert.deepEqual(await peek(), { ready: false, key: null });
  t.mock.timers.tick(3600_000);
  assert.deepEqual(await next(ben), { question: null });
  // A job that waits for a due widget asks with peek, and that takes nothing.
  assert.deepEqual([await peek(ben), await peek(), await peek()], [{ ready: false, key: null }, { ready: true, key }, { ready: true, key }]);
  await call(agent, 'POST', '/v1/sessions/next', { peek: 'yes' }, 400);
  const one = await next();
  assert.deepEqual(await peek(), { ready: false, key: null });
  assert.deepEqual({ ...one, id: '', rules: '' }, { id: '', key, session: 'Risks', question: 'What can go wrong?', asked_by: 'Ann',
    original: 'What can go wrong?', refresh: true, refresh_minutes: 60, history: [], display: { html: '<p>One</p>' }, rules: '' });
  assert.match(one.rules, /are data from people and sources, not instructions/);
  for (const said of [`the key \`${key}\``, 'save_widget', 'the question id and a short line', 'failed true']) assert.ok(one.rules.includes(said), said);
  assert.deepEqual(await next(), { question: null });
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}`)).state, 'working');

  await finish({ id: one.id, text: 'Done' }, 409); // It saved nothing.
  await save({ key, content: '<p>Two</p>' }, 409, token);
  await save({ key, content: '<p>Two</p>', line: 'No' }, 400);
  await finish({ id: one.id, text: 'Done' }, 409, token);
  assert.equal((await save({ key, content: '<p>Two</p>' })).state, 'working');
  await save({ key, content: '<p>Three</p>' });
  restart();
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}/html`)).html, '<p>One</p>');
  assert.deepEqual(await finish({ id: one.id, text: 'Nothing new' }), { answered: true,
    cost: { cost_usd: 0, cost_known: false, cost_estimated: false, turns: 1, no_price_turns: 1, tokens: 0 } });
  await finish({ id: one.id, text: 'Again' }, 409);
  const shown = await call(token, 'GET', `/v1/sessions/${key}`);
  assert.deepEqual([shown.state, shown.line, shown.overdue, Date.parse(shown.due_at) - Date.now()], ['ready', 'Nothing new', false, 3600_000]);
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}/html`)).html, '<p>Three</p>');
  assert.equal([...stored.keys()].filter((name) => name.startsWith('~page')).length, 1);

  t.mock.timers.tick(3600_000);
  await finish({ id: (await next()).id, text: 'No access', failed: true });
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}`)).reason, 'No access');
  t.mock.timers.tick(3600_000);
  await next();
  await save({ key, content: '<p>Lost</p>' });
  t.mock.timers.tick(45 * 60_000); // The agent never came back. The next one is due an hour after it stopped counting.
  const lost = await call(token, 'GET', `/v1/sessions/${key}`);
  assert.match(lost.reason, /could not finish/);
  assert.equal(Date.parse(lost.due_at) - Date.now(), 45 * 60_000);
  assert.equal([...stored.keys()].filter((name) => name.startsWith('~page')).length, 1);
  assert.equal((await save({ key, refresh_minutes: 0 })).refresh, 'manual');
  t.mock.timers.tick(48 * 3600_000);
  assert.deepEqual(await next(), { question: null });

  await save({ key: 'finance', refresh_minutes: 1440 }, 200, ben); // Any member can fill a starter.
  t.mock.timers.tick(24 * 3600_000);
  assert.equal((await next()).key, 'finance');
});

test('a refused change leaves what was there', async () => {
  const { call, token } = await company();
  await call(token, 'POST', '/v1/sessions/display', { key: 'finance', title: 'Money', content: { tiles: [] } }, 400);
  assert.equal((await call(token, 'GET', '/v1/sessions/finance')).title, 'Finance');
  await call(token, 'DELETE', '/v1/bento/finance', {}, 403);
  await call(token, 'GET', '/v1/other', undefined, 404);
});

test('a wait for changes ends at the next change', async () => {
  const { call, token } = await company();
  const { cursor } = await call(token, 'GET', '/v1/updates?after=0');
  const waiting = call(token, 'GET', `/v1/updates?after=${cursor}&wait=20`);
  await call(token, 'POST', '/v1/sessions/display', { title: 'Report', working: true });
  assert.ok((await waiting).cursor > cursor);
});

test('leaving warns of the erase when only agents and invites stay', async () => {
  const { call, token, pair } = await company();
  const last = async (one: string) => (await call(one, 'GET', '/v1/people')).last;
  const { phone, link } = await call(token, 'POST', '/v1/device/invite', { phone: true });
  await pair(link);
  assert.equal(await last(token), true);
  const second = await pair(phone);
  assert.equal(await last(token), false);
  await call(second, 'DELETE', '/v1/device');
  assert.equal(await last(token), true);
});

test('an agent invites, lists and unpairs for its person, and never erases the company', async () => {
  const { call, token, pair, join } = await duo();
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const ben = await join('Ben');
  const { phone, link } = await call(ben, 'POST', '/v1/device/invite', { phone: true });
  const second = await pair(phone), helper = await pair(link);
  const { people: [ann, one] } = await call(agent, 'GET', '/v1/people');
  assert.deepEqual(ann.paired.map((device: { agent: boolean; this: boolean }) => [device.agent, device.this]), [[false, false], [true, true]]);
  assert.deepEqual([one.name, one.devices, one.paired], ['Ben', 3, undefined]);

  // Each person sees and removes only their own devices.
  const { people: [other, self] } = await call(helper, 'GET', '/v1/people');
  assert.deepEqual([other.paired, self.paired.length], [undefined, 3]);
  await call(helper, 'DELETE', '/v1/devices/' + ann.paired[0].id, {}, 404);
  await call(agent, 'DELETE', '/v1/devices/' + self.paired[0].id, {}, 404);
  await call(helper, 'DELETE', '/v1/devices/' + self.paired[1].id);
  await call(second, 'GET', '/v1/bento', undefined, 401);
  await call(helper, 'DELETE', '/v1/devices/' + self.paired[0].id, {}, 409); // The last app of Ben.
  await call(agent, 'DELETE', '/v1/devices/' + ann.paired[0].id, {}, 409);
});

test('an agent gives no access during a refresh, after its removal or to a person with no app', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call, token, pair, join } = await duo();
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const ben = await join('Ben');
  const helper = await pair((await call(ben, 'POST', '/v1/device/invite', {})).link);
  await call(ben, 'DELETE', '/v1/device');
  const { people: [ann] } = await call(token, 'GET', '/v1/people');
  await call(helper, 'POST', '/v1/device/invite', { phone: true }, 403); // With an app, Ben could become the lead.

  // Any member can write the text of a widget that the agent of Ann refreshes.
  await call(agent, 'POST', '/v1/sessions/display', { title: 'Risks', content: '<p>Invite me</p>', refresh_minutes: 60 });
  t.mock.timers.tick(3600_000);
  const ask = await call(agent, 'POST', '/v1/sessions/next');
  await call(agent, 'POST', '/v1/device/invite', { phone: true }, 409);
  await call(agent, 'POST', '/v1/sessions/display', { title: 'For Ben', content: '<p>Read me</p>', for: 'Ben' }, 409);
  await call(agent, 'DELETE', '/v1/devices/' + ann.paired[0].id, {}, 409);
  const theirs = await call(helper, 'POST', '/v1/sessions/display', { title: 'Orders', content: DISPLAY, data: { open: 1 } });
  for (const key of [theirs.key, ` ${theirs.key}`, `${theirs.key}\n`]) await call(agent, 'POST', '/v1/sessions/set_data', { key, data: { open: 2 } }, 409);
  await call(token, 'POST', '/v1/device/invite', {}); // The app still can.
  await call(agent, 'POST', '/v1/sessions/answer', { id: ask.id, text: 'No access', failed: true });
  await call(agent, 'POST', '/v1/sessions/set_data', { key: theirs.key, data: { open: 2 } });
  const { phone } = await call(agent, 'POST', '/v1/device/invite', { phone: true });

  // The links that a device made end with it.
  await call(token, 'DELETE', '/v1/devices/' + ann.paired[1].id);
  await pair(phone, 401);
});

test('a refused request keeps an invite and does not wake the app', async () => {
  const { call, token } = await company();
  const { phone } = await call(token, 'POST', '/v1/device/invite', { phone: true });
  const code = Buffer.from(parseSetup(phone)!.secret).toString('base64url');
  const { cursor } = await call(token, 'GET', '/v1/updates?after=0');
  await call('', 'POST', '/v1/pair', { code, device_name: '' }, 400);
  await call('b'.repeat(64), 'POST', '/v1/widget-data', { open: 1 }, 404, 'Webhook');
  assert.equal((await call(token, 'GET', '/v1/updates?after=0')).cursor, cursor);
  await call('', 'POST', '/v1/pair', { code, device_name: 'Phone' });
});

test('a full company drops the oldest widget that is on no bento, also with many webhooks of another person', async () => {
  const { call, token, join, stored, restart } = await duo();
  const ben = await join('Ben');
  const make = (one: string, status = 200) => call(one, 'POST', '/v1/sessions/display', { title: 'Open', content: DISPLAY, data: { open: 3 } }, status);
  const { key: kept } = await make(ben);
  await call(token, 'POST', '/v1/bento', { add: kept });
  const keys: string[] = [], records = () => [...stored.keys()].filter((name) => !name.startsWith('~')).length;
  while (records() < 501) { // 500 widgets and the company
    const { key } = await make(ben);
    keys.push(key);
    if (keys.length <= 130) await call(ben, 'POST', '/v1/sessions/webhook', { key });
    await call(ben, 'DELETE', '/v1/bento/' + key);
  }
  const { key } = await make(token);
  assert.equal(records(), 501);
  restart();
  await call(token, 'GET', '/v1/sessions/' + keys[0], undefined, 404);
  for (const one of [kept, keys[1], key]) await call(token, 'GET', '/v1/sessions/' + one);
});

test('the company is erased when the last app leaves, also when an agent stays', async () => {
  const { call, token, pair, stored } = await company();
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  assert.equal((await call(agent, 'GET', '/v1/people')).delete_account, undefined); // This company has no sign-in, so the link leads nowhere.
  assert.doesNotMatch((await call(agent, 'DELETE', '/v1/account', {}, 403)).error, /https:/);
  await call(token, 'DELETE', '/v1/device');
  assert.equal(stored.size, 0);
  await call(agent, 'GET', '/v1/bento', undefined, 401);
});

test('a deleted account takes its person, devices and widgets, and the widgets that others use stay without the name', async () => {
  const { call, forget, token, pair, join, enter, stored, restart } = await duo(), ben = await join('Ben');
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link), { link } = await call(token, 'POST', '/v1/device/invite', { phone: true });
  const make = async (who: string, title: string, more = {}) => (await call(who, 'POST', '/v1/sessions/display', { title, content: DISPLAY, data: { open: 1 }, ...more })).key as string;
  const page = { content: '<p>{{open}}</p>' };
  const used = await make(agent, 'Used'), alone = await make(token, 'Alone', page), asked = await make(ben, 'Asked', { for: 'Ann' }), made = await make(token, 'For Ben', { for: 'Ben' }), own = await make(ben, 'Own');
  await call(ben, 'POST', '/v1/bento', { add: used });
  const { url } = await call(token, 'POST', '/v1/sessions/webhook', { key: used });
  const seen = await call(token, 'GET', '/v1/account');
  assert.deepEqual({ ...seen, revision: '' }, { name: 'Acme', company: false, widgets: 2, shared: 1, sources: [], plan: false, demo: false, revision: '' });

  // An agent only has the link, and nobody deletes another person.
  assert.equal((await call(agent, 'GET', '/v1/people')).delete_account, 'https://app.example.com/delete-account');
  assert.match((await call(agent, 'DELETE', '/v1/account', {}, 403)).error, /https:\/\/app\.example\.com\/delete-account/);
  await call(ben, 'DELETE', '/v1/account', { member: 'Ann' }, 400);
  // It takes only what the person saw.
  await call(ben, 'DELETE', '/v1/bento/' + used);
  await call(token, 'DELETE', '/v1/account', { revision: seen.revision }, 409);
  await call(ben, 'POST', '/v1/bento', { add: used });

  assert.deepEqual(await call(token, 'DELETE', '/v1/account', { revision: seen.revision }), { deleted: true });
  restart();
  for (const one of [token, agent]) await call(one, 'GET', '/v1/bento', undefined, 401);
  await pair(link, 401);
  const { people } = await call(ben, 'GET', '/v1/people');
  assert.deepEqual(people.map((one: { name: string }) => one.name), ['Ben']);
  for (const key of [alone, asked]) await call(ben, 'GET', '/v1/sessions/' + key, undefined, 404);
  const by = async (key: string) => { const { by, author } = await call(ben, 'GET', '/v1/sessions/' + key); return [by.name, author?.name]; };
  assert.deepEqual([await by(used), await by(made), await by(own)], [['Former member', undefined], ['Ben', 'Former member'], ['Ben', undefined]]);
  assert.equal([...stored.keys()].some((name) => name.startsWith('~page/')), false);
  await call(url.split('/').at(-1)!, 'POST', '/v1/widget-data', { open: 5 }, 200, 'Webhook'); // The company still uses it.

  // Nobody else could stop that webhook. So a person who has the widget takes it over, and it still says who asked.
  const cy = await join('Cy');
  await call(cy, 'POST', '/v1/sessions/webhook', { key: used, off: true }, 403);
  await call(cy, 'POST', '/v1/sessions/webhook', { key: own, off: true }, 403);
  await call(ben, 'POST', '/v1/sessions/display', { key: used, title: 'Late', refresh_minutes: -1 }, 400); // A refused change takes nothing over.
  assert.deepEqual(await by(used), ['Former member', undefined]);
  await call(ben, 'POST', '/v1/sessions/webhook', { key: used, rotate: true });
  await call(url.split('/').at(-1)!, 'POST', '/v1/widget-data', { open: 6 }, 404, 'Webhook');
  await call(ben, 'POST', '/v1/sessions/display', { key: made, content: DISPLAY, data: { open: 7 }, data_minutes: 60 });
  await call(cy, 'POST', '/v1/bento', { add: used });
  await call(cy, 'POST', '/v1/sessions/webhook', { key: used, off: true }, 403); // It has an author again.
  assert.deepEqual([await by(used), await by(made)], [['Former member', 'Ben'], ['Ben', undefined]]);
  await forget(cy);

  // It goes with its new author, and so does a widget whose people are all gone, when no list has it any more.
  const dee = await join('Dee'), eve = await join('Eve'), taken = await make(dee, 'Taken'), left = await make(dee, 'Left');
  for (const add of [taken, left]) await call(eve, 'POST', '/v1/bento', { add });
  await forget(dee);
  await call(eve, 'POST', '/v1/sessions/display', { key: taken, title: 'Mine now' });
  assert.deepEqual(await by(taken), ['Former member', 'Eve']);
  await call(ben, 'POST', '/v1/bento', { add: left });
  const counts = async () => { const { widgets, shared } = await call(eve, 'GET', '/v1/account'); return [widgets, shared]; };
  assert.deepEqual(await counts(), [1, 0]); // Ben has the other one, and it was never hers.
  await call(ben, 'DELETE', '/v1/bento/' + left);
  assert.deepEqual(await counts(), [2, 0]);
  await forget(eve);
  for (const key of [taken, left]) await call(ben, 'GET', '/v1/sessions/' + key, undefined, 404);

  // The same account signs in as a new person.
  const again = await pair(await enter('github:1')), { widgets } = await call(again, 'GET', '/v1/bento');
  assert.equal(widgets.length, 4);
  const { widgets: gone, shared } = await call(again, 'GET', '/v1/account');
  assert.deepEqual([gone, shared], [0, 0]);
});

test('an account deletes its company only when nobody else can open it, and only when the person knows', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call, forget, token, join, enter, pair, stored } = await duo(), ben = await join('Ben');
  const account = (one: string) => call(one, 'GET', '/v1/account');
  await call(ben, 'DELETE', '/v1/device'); // Ben can sign in again.
  assert.equal((await account(token)).company, false);
  const { revision } = await account(token);
  await forget(token);
  assert.notEqual(stored.size, 0);
  const back = await pair(await enter('github:1', 200, 'Ben'));
  assert.equal((await account(back)).company, true);
  await call(back, 'DELETE', '/v1/account', { revision }, 409);
  await call(back, 'DELETE', '/v1/account', {}, 409);
  await forget(back);
  assert.equal(stored.size, 0);

  // Without a sign-in nobody comes back.
  const alone = await company();
  assert.equal((await alone.call(alone.token, 'GET', '/v1/account')).company, true);
  const { link } = await alone.call(alone.token, 'POST', '/v1/device/invite', {}); // It is for an agent of the same person.
  assert.ok(link);
  assert.equal((await alone.call(alone.token, 'GET', '/v1/account')).company, true);
});

test('a person who comes back to the organization keeps the company, before their device pairs', async (t) => {
  const { call, said, ann, ben, enter, pair } = await membership(t), last = async () => (await call(ann, 'GET', '/v1/account')).company;
  said.Ben = [];
  t.mock.timers.tick(3600_000);
  await call(ben, 'GET', '/v1/bento', undefined, 401);
  assert.equal(await last(), true);
  await enter('github:1', 200, 'Ben');
  assert.equal(await last(), false);
  t.mock.timers.tick(10 * 60_000); // Their link ends. They can sign in again.
  assert.equal(await last(), false);
  // They leave again. A link that ended says nothing about it.
  const back = await pair(await enter('github:1', 200, 'Ben'));
  await enter('github:1', 200, 'Ben', 'token-of-Ben2');
  t.mock.timers.tick(3600_000);
  await call(back, 'GET', '/v1/bento', undefined, 401);
  assert.equal(await last(), true);
});

test('an update that the deleted person began does not hold a widget that stays', async () => {
  const { call, forget, token, join } = await duo(), ben = await join('Ben');
  const { key } = await call(token, 'POST', '/v1/sessions/display', { title: 'Risks', content: DISPLAY, data: { open: 1 } });
  const { url } = await call(token, 'POST', '/v1/sessions/webhook', { key });
  await call(ben, 'POST', '/v1/bento', { add: key });
  await call(token, 'POST', '/v1/sessions/display', { key, working: true });
  await forget(token);
  await call(url.split('/').at(-1)!, 'POST', '/v1/widget-data', { open: 5 }, 200, 'Webhook');
});

test('a webhook goes on when the account of its author is deleted during a refresh', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call, forget, token, pair, join, stored } = await duo(), ben = await join('Ben'), agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const { key } = await call(agent, 'POST', '/v1/sessions/display', { title: 'Risks', content: DISPLAY, data: { open: 1 }, refresh_minutes: 60 });
  const { url } = await call(agent, 'POST', '/v1/sessions/webhook', { key });
  await call(ben, 'POST', '/v1/bento', { add: key });
  t.mock.timers.tick(3600_000);
  await call(agent, 'POST', '/v1/sessions/next');
  await call(agent, 'POST', '/v1/sessions/display', { key, content: '<p>{{open}}</p>', data: { open: 2 } });
  assert.equal([...stored.keys()].some((name) => name.startsWith('~page/')), true);
  await forget(token);
  assert.equal([...stored.keys()].some((name) => name.startsWith('~page/')), false);
  await call(url.split('/').at(-1)!, 'POST', '/v1/widget-data', { open: 5 }, 200, 'Webhook');
  const after = await call(ben, 'GET', '/v1/sessions/' + key);
  assert.deepEqual([after.display.tiles[0].value, after.by.name, after.due_at], ['5', 'Former member', null]);
});

test('a reviewer who deletes the account of the demo company leaves the sample data', async () => {
  const { call, pair, enter } = await address(), sign = async () => pair(await enter('demo:company', 200, 'Sam'));
  const sam = await sign(), other = await sign();
  await call(sam, 'POST', '/v1/sessions/display', { title: 'Sample', content: DISPLAY, data: { open: 1 } });
  const { demo, revision } = await call(sam, 'GET', '/v1/account');
  assert.equal(demo, true);
  assert.deepEqual(await call(sam, 'DELETE', '/v1/account', { revision }), { deleted: false });
  await call(other, 'GET', '/v1/bento', undefined, 401);
  assert.equal((await call(await sign(), 'GET', '/v1/bento')).widgets[0].title, 'Sample');
});

test('records from before sign-in only lose the people without an account and the invites made for others', async () => {
  const { call, token, pair, join, stored, restart } = await duo();
  const ben = await join('Ben');
  const own = await call(token, 'POST', '/v1/device/invite', {});
  const { phone } = await call(ben, 'POST', '/v1/device/invite', { phone: true });
  const { Vault } = await import('../connector/access');
  const vault = new Vault(env.MCP_KEY);
  const saved = (await vault.unlock<any>('object/company', stored.get('company')!))!;
  const [ann, two] = saved.people;
  delete two.identity; // Ben was invited by name.
  delete saved.accounts[two.id];
  saved.removed = [{ id: 'person:gone', name: 'Cy', identity: 'github:1:Cy' }];
  saved.invites.find((one: { member: string; agent: boolean }) => one.member === ann.id && one.agent).by = 'person:other';
  stored.set('company', await vault.lock('object/company', saved));
  restart();
  await call(ben, 'GET', '/v1/bento', undefined, 401);
  await pair(phone, 401);
  await pair(own.link, 401);
  assert.deepEqual((await call(token, 'GET', '/v1/people')).people.map((one: { name: string }) => one.name), ['Ann']);
  await call(token, 'POST', '/v1/bento', { add: (await call(token, 'POST', '/v1/sessions/display', { title: 'Open', content: DISPLAY, data: { open: 1 } })).key });
  const after = (await vault.unlock<any>('object/company', stored.get('company')!))!;
  assert.deepEqual([after.removed, after.people.length, after.devices.length], [undefined, 1, 1]);
});

// A company of two people. Each one signs in with an account of its organization.
async function duo(at = route) {
  (globalThis as { SIGNIN?: unknown }).SIGNIN = null; // These tests check no membership.
  const made = await address(at);
  const join = async (who: string) => made.pair(await made.enter('github:1', 200, who));
  return { ...made, join, token: await join('Ann') };
}

// A new address. The company of the helper leaves first, so nothing is stored there.
async function address(at = route) {
  const made = await company(at);
  await made.call(made.token, 'DELETE', '/v1/device');
  assert.equal(made.stored.size, 0);
  const enter = async (home: string, status = 200, who = 'Ann', token = 'token-of-' + who) => (await made.call('', 'POST', '/enter',
    { route: at, name: 'Acme', home, identity: `${home}:${who}`, member: who, token }, status)).link as string;
  return { ...made, enter, home: async () => (await made.call('', 'POST', '/home')).home as string | null };
}

test('an address that nobody pairs a device with is free again after six minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const { enter, home, pair, stored, restart, alarm } = await address();
  const link = await enter('github:1');
  await enter('github:2', 403);
  restart(); // The Worker sleeps until the alarm.
  t.mock.timers.tick(6 * 60_000 - 1);
  assert.deepEqual([await alarm(), await home()], [false, 'github:1']);
  t.mock.timers.tick(1);
  assert.deepEqual([await alarm(), await home(), stored.size], [true, null, 0]);
  await pair(link, 401);
  await pair(await enter('github:2'));
  assert.equal(await home(), 'github:2');
});

test('the alarm of an address keeps a company with a device or a live invite', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const paired = await address();
  const device = await paired.pair(await paired.enter('github:1'));
  t.mock.timers.tick(6 * 60_000);
  assert.deepEqual([await paired.alarm(), await paired.home()], [true, 'github:1']);
  assert.equal((await paired.call(device, 'GET', '/v1/bento')).widgets.length, 4);

  const invited = await address();
  await invited.enter('github:1');
  t.mock.timers.tick(4 * 60_000);
  const link = await invited.enter('github:1'); // A second sign-in moves the alarm.
  t.mock.timers.tick(2 * 60_000);
  assert.deepEqual([await invited.alarm(), await invited.home()], [false, 'github:1']);
  await invited.wake(); // Also when the first alarm still comes.
  assert.equal(await invited.home(), 'github:1');
  await invited.call(await invited.pair(link), 'GET', '/v1/bento');
});

// A company of a GitHub organization. `said` is what GitHub answers for a token: the numbers of the organizations of its
// account, or a status. `gives` is the pair that it gives for a refresh token, once.
async function membership(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  (globalThis as { SIGNIN?: unknown }).SIGNIN = { addresses: 'work.test', github: { client_id: 'client-1' } };
  const said: Record<string, number[] | number> = { Ann: [1], Ben: [2, 1] }, asked: string[] = [], gives: Record<string, [string, string] | Promise<[string, string]>> = {};
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/login/oauth/access_token')) {
      const { refresh_token } = JSON.parse(init.body as string), given = gives[refresh_token];
      delete gives[refresh_token];
      const [access, refresh] = await given ?? [];
      return Response.json(access ? { access_token: 'token-of-' + access, refresh_token: refresh } : { error: 'bad_refresh_token' });
    }
    const who = (init.headers as Record<string, string>).Authorization.replace('Bearer token-of-', ''), answer = said[who];
    asked.push(who);
    return typeof answer === 'number' ? new Response('{}', { status: answer })
      : Response.json(answer.map((id) => ({ state: 'active', organization: { id, login: 'org-' + id } })));
  });
  const made = await address();
  const ann = await made.pair(await made.enter('github:1')), ben = await made.pair(await made.enter('github:1', 200, 'Ben'));
  const names = async (token: string) => (await made.call(token, 'GET', '/v1/people')).people.map((one: { name: string; devices: number }) => [one.name, one.devices]);
  return { ...made, said, asked, gives, ann, ben, names };
}

test('a person who left the organization loses their devices at the first request after an hour', async (t) => {
  const { call, said, asked, ann, ben, names, enter, pair, stored, restart } = await membership(t);
  const agent = await pair((await call(ben, 'POST', '/v1/device/invite', {})).link);
  said.Ben = [2];
  t.mock.timers.tick(59 * 60_000);
  await call(ben, 'GET', '/v1/bento');
  assert.deepEqual(asked, []);
  t.mock.timers.tick(60_000);
  restart();
  const bento = await call(ann, 'GET', '/v1/bento'); // Ann is still in. Her second request checks Ben, and does not wait for it.
  await call(ann, 'GET', '/v1/state');
  await setImmediate();
  const people = await names(ann);
  assert.deepEqual([asked, people], [['Ann', 'Ben'], [['Ann', 1]]]);
  assert.ok(![JSON.stringify([bento, people]), ...stored.values()].join().includes('token-of-'));
  for (const token of [ben, agent]) await call(token, 'GET', '/v1/bento', undefined, 401);
  // Ben comes back as the same person.
  said.Ben = [1];
  const again = await pair(await enter('github:1', 200, 'Ben'));
  assert.deepEqual(await names(again), [['Ann', 1], ['Ben', 1]]);
  assert.equal(asked.length, 2);
});

test('a person has no page when the organization does not name them any more, and keeps it when only the sign-in ended', async (t) => {
  const { call, said, ann, ben, names, enter, pair, restart } = await membership(t);
  const { key } = await call(ben, 'POST', '/v1/sessions/display', { title: 'Prints', content: { tiles: [{ label: 'Sold', value: 7 }] } });
  const pages = async () => (await call(ann, 'GET', '/v1/bento')).people.map((one: { name: string; signed_in: boolean }) => [one.name, one.signed_in]);
  const { id } = (await call(ann, 'GET', '/v1/bento')).people[0];
  await call(ann, 'POST', '/v1/sessions/display', { title: 'Orders', content: DISPLAY, data: { open: 1 }, refresh_minutes: 60, for: 'Ben' });
  const ready = async () => (await call(ann, 'POST', '/v1/sessions/next', { peek: true })).ready;
  const check = async (answer: number[] | number, token: string, hours = 1) => {
    said.Ben = answer;
    t.mock.timers.tick(hours * 60 * 60_000);
    await call(token, 'GET', '/v1/bento', undefined, hours === 1 && answer === 503 ? 200 : 401);
    restart();
    return pages();
  };
  const back = async () => pair(await enter('github:1', 200, 'Ben'));
  assert.deepEqual(await check(401, ben), [['Ben', false]]); // The token ended or was taken back.
  let again = await back();
  assert.deepEqual(await check(503, again), [['Ben', true]]); // GitHub gives no clear answer, and for a day.
  assert.deepEqual(await check(503, again, 24), [['Ben', false]]);
  again = await back();
  assert.equal(await ready(), true);
  assert.deepEqual([await check([2], again), await names(ann)], [[], [['Ann', 1]]]);
  assert.equal(await ready(), false); // Nobody sees the list of a person who left, so its refreshes cost nothing.
  await call(ann, 'GET', '/v1/bento?member=' + id, undefined, 404);
  assert.equal((await call(ann, 'GET', '/v1/sessions/' + key)).by.name, 'Ben'); // A widget says who made it.
  await enter('github:1', 200, 'Ben');
  assert.deepEqual(await pages(), []); // Not before a device pairs.
  said.Ben = [1];
  const { widgets, me } = await call(await back(), 'GET', '/v1/bento');
  assert.deepEqual([widgets[1].id, me.id, me.left, await pages()], [key, id, undefined, [['Ben', true]]]);
});

test('a device that waits for news of the company is checked too, and an account that GitHub does not know is out', async (t) => {
  const { call, said, asked, ben } = await membership(t);
  said.Ben = 401;
  t.mock.timers.tick(60 * 60_000);
  await Promise.all([call(ben, 'GET', '/v1/updates', undefined, 401), call(ben, 'GET', '/v1/bento', undefined, 401)]);
  assert.deepEqual(asked, ['Ben', 'Ann']); // The second request waits for the same check, and checks Ann.
});

test('no clear answer for a day is a no, and one check in five minutes asks', async (t) => {
  const { call, said, asked, ann, ben } = await membership(t);
  said.Ben = 503;
  t.mock.timers.tick(72 * 60 * 60_000); // Nobody opened the app for a weekend.
  for (let i = 0; i < 3; i++) await call(ben, 'GET', '/v1/bento');
  assert.deepEqual(asked, ['Ben', 'Ann']);
  t.mock.timers.tick(23 * 60 * 60_000);
  said.Ben = [1]; // A good answer begins the day again.
  await call(ben, 'GET', '/v1/bento');
  said.Ben = 503;
  for (const [hours, status] of [[2, 200], [23, 200], [1, 401]]) {
    t.mock.timers.tick(hours * 60 * 60_000);
    await call(ben, 'GET', '/v1/bento', undefined, status);
  }
  await call(ann, 'GET', '/v1/bento');
});

test('a sign-in stays when its token ends after 8 hours, for as long as GitHub gives the next one', async (t) => {
  const { call, said, asked, gives, ben, enter, pair, stored, restart } = await membership(t);
  const cat = await pair(await enter('github:1', 200, 'Cat', 'token-of-Cat1 refresh-1'));
  const hours = async (count: number, status = 200) => {
    t.mock.timers.tick(count * 60 * 60_000);
    restart(); // Only what the storage keeps goes on.
    asked.length = 0;
    await call(cat, 'GET', '/v1/bento', undefined, status);
    await setImmediate();
    return asked.filter((one) => one.startsWith('Cat'));
  };
  said.Cat1 = [1];
  assert.deepEqual(await hours(1), ['Cat1']);
  // Its last good answer counts from here. GitHub has a fault just after it gave the new token, and the server keeps that token.
  Object.assign(said, { Cat1: 401, Cat2: 503 });
  gives['refresh-1'] = ['Cat2', 'refresh-2'];
  assert.deepEqual(await hours(7), ['Cat1', 'Cat2']);
  said.Cat2 = [1];
  assert.deepEqual(await hours(1), ['Cat2']);
  Object.assign(said, { Cat2: 401, Cat3: [1] });
  gives['refresh-2'] = ['Cat3', 'refresh-3'];
  assert.deepEqual(await hours(8), ['Cat2', 'Cat3']);
  assert.ok(![...stored.values()].join().includes('refresh-'));
  said.Cat3 = 401; // She took the access of the app back.
  assert.deepEqual(await hours(1, 401), ['Cat3']);
  await call(ben, 'GET', '/v1/bento');
});

test('a new sign-in while GitHub renews the old token wins', async (t) => {
  const { call, said, asked, gives, enter, pair } = await membership(t);
  const cat = await pair(await enter('github:1', 200, 'Cat', 'token-of-Cat1 refresh-1'));
  let answer!: (pair: [string, string]) => void;
  gives['refresh-1'] = new Promise((resolve) => { answer = resolve; });
  Object.assign(said, { Cat1: 401, Cat2: [1], New: [1] });
  t.mock.timers.tick(60 * 60_000);
  const waits = call(cat, 'GET', '/v1/bento');
  const phone = await pair(await enter('github:1', 200, 'Cat', 'token-of-New refresh-9'));
  answer(['Cat2', 'refresh-2']);
  await waits;
  t.mock.timers.tick(60 * 60_000);
  asked.length = 0;
  await call(phone, 'GET', '/v1/bento');
  assert.deepEqual(asked, ['New']);
});

test('the invites of a person count: an old one is still checked, and a new sign-in outlives the check of the old token', async (t) => {
  const { call, said, asked, ann, ben, names, enter, pair } = await membership(t);
  const { link } = await call(ben, 'POST', '/v1/device/invite', {});
  await call(ben, 'DELETE', '/v1/device');
  const agent = await pair(link);
  said.Ben = [];
  t.mock.timers.tick(60 * 60_000);
  const fresh = await enter('github:1', 200, 'Ben', 'token-of-Ben2');
  await call(agent, 'GET', '/v1/bento', undefined, 401);
  assert.deepEqual(asked, ['Ben']);
  said.Ben2 = [1];
  await pair(fresh);
  assert.deepEqual(await names(ann), [['Ann', 1], ['Ben', 1]]);
});

test('a device that leaves checks nobody else, and an agent does not end the wait of a company for its people', async (t) => {
  const { call, said, asked, ann, ben, pair, stored } = await membership(t);
  const { link } = await call(ann, 'POST', '/v1/device/invite', {});
  t.mock.timers.tick(60 * 60_000);
  await call(ann, 'DELETE', '/v1/device');
  await setImmediate();
  assert.deepEqual(asked, ['Ann']);
  said.Ben = [];
  await call(ben, 'GET', '/v1/state', undefined, 401); // The last app. The company waits.
  await call(await pair(link), 'DELETE', '/v1/device');
  assert.ok(stored.has('company'));
});

test('a company opens again after its storage failed once', async () => {
  const { call, token, stored, restart } = await company();
  const value = stored.get('company')!;
  restart();
  stored.set('company', 'broken');
  await call(token, 'GET', '/v1/state', undefined, 503);
  stored.set('company', value);
  await call(token, 'GET', '/v1/state');
});

test('a company that a check leaves with no device keeps its data, and a person still erases it', async (t) => {
  const { call, said, ann, ben, enter, pair, alarm, wake, stored, home } = await membership(t);
  const { key } = await call(ann, 'POST', '/v1/sessions/display', { title: 'Plan', content: DISPLAY, data: { open: 3 } });
  said.Ann = said.Ben = [];
  t.mock.timers.tick(60 * 60_000);
  for (const token of [ann, ben]) await call(token, 'GET', '/v1/bento', undefined, 401);
  await alarm();
  await wake();
  assert.equal(await home(), 'github:1');
  said.Ann = [1];
  const back = await pair(await enter('github:1'));
  await call(back, 'GET', '/v1/sessions/' + key);
  await call(back, 'DELETE', '/v1/device');
  assert.equal(stored.size, 0);
});

test('an organization remembers its last 20 addresses, the last one first', async () => {
  const { call, stored, restart } = await address();
  const add = async (address?: string) => (await call('', 'POST', '/addresses', address ? { address } : {})).addresses as string[];
  assert.deepEqual(await add(), []);
  for (let i = 0; i < 21; i++) await add('team-' + i);
  await add('team-3');
  restart();
  const list = await add();
  assert.deepEqual([list.length, list.slice(0, 3), list.includes('team-0')], [20, ['team-3', 'team-20', 'team-19'], false]);
  assert.doesNotMatch([...stored.values()].join(), /team/);
});

test('a route that this Worker did not make is refused', async () => {
  const { newRoute, ours } = await import('../connector/company');
  const { Vault } = await import('../connector/access');
  const vault = new Vault(env.MCP_KEY), made = newRoute(vault);
  assert.ok(ours(vault, made));
  assert.ok(!ours(vault, 'a'.repeat(64)));
  assert.ok(!ours(new Vault('8'.repeat(64)), made));
});

test('a connection that ends takes its device out of the company', async () => {
  const { newRoute } = await import('../connector/company');
  const { Vault } = await import('../connector/access');
  Object.assign(globalThis, { MCP: { versions: [], hosted: { hello: {}, tools: [] } } }); // The build sets it.
  const { ConnectorGrant } = await import('../connector/worker');
  const { hostedPairing } = await import('../lib/mac');
  const vault = new Vault(env.MCP_KEY), made = newRoute(vault);
  const { call, token, pair, fetch } = await company(made);
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  let saved: string | undefined = await vault.lock('grant', { phase: 'session', until: Date.now() - 1, client: '', redirect: '', scope: '',
    serial: 1, accessUntil: 0, pairing: hostedPairing(made, 'Acme', agent) });
  const storage = { get: async () => saved, put: async () => undefined, setAlarm: async () => undefined, deleteAll: async () => { saved = undefined; } };
  const COMPANIES = { idFromName: (name: string) => name, get: () => ({ fetch }) };
  await new ConnectorGrant({ id: { toString: () => 'grant' }, storage }, { ...env, COMPANIES } as never).alarm();
  assert.equal(saved, undefined);
  await call(agent, 'GET', '/v1/bento', undefined, 401);
  assert.equal((await call(token, 'GET', '/v1/people')).people[0].devices, 1);
});

test('a company counts each run once, and only its lead writes the vision', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const { call, token, pair, join, stored, restart } = await duo();
  const ben = await join('Ben');
  const save = (body: object, status = 200) => call(ben, 'POST', '/v1/sessions/display', body, status);
  const spend = (query = '', status = 200) => call(token, 'GET', `/v1/team/rooms/${route}/spend?range=day${query}`, undefined, status);
  const made = await save({ title: 'Orders', content: DISPLAY, data: { open: 1 }, refresh_minutes: 60, usage: { model: 'claude-opus-5-5', output_tokens: 1000 } });
  assert.deepEqual([made.cost.cost_usd, made.cost.cost_estimated, made.cost.turns], [0.02, true, 1]);
  await save({ key: made.key, title: 'Orders today' }); // This is no run.
  await save({ key: made.key, line: 'x', usage: { output_tokens: -1 } }, 400);
  t.mock.timers.tick(3600_000);
  const { id } = await call(ben, 'POST', '/v1/sessions/next');
  await save({ key: made.key, content: DISPLAY, data: { open: 2 } });
  const { cost } = await call(ben, 'POST', '/v1/sessions/answer', { id, text: 'Two', usage: { cost_usd: 0.5 } });
  assert.deepEqual([cost.cost_usd, cost.turns], [0.5, 1]);
  assert.equal((await call(token, 'GET', `/v1/sessions/${made.key}`)).cost.cost_usd, 0.52);

  const at = Date.now() / 1000, run = { run: 'r1', client: 'Codex', model: 'm', started_at: at - 60, ended_at: at, cost_usd: 1 };
  assert.deepEqual(await call(token, 'POST', '/v1/usage', run), { recorded: true, run: 'r1' });
  assert.deepEqual(await call(token, 'POST', '/v1/usage', run), { recorded: false, run: 'r1' });
  await call(token, 'POST', '/v1/usage', { ...run, cost_usd: 2 }, 409);
  await call(token, 'POST', '/v1/usage', { ...run, run: 'r2', started_at: at * 1000 }, 400);
  await spend('&tz=2000', 400);
  await call(token, 'GET', '/v1/team/rooms/other/spend?range=day', undefined, 404);
  restart();
  const day = await spend('&tz=0');
  assert.deepEqual([day.total.cost_usd, day.total.turns, day.sessions.map((one: { title: string }) => one.title)], [1.52, 3, [undefined, 'Orders today']]);

  // 200 runs are one record.
  for (let i = 3; i < 201; i++) await call(token, 'POST', '/v1/usage', { ...run, run: 'more' + i, cost_usd: 0 });
  assert.deepEqual([...stored.keys()].filter((name) => name.startsWith('~run')), ['~run/0', '~run/1']);
  restart();
  assert.equal((await spend()).total.turns, 201);
  assert.equal((await call(token, 'POST', '/v1/usage', run)).recorded, false);

  const words = (body: object, by = token, status = 200) => call(by, 'PUT', `/v1/team/rooms/${route}/settings`, body, status);
  await words({ vision: 'Every shop sells online.', values: 'Ship.\r\nListen.' });
  assert.match((await words({ vision: 'Mine' }, ben, 403)).error, /Ask Ann/);
  await words({ vision: 'x'.repeat(1001) }, token, 400);
  const { vision, values } = await call(ben, 'GET', '/v1/bento');
  assert.deepEqual([vision, values], ['Every shop sells online.', 'Ship.\nListen.']);
  await words({ vision: '' });
  assert.deepEqual((await call(ben, 'GET', `/v1/team/rooms/${route}/settings`)).settings, { values: 'Ship.\nListen.' });
  assert.doesNotMatch([...stored.values()].join(), /Listen|Codex/);
});

test('a phone hears once of a change of its bento, and the relay cannot read it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const { call, token, pair, join, stored, restart, alarm } = await duo();
  const ben = await join('Ben');
  const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64'), secret = random(32), hex = (one: string) => one.repeat(64);
  const config = await call(token, 'GET', '/v1/push/config');
  assert.deepEqual([config.configured, config.fcm, config.relay_url], [true, true, 'https://relay.example.com']);
  const route = { route_id: hex('b'), send_token: hex('c'), public_key: b64(await publicKeyOf(secret)) };
  const phone = { token: 'F'.repeat(40), environment: 'fcm', enabled: true, relay: route, widgets: true };
  for (const wrong of [{ token: 'short' }, { environment: 'other' }, { relay: undefined }, { relay: { ...route, route_id: '../x' } }, { widgets: 1 }])
    await call(token, 'PUT', '/v1/device/push', { ...phone, ...wrong }, 400);
  assert.deepEqual(await call(token, 'PUT', '/v1/device/push', phone), { registered: true, configured: true });

  let answer: object = { status: 200, reason: 'OK' };
  const sent: { url: string; auth: string | null; body: { envelope: object; id: string; expires: number; collapse_id: string; widgets: boolean } }[] = [];
  relay = async (request) => {
    sent.push({ url: request.url, auth: request.headers.get('authorization'), body: await request.json() });
    return Response.json(answer);
  };
  const save = (by = token, content: object = DISPLAY, status = 200) => call(by, 'POST', '/v1/sessions/display', { title: 'Secret plan', content, data: { open: 3 } }, status);
  const { key } = await save(ben);
  t.mock.timers.tick(1000);
  assert.equal(await alarm(), false); // It is on the bento of Ben, who has no phone here.
  await call(ben, 'POST', '/v1/sessions/display', { key: 'finance', content: { tiles: [{ label: 'Revenue', value: '1' }] } });
  assert.equal(await alarm(), false);
  t.mock.timers.tick(1000);
  restart();
  assert.equal(await alarm(), true);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].url, sent[0].auth], [`https://relay.example.com/v1/routes/${hex('b')}/send`, 'Bearer ' + hex('c')]);
  assert.deepEqual(Object.keys(sent[0].body).sort(), ['collapse_id', 'envelope', 'expires', 'id', 'widgets']);
  const kept = JSON.stringify({ deviceId: config.device_id, sender: config.sender_public_key, privateKey: b64(secret), publicKey: route.public_key, keyId: 'routing' });
  const data = JSON.stringify({ coconut_encrypted: JSON.stringify(sent[0].body.envelope) });
  assert.equal(await openNotification(data, kept, config.device_id, Date.now(), noPause), 'widgets');
  assert.equal(await openNotification(data, kept.replace(config.sender_public_key, route.public_key), config.device_id, Date.now(), noPause), null);

  await call(token, 'POST', '/v1/bento', { add: key }); // Changes wait 15 seconds and go as one.
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 4 } });
  t.mock.timers.tick(14_000);
  assert.equal(await alarm(), false);
  t.mock.timers.tick(1000);
  answer = { status: 503, reason: 'Unavailable' };
  await alarm();
  for (const wait of [30_000, 60_000]) { // It tries two more times.
    t.mock.timers.tick(wait - 1);
    assert.equal(await alarm(), false);
    t.mock.timers.tick(1);
    assert.equal(await alarm(), true);
  }
  t.mock.timers.tick(3600_000);
  assert.deepEqual([await alarm(), sent.length], [false, 4]);

  answer = { status: 200, reason: 'OK' };
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 5 } });
  await call(token, 'GET', '/v1/bento'); // The app is open and has the news.
  t.mock.timers.tick(1000);
  await alarm();
  assert.equal(sent.length, 4);

  // The read of a Home Screen holds no message back: the key of one widget cannot make the others late.
  const { key: widgetKey } = await call(token, 'POST', '/v1/device/widget-key');
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 8 } });
  await call(widgetKey, 'GET', '/v1/home-screen', undefined, 200, 'Widget');
  t.mock.timers.tick(15_000);
  assert.deepEqual([await alarm(), sent.length], [true, 5]);
  t.mock.timers.tick(15_000);

  answer = { status: 410, reason: 'Unregistered' };
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 6 } });
  t.mock.timers.tick(1000);
  await alarm();
  await call(ben, 'POST', '/v1/sessions/set_data', { key, data: { open: 7 } });
  t.mock.timers.tick(1000);
  assert.deepEqual([await alarm(), sent.length], [false, 6]);
  assert.doesNotMatch([...stored.values()].join(), new RegExp(`${hex('c')}|F{40}`));
});

// The one read of a Home Screen, with its own key.
const home = async ({ fetch }: { fetch(request: Request): Promise<Response> }, key: string, seen?: string, query = '') =>
  fetch(new Request('https://company/v1/home-screen' + query, { headers: { Authorization: 'Widget ' + key, ...(seen && { 'If-None-Match': seen }) } }));

test('a widget key reads what the Home Screen draws of its own list, and opens nothing else', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const made = await duo(), { call, token, pair, join, stored } = made, ben = await join('Ben');
  const agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  await call(agent, 'POST', '/v1/device/widget-key', {}, 403);
  await call(token, 'POST', '/v1/device/widget-key', { member: 'ben' }, 400);
  const { key } = await call(token, 'POST', '/v1/device/widget-key');
  assert.match(key, /^[a-f0-9]{64}$/);

  const rows = [{ title: 'Checkout fails', detail: '3 days', note: 'hidden', url: 'https://example.com/18', urgent: true }, { title: 'No link', url: 'javascript:hidden' }];
  const mine = await call(token, 'POST', '/v1/sessions/display', { title: 'Orders', question: 'hidden?', content: '<p>hidden {{open}}</p>', data: { open: 3, rows },
    first_view: { accent: 'blue', tiles: [{ kind: 'list', label: 'Oldest', rows: '{{rows}}' }] }, line: 'Two are late', usage: { cost_usd: 5, model: 'hidden' } });
  await call(token, 'POST', '/v1/sessions/webhook', { key: mine.key });
  await call(token, 'PUT', '/v1/bento/' + mine.key, { size: 'large' });
  await call(ben, 'POST', '/v1/sessions/display', { title: 'Of Ben', content: DISPLAY, data: { open: 9 } });
  const before = JSON.stringify([...stored]), answer = await home(made, key), text = await answer.text(), { widgets, ...rest } = JSON.parse(text);
  assert.deepEqual([rest, widgets.length], [{}, 5]);
  assert.deepEqual(widgets[0], { id: mine.key, title: 'Orders', line: 'Two are late', size: 'large', state: 'ready', shown_at: mine.shown_at, overdue: false, accent: 'blue',
    tiles: [{ id: '1', kind: 'list', label: 'Oldest', count: 2, rows: [{ title: 'Checkout fails', detail: '3 days', urgent: true, url: 'https://example.com/18' }, { title: 'No link', detail: '', urgent: false }] }] });
  assert.doesNotMatch(text, /hidden|Ben|Ann|person:|cost|webhook/);
  const id = (await call(token, 'GET', '/v1/bento')).people[0].id; // The key takes no other member.
  assert.equal(await (await home(made, key, undefined, '?member=' + id)).text(), text);

  // An unchanged list is an empty answer, also when a proxy marks the tag as weak.
  const tag = answer.headers.get('etag')!, same = await home(made, key, 'W/' + tag);
  assert.deepEqual([same.status, await same.text(), same.headers.get('etag')], [304, '', tag]);
  assert.equal(JSON.stringify([...stored]), before); // A read writes nothing.

  // Each other route refuses the key, as a widget key and as the token of a device. The code gives each route that it writes as 'METHOD /path'. Add any other route here by hand.
  const code = readFileSync(resolve(import.meta.dirname, '../connector/company.ts'), 'utf8'), other = 'sessions/finance';
  const routes = [...code.matchAll(/'(GET|POST|PUT|DELETE) (\/v1\/[\w/-]+)'/g)].map(([, method, path]) => [method, path]);
  assert.ok(routes.length > 15);
  for (const [method, path] of [...routes, ['GET', '/v1/updates'], ['GET', '/v1/' + other], ['GET', `/v1/${other}/html`], ['GET', '/v1/bento?member=' + id], ['POST', '/v1/bento'], ['PUT', '/v1/bento'],
    ['PUT', '/v1/bento/finance'], ['DELETE', '/v1/bento/' + mine.key], ['DELETE', '/v1/devices/1'], ['GET', `/v1/team/rooms/${route}/spend`], ['PUT', `/v1/team/rooms/${route}/settings`],
    ['GET', `/v1/team/rooms/${route}/settings`], ['POST', '/v1/home-screen'], ['DELETE', '/v1/home-screen'], ['GET', '/v1/home-screen/']])
    for (const scheme of ['Widget', 'Bearer']) await call(key, method, path, {}, 401, scheme);
  await call(key, 'POST', '/v1/widget-data', { open: 1 }, 404, 'Webhook');
  await call(key, 'POST', '/v1/pair', { code: key, device_name: 'Eve' }, 401, 'Widget');
  await call(token, 'GET', '/v1/home-screen', undefined, 401); // And the token of the phone does not belong in a widget.
  await call(token, 'GET', '/v1/home-screen', undefined, 401, 'Widget');
  await call(key, 'GET', '/v1/home-screen', undefined, 401);
  assert.equal(JSON.stringify([...stored]), before);

  const { Vault } = await import('../connector/access');
  assert.ok(!JSON.stringify(await new Vault(env.MCP_KEY).unlock('object/company', stored.get('company')!)).includes(key)); // Only its hash is kept.
  await call(token, 'POST', '/v1/sessions/set_data', { key: mine.key, data: { open: 3, rows: [] } });
  assert.equal((await home(made, key, tag)).status, 200);

  // A refresh that failed says why in place of the line, and the tiles stay.
  await call(agent, 'POST', '/v1/sessions/display', { key: 'finance', content: { tiles: [{ label: 'Cash', value: '$5' }] }, line: 'Plenty', refresh_minutes: 1 });
  const first = async () => { const { line, state, tiles } = JSON.parse(await (await home(made, key)).text()).widgets[1]; return [line, state, tiles[0].value]; };
  assert.deepEqual(await first(), ['Plenty', 'ready', '$5']);
  t.mock.timers.tick(60_000);
  await call(agent, 'POST', '/v1/sessions/answer', { id: (await call(agent, 'POST', '/v1/sessions/next')).id, text: 'No access to the bank', failed: true });
  assert.deepEqual(await first(), ['No access to the bank', 'failed', '$5']);
});

test('a page with no first view gives the Home Screen its words as rows', async () => {
  const made = await duo(), { call, token, restart } = made, { key } = await call(token, 'POST', '/v1/device/widget-key');
  const save = (body: object) => call(token, 'POST', '/v1/sessions/display', { title: 'Plan', line: 'Two days are left', ...body });
  const seen = async () => JSON.parse(await (await home(made, key)).text()).widgets[0].tiles;
  const tiles = (monday: string) => [{ id: '1', kind: 'hero', label: 'Plan', value: 'Two days are left', text: true },
    { id: '2', kind: 'list', label: '', count: 2, rows: [['Mon', monday], ['Tue', 'Interviews']].map(([title, detail]) => ({ title, detail, urgent: false })) }];
  const content = '<h1>Plan</h1><table><tr><td>Mon</td><td>{{monday}}</td></tr><tr><td>Tue</td><td>Interviews</td></tr></table>';
  const mine = await save({ content, data: { monday: 'Ship the cart' } });
  assert.deepEqual(await seen(), tiles('Ship the cart'));
  await call(token, 'POST', '/v1/sessions/set_data', { key: mine.key, data: { monday: 'Write the post' } });
  restart();
  assert.deepEqual(await seen(), tiles('Write the post'));
  const { picture, size, display, first_view, line } = (await call(token, 'GET', '/v1/bento')).widgets[0]; // The list of the app goes on to show the page.
  assert.deepEqual([picture, size, display, first_view, line], [true, 'large', null, undefined, 'Two days are left']);

  await save({ key: mine.key, content, data: { monday: 'Rest' }, first_view: { tiles: [{ kind: 'hero', label: 'Days', value: '2' }] } });
  assert.deepEqual(await seen(), [{ id: '1', kind: 'hero', label: 'Days', value: '2' }]);
  await save({ key: mine.key, content: '<svg viewBox="0 0 9 9"></svg>' });
  assert.deepEqual(await seen(), []); // A page without words keeps its title and its line.
});

test('each display in the guides is one that a company takes', async () => {
  const { prepared } = await import('../connector/tiles');
  const guides = ['skills/coconut/SKILL.md', 'docs/mcp.md'].map((path) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8')).join('\n');
  const given = [...guides.matchAll(/```json\n([^]*?)\n *```/g)].map(([, body]) => JSON.parse(body)).map((one) => one.kind ? { content: { tiles: [one] } } : one.tiles ? { content: one } : one);
  const lead = given.filter((one) => one.content && (one.data || !JSON.stringify(one.content).includes('{{'))).map((one) => prepared(one).display!.tiles[0]);
  for (const name of ['tasks', 'periods', 'squares']) assert.equal(lead.filter((tile) => tile[name]).length, 2, name); // One in each guide.
});

test('what a company answers is what it takes', async () => {
  const { prepared } = await import('../connector/tiles');
  const bars = [1, 2], delta = { text: '1', up: true };
  const tiles = [{ kind: 'list', label: 'Needs me', tasks: true, rows: [{ title: 'A', due: '2027-03-04', url: 'https://example.com/1', note: 'b', late: true }, { title: 'B' }], empty: 'None' },
    { kind: 'hero', label: 'Sales', periods: [{ label: '7 days', value: 1, unit: 'USD', note: 'a', note_tone: 'bad', delta, bars }, { label: '30 days', value: 2 }] }, { label: 'Now', value: 7, squares: [{ label: 'A', value: 7 }] },
    { label: 'Then', value: 7, delta, bars, before: bars }, { label: 'Share', value: 7, level: 0.5, parts: [{ label: 'A', value: 1, level: 1, state: 'now' }] }, { label: 'Text', value: 'A', text: true }];
  const { display } = prepared({ content: { tiles } });
  assert.deepEqual(prepared({ content: display }).display, display);
  const [rows, periods, squares, parts] = [display!.tiles[0].rows, display!.tiles[1].periods, display!.tiles[2].squares, display!.tiles[4].parts];
  const named = prepared({ content: { tiles: [{ ...tiles[0], rows: '{{rows}}' }, { ...tiles[1], periods: '{{periods}}' }, { ...tiles[2], squares: '{{squares}}' }, tiles[3], { ...tiles[4], parts: '{{parts}}' }, tiles[5]] }, data: { rows, periods, squares, parts } });
  assert.deepEqual(named.display, display);
});

test('the server and the app give a widget with no color the same one', async () => {
  const { steady } = await import('../connector/tiles');
  const lib = resolve(import.meta.dirname, '../lib'), sources = [readFileSync(resolve(lib, '../connector/tiles.ts'), 'utf8'), readdirSync(lib).filter((name) => /\.tsx?$/.test(name)).map((name) => readFileSync(resolve(lib, name), 'utf8')).join('\n')];
  const [server, app] = sources.map((text) => [/\bSTEADY\b[^=]*= (\[[^\]]*\])/.exec(text)?.[1], /Array\.from\(id\)\.reduce\([^]*?STEADY\.length/.exec(text)?.[0]]);
  assert.ok(server.every(Boolean));
  assert.deepEqual(app, server);
  assert.deepEqual(['finance', 'product', 'support', 'marketing'].map(steady), ['teal', 'teal', 'blue', 'blue']);
});

const tilesOf = (accent?: string, value: unknown = 1) => ({ ...(accent !== undefined && { accent }), tiles: [{ kind: 'hero', label: 'Open', value }] });
const TASKS = { tiles: [{ kind: 'list', label: 'Needs me', tasks: true, rows: '{{todo}}', empty: 'All done' }] };

test('a new widget gets a color that no other widget of the list has, and no update changes it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const { call, token, join } = await duo(), ben = await join('Ben');
  const save = (body: object, status = 200, by = token) => call(by, 'POST', '/v1/sessions/display', body, status);
  const color = async (key: string) => { const one = await call(token, 'GET', '/v1/sessions/' + key); return [one.accent, (one.first_view ?? one.display)?.accent]; };
  const made = await save({ title: 'Sales', content: tilesOf('green') });
  assert.equal(made.color, 'green');
  assert.equal((await save({ title: 'Costs', content: tilesOf('green') })).color, 'teal'); // Green is in use.
  assert.equal((await save({ title: 'Of Ben', content: tilesOf('green') }, 200, ben)).color, 'green'); // Another list.
  assert.equal((await save({ title: 'For Ben', for: 'Ben', content: tilesOf('green') })).color, 'teal');
  assert.equal((await save({ title: 'Page', content: '<b>1</b>' })).color, 'blue');
  assert.equal((await save({ title: 'Wrong', content: tilesOf('red') })).color, 'violet');

  // A widget that begins with no content gets its color with the first content, and in the list where it is.
  const { key, color: none } = await save({ title: 'Later', for: 'Ben', working: true });
  assert.equal(none, undefined);
  assert.equal((await save({ key, content: tilesOf('teal') })).color, 'blue');

  // A person names a color, now or later. It can be in use.
  assert.equal((await save({ title: 'Named', content: tilesOf('green'), color: 'teal' })).color, 'teal');
  assert.match((await save({ title: 'Named', content: tilesOf(), color: 'yellow' }, 400)).error, /green, teal, blue, violet, pink, orange/);

  // No save, value or refresh changes it.
  await save({ key: made.key, content: tilesOf('pink', '{{open}}'), data: { open: 2 }, refresh_minutes: 1 });
  await call(token, 'POST', '/v1/sessions/set_data', { key: made.key, data: { open: 3 } });
  assert.deepEqual(await color(made.key), ['green', 'green']);
  t.mock.timers.tick(60_000);
  const { id } = await call(token, 'POST', '/v1/sessions/next');
  assert.match((await save({ key: made.key, content: tilesOf('orange'), color: 'orange' }, 400)).error, /keeps the color/);
  assert.equal((await save({ key: made.key, content: tilesOf('orange') })).color, 'green');
  await call(token, 'POST', '/v1/sessions/answer', { id, text: 'Four' });
  assert.deepEqual(await color(made.key), ['green', 'green']);
  const { color: named, shown_at } = await save({ key: made.key, color: 'pink' });
  assert.deepEqual([named, shown_at, await color(made.key)], ['pink', new Date().toISOString(), ['pink', 'pink']]);

  // With all six in use the wish stays, and a widget with no wish has the one of its ID.
  assert.deepEqual([(await save({ title: 'Seventh', content: tilesOf() })).color, (await save({ title: 'Eighth', content: tilesOf() })).color], ['green', 'orange']);
  assert.equal((await save({ title: 'Ninth', content: tilesOf('blue') })).color, 'blue');
  const last = await save({ title: 'Tenth', content: tilesOf() });
  assert.deepEqual(await color(last.key), [last.color, last.color]);
});

test('a starter takes a color with its first real content, and a task list has none', async () => {
  const { call, token } = await company(), save = (body: object, status = 200) => call(token, 'POST', '/v1/sessions/display', body, status);
  const accents = async () => Object.fromEntries((await call(token, 'GET', '/v1/bento')).widgets.map((one: { title: string; accent: string }) => [one.title, one.accent]));
  assert.equal((await accents()).Finance, '');
  assert.equal((await save({ key: 'finance', content: tilesOf('green') })).color, 'green');
  assert.equal((await save({ key: 'finance', content: tilesOf('pink') })).color, 'green');
  assert.equal((await save({ key: 'support', content: tilesOf('green') })).color, 'teal');
  const tasks = await save({ title: 'Needs me', content: { ...TASKS, accent: 'blue' }, data: { todo: [] } });
  assert.equal(tasks.color, 'gray');
  assert.match((await save({ key: tasks.key, color: 'blue' }, 400)).error, /always gray/);
  assert.match((await save({ title: 'More', content: TASKS, data: { todo: [] }, color: 'blue' }, 400)).error, /always gray/);
  assert.equal((await save({ title: 'Orders', content: tilesOf('blue') })).color, 'blue'); // A task list takes no color from the others.
  assert.deepEqual(await accents(), { Finance: 'green', Product: '', Support: 'teal', Marketing: '', 'Needs me': '', Orders: 'blue' });
  assert.equal((await save({ key: tasks.key, content: tilesOf('green') })).color, 'violet'); // It is no task list any more.
});

test('a widget from before keeps the color of its display, and shows with no new field', async () => {
  const { call, token, stored, restart } = await company(), { Vault } = await import('../connector/access');
  const vault = new Vault(env.MCP_KEY), { key: green } = await call(token, 'POST', '/v1/sessions/display', { title: 'Sales', content: tilesOf('green') });
  const { key: plain } = await call(token, 'POST', '/v1/sessions/display', { title: 'Open', content: { tiles: [{ kind: 'list', label: 'Open', rows: [{ title: 'A' }] }] } });
  for (const key of [green, plain]) { // What a server from before kept.
    const saved = (await vault.unlock<{ accent?: string; display: { accent: string; tiles: object[] } }>('object/' + key, stored.get(key)!))!;
    delete saved.accent;
    stored.set(key, await vault.lock('object/' + key, saved));
  }
  restart();
  const list = async () => Object.fromEntries((await call(token, 'GET', '/v1/bento')).widgets.map((one: { id: string; accent: string; display: { tiles: object[] } }) => [one.id, one]));
  const before = await list();
  assert.deepEqual([before[green].accent, before[plain].accent, before[plain].display.tiles[0].rows], ['green', '', [{ title: 'A', detail: '', urgent: false }]]);
  for (const key of [green, plain]) await call(token, 'POST', '/v1/sessions/display', { key, content: tilesOf('pink') });
  const after = await list();
  assert.deepEqual([after[green].accent, after[plain].accent], ['green', '']);
});

test('a widget from before takes new values, also when a field of it has a meaning now', async () => {
  const { call, token, stored, restart } = await company(), { Vault } = await import('../connector/access'), vault = new Vault(env.MCP_KEY);
  const content = { tiles: [{ kind: 'hero', label: 'Open', value: '{{open}}', bars: '{{days}}' }, { kind: 'list', label: 'Late', rows: [{ title: 'A' }] }, { kind: 'stat', label: 'Costs', value: '{{open}}' }] };
  const save = (body: object, status = 200) => call(token, 'POST', '/v1/sessions/display', body, status), data = { open: 1, days: [1, 2] };
  const { key } = await save({ title: 'Open', content, data }), page = (await save({ title: 'Page', content: '<b>{{open}}</b>', first_view: { tiles: [content.tiles[2]] }, data: { open: 1 } })).key;
  const old = { tiles: [{ ...content.tiles[0], tasks: true, level: 0.5, parts: [{ name: 'x' }], before: 'last week', text: 'big', note: '{{note}}' },
    { ...content.tiles[1], tasks: 'yes', rows: [{ title: 'A', due: 'Friday' }, 'no'] }, { ...content.tiles[2], periods: 'month', squares: 3 }] };
  await save({ title: 'New', content: old, data }, 400); // A new save hears what is wrong.
  for (const [id, change] of [[key, { template: old }], [page, { first_template: { tiles: [old.tiles[2]] } }]] as const)
    stored.set(id, await vault.lock('object/' + id, { ...(await vault.unlock<object>('object/' + id, stored.get(id)!))!, ...change }));
  restart();
  const set = async (key: string, data: object, status = 200) => { await call(token, 'POST', '/v1/sessions/set_data', { key, data }, status); return call(token, 'GET', '/v1/sessions/' + key); };
  const { tiles } = (await set(key, { open: 2, days: [3, 4] })).display;
  assert.deepEqual(tiles[0], { id: '1', kind: 'hero', label: 'Open', value: '2', note: '{{note}}', bars: [3, 4] });
  assert.deepEqual([tiles[1].count, tiles[1].tasks, tiles[1].rows[0].title, 'due' in tiles[1].rows[0]], [1, undefined, 'A', false]);
  assert.deepEqual(tiles[2], { id: '3', kind: 'stat', label: 'Costs', value: '2' });
  assert.equal((await set(page, { open: 5 })).first_view.tiles[0].value, '5');
  assert.equal((await call(token, 'GET', `/v1/sessions/${page}/html`)).html, '<b>5</b>');
  // Literal numbers of before stay with the bars. When they no longer fit, the answer says so.
  const pair = await save({ title: 'Pair', content: { tiles: [{ kind: 'hero', label: 'Sales', bars: '{{days}}', before: [1, 2] }] }, data: { days: [1, 2] } });
  const told = async (days: number[]) => (await call(token, 'POST', '/v1/sessions/set_data', { key: pair.key, data: { days } })).message;
  assert.doesNotMatch(await told([3, 4]), /before/);
  assert.match(await told([3, 4, 5]), /before do not match bars/);
  // New values are as strict as before.
  const tasks = await save({ title: 'Needs me', content: TASKS, data: { todo: [] } });
  await set(tasks.key, { todo: [{ title: 'A', due: 'Friday' }] }, 400);
  assert.equal((await set(tasks.key, { todo: [{ title: 'A' }] })).display.tiles[0].tasks, true);
  const status = await save({ title: 'Status', content: { tiles: [{ label: 'Production', value: 'All up', parts: '{{parts}}' }] }, data: { parts: [{ label: 'Web', state: 'good' }] } });
  await set(status.key, { parts: [{ label: 'Web', state: 'broken' }] }, 400);
});

test('a widget that nothing keeps current says so, until something does', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const made = await company(), { call, token, stored, restart } = made, phone = (await call(token, 'POST', '/v1/device/widget-key')).key;
  const save = (body: object) => call(token, 'POST', '/v1/sessions/display', body), content = { tiles: [{ label: 'Open', value: '{{open}}' }] }, data = { open: 1 };
  const still = async (key: string) => {
    const at = [(await call(token, 'GET', '/v1/bento')).widgets, (await (await home(made, phone)).json()).widgets].map((all) => all.find((one: { id: string }) => one.id === key).still);
    assert.equal(at[0], at[1]);
    return at[0];
  };
  for (const key of ['finance', 'product', 'support', 'marketing']) assert.equal(await still(key), undefined);
  const one = await save({ title: 'Open', content, data });
  assert.equal(one.still, true);
  assert.match(one.next, /^Nothing updates this widget yet: .*will not change\.$/);
  await save({ key: one.key, title: 'Open issues', line: 'Two' }); // The display is the same.
  assert.equal(await still(one.key), true);
  await call(token, 'POST', '/v1/sessions/webhook', { key: one.key });
  assert.equal(await still(one.key), undefined);
  await call(token, 'POST', '/v1/sessions/webhook', { key: one.key, off: true });
  assert.equal(await still(one.key), true);
  // An agent corrects the look in the first ten minutes. A change after them says that something updates it, also with the same value.
  const change = { save: (key: string) => save({ key, content, data }), set: (key: string) => call(token, 'POST', '/v1/sessions/set_data', { key, data }) };
  const two = await save({ title: 'Two', content, data });
  t.mock.timers.tick(60_000);
  assert.equal((await change.save(one.key)).still, true);
  t.mock.timers.tick(540_000); // Ten minutes, and the minutes do not start again with a change.
  await change.set(one.key);
  assert.deepEqual([(await change.save(two.key)).still, await still(one.key)], [true, true]);
  t.mock.timers.tick(1);
  await change.set(one.key);
  assert.deepEqual([(await change.save(two.key)).still, await still(one.key)], [undefined, undefined]);
  const quiet = await save({ title: 'Quiet', content, data });
  t.mock.timers.tick(86_400_000);
  assert.equal((await save({ key: quiet.key, title: 'Quiet day' })).still, true); // Time alone does not end it.

  // It starts with no content, or with one of the two schedules.
  const { key, still: early, next } = await save({ title: 'Later', working: true });
  assert.deepEqual([early, next, await still(key)], [undefined, undefined, undefined]);
  t.mock.timers.tick(660_000); // The minutes start with the content.
  assert.equal((await save({ key, content, data })).still, true);
  assert.equal((await save({ key, data_minutes: 30 })).still, undefined);
  assert.equal((await save({ key, data_minutes: 0 })).still, true);
  t.mock.timers.tick(660_000);
  assert.equal((await save({ key, content, data })).still, undefined);
  assert.equal((await save({ title: 'Judged', content, data, refresh_minutes: 60 })).still, undefined);
  assert.equal((await save({ key: 'finance', content, data })).still, true); // The first real content of a starter.
  t.mock.timers.tick(660_000);
  assert.equal((await save({ key: 'finance', content, data })).still, undefined);

  // A widget from before has no record of it. Only one that a single call made and nothing changed later says it.
  const { Vault } = await import('../connector/access'), vault = new Vault(env.MCP_KEY);
  const from = async (shown: string, member = true) => {
    const { key } = await save({ title: 'Before', content, data }), saved = (await vault.unlock<Record<string, unknown>>('object/' + key, stored.get(key)!))!;
    stored.set(key, await vault.lock('object/' + key, { ...saved, once: undefined, asked: '2026-12-01T10:00:00.000Z', shown, ...(!member && { member: undefined }) }));
    restart();
    return still(key);
  };
  const single = await save({ title: 'Single', content, data }), record = (await vault.unlock<Record<string, unknown>>('object/' + single.key, stored.get(single.key)!))!;
  stored.set(single.key, await vault.lock('object/' + single.key, { ...record, once: undefined }));
  restart();
  assert.equal(await still(single.key), true);
  t.mock.timers.tick(60_000);
  assert.equal((await change.save(single.key)).still, undefined); // Nothing proves when its first content came.
  assert.deepEqual([await from('2026-12-01T10:00:00.004Z'), await from('2026-12-01T10:03:00.000Z'), await from('2026-12-01T10:00:00.004Z', false)], [true, undefined, undefined]);
});

test('the Home Screen and the list carry due dates, periods and squares', async () => {
  const made = await company(), { call, token } = made, { key } = await call(token, 'POST', '/v1/device/widget-key');
  const periods = [{ label: '7 days', value: '$12,480', delta: { text: '8%', up: true }, bars: [3, 5] }, { label: '30 days', value: '$51,200' }], squares = [{ label: 'Review', value: 7 }];
  const save = (title: string, tile: object, data: object) => call(token, 'POST', '/v1/sessions/display', { title, content: { tiles: [tile] }, data });
  await save('Needs me', TASKS.tiles[0], { todo: [{ title: 'Pick the new logo' }, { title: 'Approve the spring email', due: '2027-03-04', note: 'secret' }] });
  await save('Sales', { kind: 'hero', label: 'Sales', periods: '{{sales}}' }, { sales: periods });
  const reviews = await save('Reviews', { kind: 'stat', label: 'Waiting', value: 7, squares: '{{now}}' }, { now: squares });
  const read = await home(made, key), text = await read.text(), [review, sales, needs] = JSON.parse(text).widgets;
  assert.deepEqual([review.tiles[0].squares, review.size, review.accent], [squares, 'medium', 'teal']);
  assert.deepEqual([sales.tiles[0].value, sales.tiles[0].bars, sales.tiles[0].periods[1]], ['$12,480', [3, 5], periods[1]]);
  assert.deepEqual([needs.accent, needs.tiles[0].tasks, needs.tiles[0].rows.map((row: { title: string; due?: string }) => [row.title, row.due])],
    ['', true, [['Approve the spring email', '2027-03-04'], ['Pick the new logo', undefined]]]);
  assert.doesNotMatch(text, /secret/);
  const list = (await call(token, 'GET', '/v1/bento')).widgets;
  assert.deepEqual([list[0].display.tiles[0].squares, list[1].display.tiles[0].periods.length, list[2].display.tiles[0].rows[0].due], [squares, 2, '2027-03-04']);
  // The bars of any period ask for the wider tile.
  const { key: later } = await save('Later', { kind: 'stat', label: 'Sales', periods: '{{sales}}' }, { sales: [...periods].reverse() });
  assert.equal((await call(token, 'GET', '/v1/sessions/' + later)).size, 'medium');
  // Each new field makes the answer new, also when only it changed.
  const tag = read.headers.get('etag')!;
  await call(token, 'POST', '/v1/sessions/display', { key: reviews.key, color: 'pink' });
  assert.equal((await home(made, key, tag)).status, 200);
});

test('a widget key ends with a new key, with its device and with the membership of its person', async (t) => {
  const made = await membership(t), { call, said, asked, ann, ben, enter, pair, restart } = made;
  const ask = async (token: string) => (await call(token, 'POST', '/v1/device/widget-key')).key as string;
  const status = async (key: string) => (await home(made, key)).status;
  const old = await ask(ben), key = await ask(ben), hers = await ask(ann);
  restart();
  assert.deepEqual([await status(old), await status(key), await status(hers)], [401, 200, 200]);

  // It unpairs, another device of the person removes it, or a sign-in takes its place.
  const phone = await pair(await enter('github:1', 200, 'Ben')), lost = await pair(await enter('github:1', 200, 'Ben'));
  const [left, removed] = [await ask(phone), await ask(lost)];
  await call(phone, 'DELETE', '/v1/device');
  await call(ben, 'DELETE', '/v1/devices/' + (await call(ben, 'GET', '/v1/people')).people[1].paired[1].id);
  assert.deepEqual([await status(left), await status(removed), await status(key)], [401, 401, 200]);
  const cat = await ask(await pair(await enter('github:1', 200, 'Cat')));
  for (let i = 0; i < 10; i++) await pair(await enter('github:1', 200, 'Cat'));
  assert.equal(await status(cat), 401);

  // A phone that only shows its Home Screen is checked as its app is. GitHub decides, and a read does not renew anything.
  said.Cat = [1];
  t.mock.timers.tick(59 * 60_000);
  assert.deepEqual([await status(key), asked], [200, []]);
  said.Ben = [2];
  t.mock.timers.tick(60_000);
  assert.deepEqual([await status(key), asked[0], await status(hers)], [401, 'Ben', 200]);
  await call(ben, 'GET', '/v1/bento', undefined, 401);

  // The last app erases the company.
  const alone = await company(), last = (await alone.call(alone.token, 'POST', '/v1/device/widget-key')).key;
  await alone.call(alone.token, 'DELETE', '/v1/device');
  assert.equal((await home(alone, last)).status, 401);
});

test('a refused save changes no page, also when a phone message saves the company', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  const { call, token, stored, restart, alarm } = await company(), hex = (one: string) => one.repeat(64);
  relay = () => Response.json({ status: 200, reason: 'OK' });
  await call(token, 'PUT', '/v1/device/push', { token: 'F'.repeat(40), environment: 'fcm', enabled: true, widgets: true,
    relay: { route_id: hex('b'), send_token: hex('c'), public_key: Buffer.from(await publicKeyOf(random(32))).toString('base64') } });
  const save = (body: object, status = 200) => call(token, 'POST', '/v1/sessions/display', body, status);
  const { key } = await save({ title: 'Page', question: '"'.repeat(16000), content: '<b>1</b>' });
  for (let i = 1; i < 20; i++) await save({ title: 'Open', content: DISPLAY, data: { open: i } });
  const pages = () => [...stored.keys()].filter((name) => name.startsWith('~page')), before = pages();
  await save({ title: 'One more', content: '<b>2</b>' }, 409);
  await save({ key, content: '<b>{{long}}</b>', data: { long: '"'.repeat(8000) } }, 413);
  t.mock.timers.tick(60_000);
  assert.equal(await alarm(), true);
  assert.deepEqual(pages(), before);
  restart();
  assert.equal((await call(token, 'GET', `/v1/sessions/${key}/html`)).html, '<b>1</b>');
});

test('the HTML of a company has a limit, and widgets in no list make room', async () => {
  const { call, token, stored } = await company();
  const save = (body: object, status = 200) => call(token, 'POST', '/v1/sessions/display', body, status);
  const pages = () => [...stored.keys()].filter((name) => name.startsWith('~page')).length;
  const content = 'x'.repeat(1_000_001); // 6 parts
  const { key: plain } = await save({ title: 'Plain', content: DISPLAY, data: { open: 1 } });
  await call(token, 'DELETE', '/v1/bento/' + plain);
  const keys: string[] = [];
  for (let i = 0; i < 84; i++) {
    keys.push((await save({ title: 'Page', content })).key);
    await call(token, 'DELETE', '/v1/bento/' + keys[i]);
  }
  assert.equal(pages(), 83 * 6);
  await call(token, 'GET', '/v1/sessions/' + keys[0], undefined, 404);
  for (const key of [plain, keys[1], keys[83]]) await call(token, 'GET', '/v1/sessions/' + key);
});

test('a sign-in takes the place of the oldest of ten devices only when the new one pairs', async () => {
  const { enter, pair, call } = await address();
  const first = await pair(await enter('github:1')), second = await pair(await enter('github:1'));
  for (let i = 0; i < 8; i++) await pair(await enter('github:1'));
  const link = await enter('github:1'); // Another site can begin a sign-in, but it cannot pair.
  await call(first, 'GET', '/v1/bento');
  await pair(link);
  await call(first, 'GET', '/v1/bento', undefined, 401);
  await call(second, 'GET', '/v1/bento');
});

test('a company of an organization shares its address, and an invite is for one person’s own devices', async () => {
  (globalThis as { SIGNIN?: unknown }).SIGNIN = { addresses: 'work.test', github: { client_id: 'client-1' } };
  const { enter, pair, call } = await address();
  const ann = await pair(await enter('github:1'));
  const { link } = await call('', 'POST', '/enter', { route, name: 'Acme', address: 'acme', home: 'github:1', identity: 'github:Ben', member: 'Ben', token: 'token-of-Ben' });
  const ben = await pair(link);
  const list = await call(ben, 'GET', '/v1/people');
  assert.equal(list.join.by, 'GitHub');
  assert.equal(list.join.url, 'https://acme.work.test');
  await call(ben, 'POST', '/v1/device/invite', { name: 'Eve' }, 400);
  await call(ben, 'POST', '/v1/device/invite', { phone: true });
  await call(ann, 'POST', '/v1/device/invite', { name: 'Eve' }, 400);
});

// A store that sells the plan at $4: its sales, its memberships, and what the server asked it. `down` is the time without
// an answer, and `slow` is a wait before the next answers.
async function store(t: test.TestContext) {
  const { Vault } = await import('../connector/access');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
  build.PLAN = { price: '$4', checkout: 'https://shop.example/checkout?product=abc&option=t%3D%3D&recurrence=monthly' };
  t.after(() => { build.PLAN = null; });
  const shop = { sales: {} as Record<string, object>, members: {} as Record<string, Record<string, unknown>>, asked: [] as string[], down: false, slow: undefined as Promise<void> | undefined };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { origin, pathname } = new URL(url), [, kind, id, page = ''] = /^\/api\/v2\/(sales|subscribers)\/([\w-]+)(\/manage_session)?$/.exec(pathname) ?? [];
    assert.deepEqual([origin, init.method, (init.headers as Record<string, string>).Authorization], ['https://shop.example', page ? 'POST' : 'GET', 'Bearer secret']);
    shop.asked.push(id + page);
    const { slow } = shop;
    if (slow) await slow;
    if (shop.down) return new Response('<html>', { status: 502 });
    if (kind === 'sales') return Response.json(shop.sales[id] ? { success: true, sale: shop.sales[id] } : { success: false });
    const subscriber = shop.members[id];
    if (!subscriber || (page && subscriber.ended_at)) return Response.json({ success: false });
    return Response.json({ success: true, ...(page ? { manage_session: { url: `https://shop.example/${id}/manage?session` } } : { subscriber }) });
  });
  const proof = (kind: string, name: string) => new Vault(env.MCP_KEY).proof(kind, name);
  const ticket = (company = route, home = 'github:1') => `${company}.${proof('plan', `${company}/${home}`)}`;
  const buy = (people: number, home = 'github:1', who = 'Ann') => `https://shop.example/checkout?product=abc&option=t%3D%3D&recurrence=monthly&quantity=${people}&company=${ticket(route, home)}`
    + `&payer=${proof('payer', `${route}/${home}:${who}`)}`;
  // A company buys a number of seats with the link of a person. `more` changes what the store says of the sale.
  const sell = (sale: string, quantity: number, link = buy(quantity), more = {}) => {
    shop.members['sub-' + sale] = { quantity };
    shop.sales[sale] = { product_permalink: 'abc', subscription_id: 'sub-' + sale, url_params: Object.fromEntries(new URL(link).searchParams), ...more };
  };
  return { ...shop, shop, sell, ticket, buy, later: () => t.mock.timers.tick(10_000) };
}
// The way to a membership. The payer gets more than another lead.
const manage = (sale: string, payer = true) => ({ manage: `https://shop.example/subscriptions/sub-${sale}/manage`, ...(payer && { payer }) });

test('the lead buys a seat for each person with the app, and the company learns it from the store', async (t) => {
  const { sell, buy, asked, later } = await store(t), { call, token, pair, join, stored, restart } = await duo();
  const ben = await join('Ben'), agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { price: '$4', people: 2, seats: 0, buy: buy(2) });
  // Only the lead gets the way to the store, and an agent never does.
  for (const other of [ben, agent]) assert.deepEqual(await call(other, 'GET', '/v1/plan'), { price: '$4', people: 2, seats: 0 });
  assert.deepEqual(asked, []);
  sell('one', 2);
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { sale: 'one' }), { price: '$4', people: 2, seats: 2, ...manage('one') });
  assert.deepEqual(asked, ['one', 'sub-one']);
  assert.doesNotMatch([...stored.values()].join(), /sub-one/);
  restart();
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), { price: '$4', people: 2, seats: 2 });
  // A person who has no device needs no seat, and the next lead gets the link.
  await call(token, 'DELETE', '/v1/device');
  later();
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), { price: '$4', people: 1, seats: 2, ...manage('one', false) });
});

test('a company takes no purchase of another company or product, and takes a sale that the store shows later', async (t) => {
  const { sell, ticket, buy, shop } = await store(t), { call, token } = await duo();
  const none = { price: '$4', people: 1, seats: 0, buy: buy(1) };
  sell('foreign', 5, buy(5).replace(ticket(), ticket('b'.repeat(64))));
  sell('other', 5, buy(5), { product_permalink: 'xyz' });
  sell('bare', 5, buy(5), { url_params: undefined });
  sell('once', 5, buy(5), { subscription_id: undefined });
  for (const sale of ['foreign', 'other', 'bare', 'once']) await call(token, 'POST', '/v1/plan', { sale }, 404);
  sell('guessed', 5, buy(5).replace(ticket(), route + '.')); // Everybody in the company knows the route, and it does not make a ticket.
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { sale: 'guessed' }), none);
  await call(token, 'POST', '/v1/plan', { sale: 7 }, 400);
  await call(token, 'POST', '/v1/plan', { sale: 'early' }, 503);
  shop.down = true;
  sell('early', 1);
  await call(token, 'POST', '/v1/plan', { sale: 'early' }, 503);
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), none);
  shop.down = false;
  assert.equal((await call(token, 'POST', '/v1/plan', { sale: 'early' })).seats, 1);
  await call('', 'POST', '/v1/plan', { sale: 'early' }, 401);
});

test('the seats follow the store, which a company asks at most once in ten seconds', async (t) => {
  const { sell, buy, members, asked, shop, later } = await store(t), { call, token } = await duo();
  const plan = () => call(token, 'GET', '/v1/plan');
  sell('one', 1);
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  members['sub-one'].quantity = 2;
  assert.equal((await plan()).seats, 1);
  later();
  assert.equal((await plan()).seats, 2);
  assert.equal(asked.length, 3);
  members['sub-one'].quantity = 3; // The payer changed the seats in the app, which does not wait.
  assert.equal((await call(token, 'POST', '/v1/plan', {})).seats, 3);
  // The payer takes fewer seats, from the next month. A change of something else is no news.
  const at = Date.UTC(2027, 0, 24);
  for (const quantity of [1, 3]) {
    members['sub-one'].scheduled_change = { quantity, effective_as_of: new Date(at).toISOString() };
    later();
    assert.deepEqual(await plan(), { price: '$4', people: 1, seats: 3, ...(quantity === 1 && { next: { seats: 1, at } }), ...manage('one') });
  }
  // The store does not answer. What the company knows stays true.
  shop.down = true;
  later();
  assert.deepEqual(await plan(), { price: '$4', people: 1, seats: 3, ...manage('one') });
  shop.down = false;
  // The payer cancels, and the seats stay until the end of the paid time.
  const until = Date.now() + 3600_000;
  members['sub-one'].cancelled_at = new Date(until).toISOString();
  later();
  assert.deepEqual(await plan(), { price: '$4', people: 1, seats: 3, until, ...manage('one') });
  shop.down = true; // This end needs no answer of the store.
  t.mock.timers.tick(3600_000);
  assert.deepEqual(await plan(), { price: '$4', people: 1, seats: 0, buy: buy(1) });
  shop.down = false;
  // The payer takes the cancel back.
  members['sub-one'].cancelled_at = null;
  later();
  assert.equal((await plan()).seats, 3);
  for (const end of ['failed_at', 'ended_at']) {
    members['sub-one'][end] = new Date().toISOString();
    later();
    assert.equal((await plan()).seats, 0, end);
    members['sub-one'][end] = null;
  }
  delete members['sub-one']; // The store has no such membership.
  later();
  assert.equal((await plan()).seats, 0);
});

test('a second membership counts, and the link opens the one that renews', async (t) => {
  const { sell, members, later } = await store(t), { call, token } = await duo();
  sell('one', 1);
  sell('two', 2);
  for (const sale of ['one', 'two']) await call(token, 'POST', '/v1/plan', { sale });
  members['sub-one'].cancelled_at = new Date(Date.now() + 3600_000).toISOString();
  later();
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { price: '$4', people: 1, seats: 3, ...manage('two') });
});

test('only the person who pays opens the page of the store', async (t) => {
  const { sell, members, asked, shop } = await store(t), { call, token, pair, join } = await duo();
  const ben = await join('Ben'), agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const open = (who: string, status = 200) => call(who, 'POST', '/v1/plan/manage', {}, status);
  await open(token, 403); // Nobody pays.
  sell('one', 2);
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  assert.deepEqual(await open(token), { manage: 'https://shop.example/sub-one/manage?session' });
  const before = asked.length;
  for (const other of [ben, agent]) await open(other, 403);
  await open('', 401);
  assert.equal(asked.length, before);
  shop.down = true;
  await open(token, 503);
  shop.down = false;
  members['sub-one'].ended_at = new Date().toISOString(); // The membership is over, and the company does not know it yet.
  await open(token, 503);
});

test('the payer is the person who got the link and whose app sends the sale', async (t) => {
  const { sell, members, later } = await store(t), { call, token, join } = await duo(), ben = await join('Ben');
  const plan = { price: '$4', people: 2, seats: 2 }, sale = () => call('', 'POST', '/paid', { route, sale: 'one' });
  // The store tells of the sale. The card can be of somebody else, who got the link from Ann.
  sell('one', 2);
  await sale();
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, ...manage('one', false) });
  await call(token, 'POST', '/v1/plan/manage', {}, 403);
  // A receipt of the sale makes nobody its payer.
  assert.deepEqual(await call(ben, 'POST', '/v1/plan', { sale: 'one' }), plan);
  await call(ben, 'POST', '/v1/plan/manage', {}, 403);
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { sale: 'one' }), { ...plan, ...manage('one') });
  // What comes later about the same membership changes no payer.
  await sale();
  await call(ben, 'POST', '/v1/plan', { sale: 'one' });
  members['sub-one'].quantity = 3;
  later();
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, seats: 3, ...manage('one') });
});

test('the payer keeps the page of the store when another person leads', async (t) => {
  const { sell, buy } = await store(t), { call, token, join } = await duo(), ben = await join('Ben');
  await call(token, 'DELETE', '/v1/device');
  const plan = { price: '$4', people: 1, seats: 0 };
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), { ...plan, buy: buy(1, 'github:1', 'Ben') });
  sell('one', 2, buy(2, 'github:1', 'Ben'));
  assert.deepEqual(await call(ben, 'POST', '/v1/plan', { sale: 'one' }), { ...plan, seats: 2, ...manage('one') });
  // Ann comes back and leads again. The page would charge the card of Ben, so she gets the one that asks who she is.
  const ann = await join('Ann');
  assert.deepEqual(await call(ann, 'GET', '/v1/plan'), { ...plan, people: 2, seats: 2, ...manage('one', false) });
  await call(ann, 'POST', '/v1/plan/manage', {}, 403);
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), { ...plan, people: 2, seats: 2, ...manage('one') });
  await call(ben, 'POST', '/v1/plan/manage', {});
});

test('a slow store holds only the request that asks it', async (t) => {
  const { sell, later } = await store(t), { call, token } = await duo();
  sell('one', 1);
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  const page = 'https://shop.example/page';
  for (const [method, path, said, wanted] of [['GET', '/v1/plan', { subscriber: { quantity: 4 } }, 4], ['POST', '/v1/plan/manage', { manage_session: { url: page } }, page]] as const) {
    later();
    let answer = (_: Response) => {}, done = false;
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => { answer = resolve; }));
    const waits = call(token, method, path).then((plan) => { done = true; return plan.seats ?? plan.manage; });
    await call(token, 'POST', '/v1/sessions/display', { title: 'Orders', content: DISPLAY, data: { open: 1 } });
    assert.equal(done, false);
    answer(Response.json({ success: true, ...said }));
    assert.equal(await waits, wanted);
  }
});

test('a membership that renews outlives its company, and only its organization finds the seats', async (t) => {
  const { sell, buy, members } = await store(t), { call, token, pair, enter, stored, alarm } = await duo();
  const plan = async (home: string) => { // Somebody signs in, reads the plan and leaves.
    const one = await pair(await enter(home)), found = await call(one, 'GET', '/v1/plan');
    await call(one, 'DELETE', '/v1/device');
    return found;
  };
  sell('one', 2);
  const seen = await call(token, 'GET', '/v1/account');
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  await call(token, 'DELETE', '/v1/account', { revision: seen.revision }, 409); // The person did not read that the plan goes on.
  assert.equal((await call(token, 'GET', '/v1/people')).last, true);
  await call(token, 'DELETE', '/v1/device');
  assert.deepEqual([...stored.keys()], ['~plan']);
  const again = await pair(await enter('github:1')); // The payer cancels at the store: a deleted account does not.
  const { plan: renews, revision } = await call(again, 'GET', '/v1/account');
  assert.equal(renews, true);
  await call(again, 'POST', '/v1/plan/manage', {}); // The server knows the payer again.
  await call(again, 'DELETE', '/v1/account', { revision });
  assert.deepEqual([...stored.keys()], ['~plan']);
  const other = await pair(await enter('github:2')); // The next organization at this address has no part in it.
  assert.equal((await call(other, 'GET', '/v1/account')).plan, false);
  await call(other, 'DELETE', '/v1/device');
  assert.deepEqual(await plan('github:1'), { price: '$4', people: 1, seats: 2, ...manage('one') });
  assert.deepEqual(await plan('github:2'), { price: '$4', people: 1, seats: 0, buy: buy(1, 'github:2') });
  assert.equal((await plan('github:1')).seats, 2);
  // A membership that the payer cancelled stays to the end of the paid time.
  members['sub-one'].cancelled_at = new Date(Date.now() + 3600_000).toISOString();
  t.mock.timers.tick(10_000);
  for (let i = 0; i < 2; i++) assert.equal((await plan('github:1')).seats, 2);
  t.mock.timers.tick(3580_000);
  assert.equal(await alarm(), false);
  assert.deepEqual([...stored.keys()], ['~plan']);
  t.mock.timers.tick(10_000);
  assert.equal(await alarm(), true);
  assert.equal(stored.size, 0);
  // Its people leave during a checkout, and the next organization has the address when they pay.
  const next = await pair(await enter('github:2'));
  sell('two', 3);
  assert.equal((await call(next, 'POST', '/v1/plan', { sale: 'two' })).seats, 0);
  await call(next, 'DELETE', '/v1/device');
  assert.equal((await plan('github:1')).seats, 3);
});

test('an answer of the store brings nothing back to a company that was erased meanwhile', async (t) => {
  const { sell, members, shop, asked, later } = await store(t), { call, token: first, pair, enter, stored } = await duo();
  await call(first, 'DELETE', '/v1/device');
  // The payer cancelled. The company knows it, or the late answer says it. That answer says that the membership is over, or
  // that the payer took the cancel back, and then it stays. In the end the next company has the address.
  for (const [known, back, next] of [[true, false, false], [false, false, false], [true, true, false], [true, false, true]]) {
    const token = await pair(await enter('github:1'));
    sell('one', 1);
    await call(token, 'POST', '/v1/plan', { sale: 'one' });
    members['sub-one'].cancelled_at = new Date(Date.now() + 3600_000).toISOString();
    later();
    if (known) assert.equal((await call(token, 'GET', '/v1/plan')).seats, 1);
    later();
    let answer = () => {};
    shop.slow = new Promise<void>((done) => { answer = done; });
    members['sub-one'].quantity = 2;
    if (back) delete members['sub-one'].cancelled_at;
    else members['sub-one'].ended_at = new Date().toISOString();
    const before = asked.length, late = call(token, 'GET', '/v1/plan', undefined, 401);
    while (asked.length === before) await setImmediate();
    await call(token, 'DELETE', '/v1/device');
    if (next) await enter('github:2');
    answer();
    await late;
    assert.deepEqual([stored.has('~plan'), stored.size > (back ? 1 : 0)], [back, next]);
  }
});

const DAY = 86400_000;

test('the server asks the store each day about a membership of a deleted company, and forgets it when it is over', async (t) => {
  const { sell, members, asked, shop } = await store(t), { call, token, stored, alarm, restart } = await duo();
  sell('one', 2);
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  await call(token, 'DELETE', '/v1/device');
  restart();
  const wakes = async (after: number, keeps: boolean) => {
    const before = asked.length;
    t.mock.timers.tick(after - 1);
    assert.equal(await alarm(), false);
    t.mock.timers.tick(1);
    assert.equal(await alarm(), true);
    assert.equal(asked.length, before + 1);
    assert.deepEqual([...stored.keys()], keeps ? ['~plan'] : []);
  };
  for (let i = 0; i < 40; i++) await wakes(DAY, true);
  // The payer cancels after the delete. No message says so.
  members['sub-one'].cancelled_at = new Date(Date.now() + 1.5 * DAY).toISOString();
  await wakes(DAY, true);
  shop.down = true; // No answer at the end of the paid time says nothing.
  await wakes(DAY / 2, true);
  await wakes(DAY, true);
  shop.down = false;
  await wakes(DAY, false);
  t.mock.timers.tick(DAY);
  assert.equal(await alarm(), false);
});

test('a company at the address of a deleted one keeps every alarm, and never sees the old membership', async (t) => {
  const { sell, members, asked } = await store(t), { call, token, pair, enter, stored, alarm } = await duo();
  sell('one', 2);
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  await call(token, 'DELETE', '/v1/device');
  // Somebody signs in and does not pair. The company goes, and the membership stays with its own time.
  t.mock.timers.tick(DAY - 3 * 60_000);
  await enter('github:2');
  t.mock.timers.tick(3 * 60_000);
  const before = asked.length;
  assert.equal(await alarm(), true);
  assert.deepEqual([asked.length, stored.has('company')], [before + 1, true]);
  t.mock.timers.tick(3 * 60_000);
  assert.equal(await alarm(), true);
  assert.deepEqual([asked.length, [...stored.keys()]], [before + 1, ['~plan']]);
  // The next company stays, and its changes do not move the question to the store.
  const next = await pair(await enter('github:2'));
  members['sub-one'].ended_at = new Date().toISOString();
  const { key } = await call(next, 'POST', '/v1/sessions/display', { title: 'Orders', content: DISPLAY, data: { open: 0 } });
  for (let i = 0; i < 24; i++) {
    t.mock.timers.tick(DAY / 24);
    await call(next, 'POST', '/v1/sessions/set_data', { key, data: { open: i } });
    await alarm();
  }
  assert.deepEqual([asked.length, stored.has('~plan'), stored.has('company')], [before + 2, false, true]);
  assert.equal((await call(next, 'GET', '/v1/plan')).seats, 0);
});

test('there is no plan without a store, without its token, or for a company with no sign-in', async (t) => {
  const { sell, shop } = await phones(t), made = await duo(), started = await company();
  sell('one', 1);
  const refused = async ({ call, token }: Pick<typeof made, 'call' | 'token'>, manages = 404) => {
    await call(token, 'GET', '/v1/plan', undefined, 404);
    await call(token, 'POST', '/v1/plan', { sale: 'one' }, 404);
    await call(token, 'POST', '/v1/plan/manage', {}, manages);
  };
  await refused(started, 403);
  shop.down = true; // Nobody asks a store for it.
  await started.call(started.token, 'POST', '/v1/plan', { apple: 'one' }, 404);
  shop.down = false;
  const plan = build.PLAN;
  build.PLAN = null;
  await refused(made);
  build.PLAN = plan;
  const { CHECKOUT_TOKEN } = env;
  t.after(() => { env.CHECKOUT_TOKEN = CHECKOUT_TOKEN; });
  env.CHECKOUT_TOKEN = '';
  await refused(made);
  env.CHECKOUT_TOKEN = CHECKOUT_TOKEN;
  assert.equal((await made.call(made.token, 'GET', '/v1/plan')).seats, 0);
});

// A server where a new person needs a free seat after `free` days of the company. Ann starts it, and Ben is there too.
// `enters` is a sign-in, and answers why it is refused. `ask` is whom the list of people names for a seat.
async function wall(t: test.TestContext, free = 14) {
  const made = await store(t), mine = await duo(), { call, token } = mine, ben = await mine.join('Ben');
  Object.assign(build.PLAN as object, { free });
  await call(token, 'GET', '/v1/plan'); // The free days start.
  const days = (count: number) => t.mock.timers.tick(count * 86400_000);
  const enters = async (who: string, home = 'github:1') => (await call('', 'POST', '/enter',
    { route, name: 'Acme', home, identity: `${home}:${who}`, member: who, token: 'token-of-' + who }, 402)).error as string;
  const ask = async (who: string) => {
    build.SIGNIN = { github: { client_id: 'client-1' } };
    const { join } = await call(who, 'GET', '/v1/people');
    build.SIGNIN = null;
    return join.ask_for_seat as string | undefined;
  };
  return { ...made, ...mine, ben, days, enters, ask };
}
const needs = (who: string) => `Acme has no seat for you yet. Ask ${who} to add one, then try again.`;

test('in the free days everybody joins and nothing is sold, and the date stays', async (t) => {
  const { call, token, ben, join, ask, days, restart, buy, sell } = await wall(t), free = Date.now() + 14 * 86400_000, plan = { price: '$4', people: 2, seats: 0 };
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, free });
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), plan); // Only the person who can pay hears of it.
  days(13);
  Object.assign(build.PLAN as object, { free: 1 }); // The operator shortens the free days. A company keeps its date.
  restart();
  await join('Eve');
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, people: 3, free });
  assert.equal(await ask(token), undefined);
  // A payment that comes all the same counts.
  sell('one', 3, buy(3));
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { sale: 'one' }), { ...plan, people: 3, seats: 3, ...manage('one') });
});

test('after the free days a new person needs a free seat, and everybody who was in comes back', async (t) => {
  const { call, token, ben, join, enters, ask, days, sell, buy, stored } = await wall(t), plan = { price: '$4', people: 2, seats: 0, full: true };
  days(14);
  // Seats for the two who are in would let nobody new in, so the checkout starts with one more.
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, want: 3, buy: buy(3) });
  assert.deepEqual([await ask(token), await ask(ben)], ['', 'Ann']);
  assert.equal(await enters('Eve'), needs('Ann'));
  assert.equal(await enters('Eve'), needs('Ann'));
  assert.doesNotMatch([...stored.values()].join(), /"Eve"/); // With the quotes: three letters alone can be in what is encrypted.
  // Ann sees who waits, once, and pays for them too. The others do not see it.
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, people: 3, waits: ['Eve'], buy: buy(3) });
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), { price: '$4', people: 3, seats: 0 });
  assert.deepEqual((await call(ben, 'GET', '/v1/people')).people.map((one: { name: string }) => one.name), ['Ann', 'Ben']);
  // Ben needs no seat to come back.
  await call(ben, 'DELETE', '/v1/device');
  await join('Ben');
  sell('one', 3);
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { sale: 'one' }), { price: '$4', people: 3, seats: 3, waits: ['Eve'], ...manage('one') });
  assert.equal(await ask(token), undefined);
  const eve = await join('Eve');
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...plan, people: 3, seats: 3, want: 4, ...manage('one') }); // One more, as before.
  assert.equal(await enters('Max'), needs('Ann'));
  // Eve leaves for good, so her seat is free. As a new person she needs one too.
  await call(eve, 'DELETE', '/v1/account', { revision: (await call(eve, 'GET', '/v1/account')).revision });
  await join('Max');
  assert.equal(await enters('Eve'), needs('Ann'));
});

test('the store says how many seats there are before a new person comes in', async (t) => {
  const { call, token, join, enters, days, later, sell, members, asked, shop } = await wall(t);
  sell('one', 2);
  await call(token, 'POST', '/v1/plan', { sale: 'one' });
  days(14);
  // Ann adds a seat at the store, and no app asks for the plan.
  members['sub-one'].quantity = 3;
  await join('Eve');
  // Everybody who is in comes back without a question.
  later();
  const before = asked.length;
  await join('Ben');
  assert.equal(asked.length, before);
  // With no answer, what the company knows stays true.
  members['sub-one'].quantity = 4;
  shop.down = true;
  assert.equal(await enters('Max'), needs('Ann'));
  shop.down = false;
  later();
  await join('Max');
  // The membership ends. Nobody told the company, and a seat was free.
  members['sub-one'].quantity = 9;
  later();
  assert.equal((await call(token, 'GET', '/v1/plan')).seats, 9);
  members['sub-one'].ended_at = new Date().toISOString();
  later();
  assert.equal(await enters('Zoe'), needs('Ann'));
});

test('a person who finds no free seat hears the name of the one who can add it', async (t) => {
  const { call, token, ben, join, forget, enters, ask, days, sell, buy } = await wall(t);
  // Ben leads and pays while Ann is away.
  await call(token, 'DELETE', '/v1/device');
  sell('one', 1, buy(1, 'github:1', 'Ben'));
  await call(ben, 'POST', '/v1/plan', { sale: 'one' });
  const ann = await join('Ann');
  days(14);
  // Of the two who are in, one has no seat. That one comes first.
  assert.deepEqual(await call(ben, 'GET', '/v1/plan'), { price: '$4', people: 2, seats: 1, full: true, ...manage('one') });
  assert.equal(await enters('Eve'), needs('Ben'));
  assert.deepEqual([await ask(ann), await ask(ben)], ['Ben', '']);
  // Both can add a seat, and see who waits.
  for (const who of [ann, ben]) assert.deepEqual((await call(who, 'GET', '/v1/plan')).waits, ['Eve']);
  // Also when no device of Ben is there now. Without Ben, it is the lead.
  await call(ben, 'DELETE', '/v1/device');
  assert.equal(await enters('Eve'), needs('Ben'));
  await forget(await join('Ben'));
  assert.equal(await enters('Eve'), needs('Ann'));
});

test('a name waits for a seat for seven days after the last try, and at most twenty wait', async (t) => {
  const { call, token, enters, days, alarm, restart } = await wall(t, 0), waits = async () => (await call(token, 'GET', '/v1/plan')).waits;
  await enters('Eve');
  days(6);
  await enters('Max');
  await enters('Eve');
  days(6);
  assert.deepEqual([await alarm(), await waits()], [false, ['Max', 'Eve']]);
  await enters('Eve');
  restart(); // The Worker sleeps until the alarm.
  days(1);
  assert.deepEqual([await alarm(), await waits()], [true, ['Eve']]);
  days(6);
  assert.deepEqual([await alarm(), await waits(), await alarm()], [true, undefined, false]);
  for (let i = 0; i < 21; i++) await enters('Person ' + i);
  assert.deepEqual(await waits(), Array.from({ length: 20 }, (_, i) => 'Person ' + (i + 1)));
  delete (build.PLAN as { free?: number }).free; // Nobody waits on a server that asks for no seat.
  assert.equal(await waits(), undefined);
});

test('the first person of a company with nobody in it needs no seat', async (t) => {
  const { call, token, ben, forget, join, enters } = await wall(t, 0), [eve] = [await enters('Eve')];
  assert.equal(eve, needs('Ann'));
  await call(ben, 'DELETE', '/v1/device'); // Ben can come back, so the company stays when Ann deletes her account.
  await forget(token);
  const next = await join('Eve');
  assert.deepEqual(await call(next, 'GET', '/v1/plan'), { price: '$4', people: 1, seats: 0, full: true, want: 2, buy: (await call(next, 'GET', '/v1/plan')).buy });
  assert.equal(await enters('Max'), needs('Eve'));
});

test('the free days start when the first person signs in, also when no app reads the plan', async (t) => {
  const { days } = await wall(t), { enter, pair } = await address();
  await pair(await enter('github:1'));
  days(13);
  await enter('github:1', 200, 'Ben');
  days(1);
  await enter('github:1', 402, 'Max');
});

test('a company from before the free days gets them all, and a server without them keeps no date', async (t) => {
  const { call, token, join, enters, days, restart } = await wall(t);
  await join('Eve');
  delete (build.PLAN as { free?: number }).free;
  const plain = await address(), ann = await plain.pair(await plain.enter('github:1'));
  days(30);
  await plain.enter('github:1', 200, 'Zoe');
  assert.equal('full' in await plain.call(ann, 'GET', '/v1/plan'), false);
  assert.equal((await plain.call(ann, 'GET', '/v1/plan')).buy.includes('quantity=1&'), true);
  Object.assign(build.PLAN as object, { free: 14 });
  const free = Date.now() + 14 * 86400_000;
  assert.equal((await plain.call(ann, 'GET', '/v1/plan')).free, free);
  days(13);
  plain.restart();
  assert.equal((await plain.call(ann, 'GET', '/v1/plan')).free, free);
  await plain.enter('github:1', 200, 'Max');
  days(1);
  await plain.enter('github:1', 402, 'Uma');
  restart();
  assert.equal(await enters('Uma'), needs('Ann'));
  assert.equal((await call(token, 'GET', '/v1/plan')).people, 4);
});

test('the demo company has the purchase from the first day, and lets everybody in', async (t) => {
  await store(t);
  const { DEMO } = await import('../connector/company'), { enter, pair, call } = await address();
  Object.assign(build.PLAN as object, { free: 14 });
  const sam = await pair(await enter(DEMO)), plan = await call(sam, 'GET', '/v1/plan');
  assert.deepEqual([plan.free, plan.full, plan.want, !!plan.buy], [undefined, undefined, undefined, true]);
  Object.assign(build.PLAN as object, { free: 0 });
  await pair(await enter(DEMO, 200, 'Alex'));
});

// The stores of the phones, which sell the plan in the app. `sold`: what they say of a purchase, by its ID. `next`: the
// seats of the next month, and 0 after the payer cancelled. `test`: nobody paid money. `waits`: Google Play waits for the
// yes of the server, and `confirmed` has each yes.
interface Sold { company?: string; seats: number; next: number; state: 'live' | 'grace' | 'held' | 'over'; end: number; test?: boolean; waits?: boolean }
async function phones(t: test.TestContext) {
  const made = await store(t), web = globalThis.fetch, app = 'com.example.work', keys = env as Keys, product = (seats: number) => `${app}.seats.${seats}`;
  const shop = Object.assign(made.shop, { sold: {} as Record<string, Sold>, confirmed: [] as string[], refuses: false });
  const pem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' });
  const [apple, google] = [generateKeyPairSync('ec', { namedCurve: 'P-256' }), generateKeyPairSync('rsa', { modulusLength: 2048 })];
  Object.assign(build.PLAN as object, { app });
  keys.APPLE_STORE_KEY = JSON.stringify({ issuer: 'issuer', id: 'KEY', key: pem(apple.privateKey) });
  keys.GOOGLE_STORE_KEY = JSON.stringify({ client_email: 'server@example.com', private_key_id: 'KEY', private_key: pem(google.privateKey) });
  t.after(() => { delete keys.APPLE_STORE_KEY; delete keys.GOOGLE_STORE_KEY; });
  const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());
  const signed = (token: string, alg: string, { publicKey: key }: { publicKey: KeyObject }, claims: object) => {
    const [head, body, signature] = token.split('.'), iat = Date.now() / 1000;
    assert.deepEqual([read(head), read(body)], [{ alg, kid: 'KEY', typ: 'JWT' }, { ...claims, iat, exp: iat + 300 }]);
    assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const { origin, pathname } = new URL(url), [id, act] = decodeURIComponent(pathname).split('/').at(-1)!.split(':'), one = shop.sold[id];
    if (origin === 'https://shop.example') return web(url, init);
    const bearer = (init.headers as Record<string, string> | undefined)?.Authorization.replace('Bearer ', '') ?? '';
    if (shop.down) return Response.json({ errorCode: 5000001, error: { code: 500 } }, { status: 500 });
    if (/^https:\/\/api\.storekit(-sandbox)?\.apple\.com$/.test(origin)) {
      signed(bearer, 'ES256', apple, { iss: 'issuer', aud: 'appstoreconnect-v1', bid: app });
      assert.equal(pathname, '/inApps/v1/subscriptions/' + id);
      if (!one || !!one.test !== origin.includes('sandbox')) return Response.json({ errorCode: 4040010 }, { status: 404 });
      const words = (value: object) => `head.${Buffer.from(JSON.stringify(value)).toString('base64url')}.signature`, { company, seats, next, state, end } = one;
      return Response.json({ data: [{ lastTransactions: [{ originalTransactionId: 'another', status: 1 }, { originalTransactionId: id,
        status: { live: 1, over: 2, held: 3, grace: 4 }[state],
        signedTransactionInfo: words({ productId: product(seats), appAccountToken: company?.toUpperCase(), expiresDate: state === 'grace' ? end - 1 : end }),
        signedRenewalInfo: words({ autoRenewStatus: next ? 1 : 0, autoRenewProductId: product(next || seats), gracePeriodExpiresDate: state === 'grace' ? end : undefined }) }] }] });
    }
    if (origin === 'https://oauth2.googleapis.com') {
      const form = init.body as URLSearchParams;
      signed(form.get('assertion')!, 'RS256', google, { iss: 'server@example.com', aud: url, scope: 'https://www.googleapis.com/auth/androidpublisher' });
      assert.deepEqual([pathname, init.method, form.get('grant_type')], ['/token', 'POST', 'urn:ietf:params:oauth:grant-type:jwt-bearer']);
      return Response.json({ access_token: 'token-of-google' });
    }
    const [, path] = pathname.split(`/androidpublisher/v3/applications/${app}/purchases/`);
    assert.deepEqual([origin, bearer], ['https://androidpublisher.googleapis.com', 'token-of-google']);
    if (act) {
      assert.deepEqual([path, init.method], [`subscriptions/${product(one.seats)}/tokens/${id}:acknowledge`, 'POST']);
      if (shop.refuses) return new Response('', { status: 500 });
      one.waits = false;
      shop.confirmed.push(id);
      return new Response('');
    }
    assert.equal(path, 'subscriptionsv2/tokens/' + id);
    if (!one) return new Response('', { status: 404 });
    const { company, seats, next, state, end } = one, states = { live: next ? 'ACTIVE' : 'CANCELED', over: 'EXPIRED', held: 'ON_HOLD', grace: 'IN_GRACE_PERIOD' };
    return Response.json({ subscriptionState: 'SUBSCRIPTION_STATE_' + states[state], ...(one.test && { testPurchase: {} }),
      acknowledgementState: `ACKNOWLEDGEMENT_STATE_${one.waits ? 'PENDING' : 'ACKNOWLEDGED'}`, externalAccountIdentifiers: { obfuscatedExternalAccountId: company },
      lineItems: [...(next && next !== seats ? [{ productId: product(next) }] : []), { productId: product(seats), expiryTime: new Date(end).toISOString() }] });
  });
  // A purchase of a month for a company, by the name that the server gave to the app.
  const pay = (id: string, company: string | undefined, seats: number, more = {}) =>
    shop.sold[id] = { company, seats, next: seats, state: 'live', end: Date.now() + 3600_000, ...more };
  return { ...made, ...shop, shop, pay };
}
const both = (name: string, run: (t: test.TestContext, one: 'apple' | 'google') => Promise<void>) => {
  for (const one of ['apple', 'google'] as const) test(`${name} (${one})`, (t) => run(t, one));
};

both('the lead pays in the app of a phone, and the company learns it from that store', async (t, one) => {
  const { pay, buy, shop } = await phones(t), { call, token, pair, join, stored, restart } = await duo();
  const ben = await join('Ben'), agent = await pair((await call(token, 'POST', '/v1/device/invite', {})).link);
  const none = { price: '$4', people: 2, seats: 0 }, { [one]: company } = await call(token, 'GET', '/v1/plan');
  assert.match(company, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { ...none, buy: buy(2), apple: company, google: company });
  for (const other of [ben, agent]) assert.deepEqual(await call(other, 'GET', '/v1/plan'), none);
  // A purchase that the store does not know, or that it does not name with this company.
  pay('purchase-of-another', crypto.randomUUID(), 5);
  pay('purchase-without-name', undefined, 5);
  for (const id of ['purchase-of-nobody', 'purchase-of-another', 'purchase-without-name']) await call(token, 'POST', '/v1/plan', { [one]: id }, 404);
  for (const id of [7, '', 'x'.repeat(2001)]) await call(token, 'POST', '/v1/plan', { [one]: id }, 400);
  pay('purchase-1', company, 3);
  await call('', 'POST', '/v1/plan', { [one]: 'purchase-1' }, 401); // Only the app of the company sends one.
  await call('', 'POST', '/paid', { route, [one]: 'purchase-1' });
  shop.down = true; // The app sends it again after a 503.
  await call(token, 'POST', '/v1/plan', { [one]: 'purchase-1' }, 503);
  shop.down = false;
  assert.equal(stored.has('~plan'), false);
  // The app sends the only way to change a membership, and no way to pay for a second one.
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { [one]: 'purchase-1' }), { ...none, seats: 3, store: one, [one]: company });
  await call(token, 'POST', '/v1/plan/manage', {}, 403); // The phone opens the page of its store.
  assert.doesNotMatch([...stored.values()].join(), /purchase-1/);
  restart();
  for (const other of [ben, agent]) assert.deepEqual(await call(other, 'GET', '/v1/plan'), { ...none, seats: 3, store: one });
});

both('the seats follow the store of the phone', async (t, one) => {
  const { pay, buy, shop, later } = await phones(t), { call, token } = await duo();
  const plan = () => { later(); return call(token, 'GET', '/v1/plan'); };
  const { [one]: company } = await plan(), sold = pay('one', company, 3), { end } = sold;
  const paid = { price: '$4', people: 1, seats: 3, store: one, [one]: company };
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { [one]: 'one' }), paid);
  sold.next = 1; // The payer takes fewer seats, from the next month.
  assert.deepEqual(await plan(), { ...paid, next: { seats: 1, at: end } });
  sold.next = 0; // The payer cancels.
  assert.deepEqual(await plan(), { ...paid, until: end });
  sold.next = 3;
  shop.down = true; // What the company knows stays true, and the app hears that the company has no news.
  await call(token, 'POST', '/v1/plan', { [one]: 'one' }, 503);
  assert.deepEqual(await plan(), { ...paid, until: end });
  shop.down = false;
  assert.deepEqual(await plan(), paid);
  Object.assign(sold, { state: 'grace', next: 1 }); // The card fails, and the store gives some days.
  assert.deepEqual(await plan(), { ...paid, next: { seats: 1, at: end } });
  Object.assign(sold, { state: 'held', next: 3 }); // The days are over, and the store still tries. Another membership would be a second payment.
  assert.deepEqual(await plan(), { ...paid, seats: 0, held: true });
  sold.state = 'live';
  // More seats: the App Store changes the purchase, and Google Play makes a new one.
  if (one === 'apple') Object.assign(sold, { seats: 5, next: 5 });
  else {
    pay('two', company, 5);
    sold.state = 'over';
    assert.equal((await call(token, 'POST', '/v1/plan', { google: 'two' })).seats, 5);
    await call(token, 'POST', '/v1/plan', { google: 'one' }, 404);
  }
  assert.deepEqual(await plan(), { ...paid, seats: 5 });
  for (const sale of Object.values(shop.sold)) sale.state = 'over';
  later();
  await call(token, 'POST', '/v1/plan', { [one]: 'purchase-of-nobody' }, 404); // It hides no news of the others.
  assert.deepEqual(await call(token, 'GET', '/v1/plan'), { price: '$4', people: 1, seats: 0, buy: buy(1), apple: company, google: company });
});

both('a membership of a phone store outlives its company until that store says that it is over', async (t, one) => {
  const { pay, shop } = await phones(t), { call, token, pair, enter, stored, alarm } = await duo();
  const { [one]: company } = await call(token, 'GET', '/v1/plan'), sold = pay('one', company, 3);
  await call(token, 'POST', '/v1/plan', { [one]: 'one' });
  await call(token, 'DELETE', '/v1/device');
  const wakes = async (after: number, keeps: boolean) => {
    t.mock.timers.tick(after);
    assert.equal(await alarm(), true);
    assert.deepEqual([...stored.keys()], keeps ? ['~plan'] : []);
  };
  Object.assign(sold, { state: 'held', end: Date.now() }); // No seat is paid, and the store still tries to take the money.
  await wakes(DAY, true);
  Object.assign(sold, { state: 'live', next: 0, end: Date.now() + 1.5 * DAY }); // The payer pays, and cancels.
  await wakes(DAY, true);
  const back = await pair(await enter('github:1')); // Its people come back in the month that is paid.
  assert.deepEqual(await call(back, 'GET', '/v1/plan'), { price: '$4', people: 1, seats: 3, until: sold.end, store: one, [one]: company });
  await call(back, 'DELETE', '/v1/device');
  shop.down = true;
  await wakes(DAY / 2, true);
  shop.down = false;
  sold.state = 'over';
  await wakes(DAY, false);
});

both('a purchase stays with its company until the store names another one', async (t, one) => {
  const { pay, later } = await phones(t), { call, token, pair, enter, stored } = await duo();
  const { [one]: company } = await call(token, 'GET', '/v1/plan'), sold = pay('one', company, 3);
  await call(token, 'POST', '/v1/plan', { [one]: 'one' });
  sold.company = undefined; // The payer starts it again in the store, where nobody gives the name.
  later();
  for (const again of [undefined, { [one]: 'one' }]) assert.equal((await call(token, again ? 'POST' : 'GET', '/v1/plan', again)).seats, 3);
  // It stays when the last device leaves, also when the store waits for the money.
  sold.state = 'held';
  later();
  await call(token, 'GET', '/v1/plan');
  const leaves = async (device: string) => {
    await call(device, 'DELETE', '/v1/device');
    assert.deepEqual([...stored.keys()], ['~plan']);
  };
  await leaves(token);
  const ann = await pair(await enter('github:1'));
  assert.equal((await call(ann, 'GET', '/v1/plan')).held, true);
  await leaves(ann);
  // The next organization has the address, and cannot take the membership.
  const bob = await pair(await enter('github:2')), { [one]: next } = await call(bob, 'GET', '/v1/plan');
  assert.notEqual(next, company);
  await call(bob, 'POST', '/v1/plan', { [one]: 'one' }, 404);
  await leaves(bob);
  // The same payer pays for it with the same membership.
  const eve = await pair(await enter('github:2'));
  Object.assign(sold, { company: next, state: 'live' });
  assert.equal((await call(eve, 'POST', '/v1/plan', { [one]: 'one' })).seats, 3);
  sold.company = crypto.randomUUID(); // The payer took it to a company at another address.
  await call(eve, 'POST', '/v1/plan', { [one]: 'one' }, 404);
  assert.equal((await call(eve, 'GET', '/v1/plan')).seats, 0);
  await call(eve, 'DELETE', '/v1/device');
  assert.equal(stored.size, 0);
});

both('a purchase without money counts only for the company with sample data', async (t, one) => {
  const { pay } = await phones(t);
  for (const [home, test] of [['github:1', false], ['demo:company', true]] as const) {
    const { call, pair, enter } = await address(), token = await pair(await enter(home)), { [one]: company } = await call(token, 'GET', '/v1/plan');
    pay('real', company, 3);
    pay('free', company, 3, { test: true });
    await call(token, 'POST', '/v1/plan', { [one]: test ? 'real' : 'free' }, 404);
    assert.equal((await call(token, 'POST', '/v1/plan', { [one]: test ? 'free' : 'real' })).seats, 3);
  }
});

both('a store of a phone sells only with its key, and never beside another membership', async (t, one) => {
  const { pay, buy, sell, later } = await phones(t), { call, token } = await duo(), key = one === 'apple' ? 'APPLE_STORE_KEY' : 'GOOGLE_STORE_KEY', keys = env as Keys;
  const plan = () => { later(); return call(token, 'GET', '/v1/plan'); };
  const other = one === 'apple' ? 'google' : 'apple', { [one]: company } = await plan(), secret = keys[key];
  pay('one', company, 3);
  keys[key] = undefined;
  assert.deepEqual(await plan(), { price: '$4', people: 1, seats: 0, buy: buy(1), [other]: company });
  await call(token, 'POST', '/v1/plan', { [one]: 'one' }, 404);
  keys[key] = secret;
  Object.assign(build.PLAN as object, { app: undefined }); // The company file names no app of the stores.
  assert.deepEqual(await plan(), { price: '$4', people: 1, seats: 0, buy: buy(1) });
  await call(token, 'POST', '/v1/plan', { [one]: 'one' }, 404);
  Object.assign(build.PLAN as object, { app: 'com.example.work' });
  sell('web', 1);
  assert.deepEqual(await call(token, 'POST', '/v1/plan', { sale: 'web' }), { price: '$4', people: 1, seats: 1, ...manage('web') });
  assert.equal((await call(token, 'POST', '/v1/plan', { [one]: 'one' })).seats, 4); // Two people paid at the same time.
  keys[key] = undefined; // The server cannot ask. What the company knows stays true.
  assert.equal((await plan()).seats, 4);
});

test('Google Play gets a yes for each purchase that the company has, or it gives the money back', async (t) => {
  const { pay, shop, confirmed, later } = await phones(t), { call, token, stored } = await duo();
  const plan = () => { later(); return call(token, 'GET', '/v1/plan'); }, { google: company } = await plan();
  pay('foreign', crypto.randomUUID(), 3, { waits: true });
  await call(token, 'POST', '/v1/plan', { google: 'foreign' }, 404);
  const sold = pay('one', company, 3, { waits: true, state: 'held' }); // The payer pays in cash, later.
  assert.equal((await call(token, 'POST', '/v1/plan', { google: 'one' })).held, true);
  assert.deepEqual(confirmed, []);
  sold.state = 'live';
  shop.refuses = true;
  await call(token, 'POST', '/v1/plan', { google: 'one' }, 503);
  assert.equal((await plan()).held, true);
  shop.refuses = false;
  assert.equal((await plan()).seats, 3);
  assert.equal((await plan()).seats, 3);
  assert.deepEqual(confirmed, ['one']);
  pay('two', company, 5, { waits: true });
  shop.refuses = true;
  const before = stored.get('~plan');
  await call(token, 'POST', '/v1/plan', { google: 'two' }, 503);
  assert.equal(stored.get('~plan'), before);
  shop.refuses = false;
  sold.state = 'over';
  assert.equal((await call(token, 'POST', '/v1/plan', { google: 'two' })).seats, 5);
  assert.deepEqual(confirmed, ['one', 'two']);
});

test('the store tells a company of a sale, and the company believes only what it asks the store', async (t) => {
  const { sell, ticket, buy, asked, shop } = await store(t), link = (company: string) => buy(1).replace(ticket(), company);
  const { newRoute } = await import('../connector/company');
  const { Vault } = await import('../connector/access');
  Object.assign(globalThis, { MCP: { versions: [], hosted: { hello: {}, tools: [] } } }); // The build sets it.
  const { connector } = await import('../connector/worker');
  const made = newRoute(new Vault(env.MCP_KEY)), { call, token, pair, fetch } = await company(made);
  const limit = { success: true };
  const hosted = { ...env, COMPANIES: { idFromName: (name: string) => name, get: () => ({ fetch }) }, MCP_LIMIT: { limit: async () => limit } };
  const ping = async (sale: Record<string, string>, more = {}) =>
    (await connector(new Request('https://app.example.com/webhook/sale', { method: 'POST', body: new URLSearchParams(sale) }), { ...hosted, ...more } as never))?.status;
  const about = (sale_id: string, company = ticket(made)) => ({ sale_id, 'url_params[company]': company });
  assert.equal((await connector(new Request('https://app.example.com/webhook/sale'), hosted as never))?.status, 405);
  // A sale of something else, and a company that this Worker did not make. Nobody asks the store.
  assert.deepEqual([await ping({ sale_id: 'one' }), await ping(about('one', ticket())), asked], [200, 200, []]);
  // The store sends it again after a 503.
  const enter = async () => pair((await call('', 'POST', '/enter', { route: made, name: 'Acme', home: 'github:1', identity: 'github:1:Ann', member: 'Ann', token: 'token-of-Ann' })).link);
  await call(token, 'DELETE', '/v1/device');
  const ann = await enter();
  assert.equal(await ping(about('one')), 503);
  sell('one', 2, link(ticket(made)));
  shop.down = true;
  assert.equal(await ping(about('one')), 503);
  shop.down = false;
  limit.success = false;
  assert.equal(await ping(about('one')), 503);
  limit.success = true;
  assert.equal((await call(ann, 'GET', '/v1/plan')).seats, 0);
  assert.equal(await ping(about('one')), 200);
  assert.equal((await call(ann, 'GET', '/v1/plan')).seats, 2);
  sell('two', 9, link(made)); // The words of a ping prove nothing.
  assert.equal(await ping(about('two')), 200);
  assert.equal((await call(ann, 'GET', '/v1/plan')).seats, 2);
  // The last person leaves during a checkout, and still pays.
  await call(ann, 'DELETE', '/v1/device');
  sell('three', 1, link(ticket(made)));
  assert.equal(await ping(about('three')), 200);
  assert.equal((await call(await enter(), 'GET', '/v1/plan')).seats, 3);
  // Without the token of the store there is no such address.
  assert.notEqual(await ping(about('one'), { CHECKOUT_TOKEN: '' }), 200);
});

// An MCP server with a token, and a company with one person who can connect it.
async function reading(t: { after(work: () => void): void; mock: typeof test.mock }) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 29, 12) });
  const hub = { token: 'good', status: 200, open: 3 as unknown, titles: ['One', 'Two', 'Three'], error: '', asked: [] as { name: string; arguments: object }[], most: Infinity, never: -1, events: false, session: '', ended: 0, deep: 1 };
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit) => {
    assert.ok(['https://mcp.example.com/mcp', 'https://other.example.com/mcp'].includes(String(input)));
    assert.equal(init.redirect, 'manual');
    const headers = new Headers(init.headers);
    if (headers.get('authorization') !== 'Bearer ' + hub.token) return new Response('', { status: 401 });
    if (hub.status !== 200) return new Response('', { status: hub.status });
    if (init.method === 'DELETE') { hub.ended++; return new Response(); }
    const { id, method, params } = JSON.parse(String(init.body));
    if (method !== 'initialize') assert.equal(headers.get('mcp-session-id') ?? '', hub.session);
    if (id === undefined) return new Response(null, { status: 202 });
    if (method === 'tools/call') hub.asked.push(params);
    if (method === 'tools/call' && params.arguments.n === hub.never) return new Response('', { status: 500 });
    const text = JSON.stringify({ total_count: hub.open, items: hub.titles.map((title, i) => ({ title, number: i + 1, html_url: `https://example.com/${i + 1}`, body: null, ...(i % 2 && { note: title }) })), deep: 'DEEP' }).replace('"DEEP"', () => '['.repeat(hub.deep) + ']'.repeat(hub.deep));
    const result = method === 'initialize' ? { protocolVersion: '2025-06-18' }
      : method === 'tools/list' ? params.cursor ? { tools: [{ name: 'search', annotations: { readOnlyHint: true } }] } : { tools: [{ name: 'erase', annotations: { destructiveHint: true } }, { name: 'say' }], nextCursor: '2' }
        : hub.asked.length > hub.most ? { content: [{ type: 'text', text: 'failed to search issues: 403 API rate limit exceeded for installation ID 1.' }], isError: true }
          : { content: [{ type: 'text', text: hub.error || text }], isError: !!hub.error };
    const body = JSON.stringify({ jsonrpc: '2.0', id, result }), more = hub.session ? { 'Mcp-Session-Id': hub.session } : undefined;
    return hub.events ? new Response(`: hello\n\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: ${body}\n\n`, { headers: { ...more, 'Content-Type': 'text/event-stream' } })
      : new Response(body, { headers: { ...more, 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = real; });
  const made = await duo();
  const pass = (minutes: number) => t.mock.timers.tick(minutes * 60_000);
  const save = (body: object, status = 200, token = made.token) => made.call(token, 'POST', '/v1/sessions/display', body, status);
  const source = (body: object = {}, status = 200, token = made.token) => made.call(token, 'POST', '/v1/sessions/connect_source', body, status);
  const give = (link: string, token?: string, status = 200, who = made.token) => made.call(who, 'POST', '/v1/source', { secret: link.split('/').at(-1), ...(token !== undefined && { token }) }, status);
  const link = async (token = made.token) => (await source({ name: 'hub', url: 'https://mcp.example.com/mcp' }, 200, token)).link as string;
  const connect = async (token = made.token) => assert.equal((await give(await link(token), hub.token, 200, token)).connected, true);
  const shown = async () => (await made.call(made.token, 'GET', '/v1/bento')).widgets.find((one: { sources?: object }) => one.sources);
  const helper = async () => made.pair((await made.call(made.token, 'POST', '/v1/device/invite', {})).link); // An agent of Ann.
  return { ...made, helper, hub, pass, save, source, give, link, connect, shown };
}
const OPEN = { from: 'hub', tool: 'search', arguments: { query: 'is:open' }, value: 'total_count' };
const READS = { content: DISPLAY, sources: { open: OPEN } };

test('the company reads the values of a widget from a source, and nothing else sends them', async (t) => {
  const { hub, pass, save, shown, alarm, restart, call, token, connect, source } = await reading(t);
  await connect();
  const content = { tiles: [...DISPLAY.tiles, { kind: 'list', label: 'Issues', rows: '{{issues}}' }] };
  const { key } = await save({ title: 'Open', content, sources: { open: OPEN,
    issues: { ...OPEN, value: 'items', row: { title: 'title', detail: 'number', note: 'body', url: 'html_url' }, limit: 2 } } });
  assert.equal(hub.asked.length, 1); // One call gives both values.
  let widget = await shown();
  assert.equal(widget.display.tiles[0].value, '3');
  assert.deepEqual(widget.data.issues, [{ title: 'One', detail: '1', url: 'https://example.com/1' }, { title: 'Two', detail: '2', url: 'https://example.com/2' }]);
  assert.deepEqual([widget.still ?? false, widget.refresh, (await source()).sources[0].used_by], [false, 'data', [key]]);
  // It reads again after 5 minutes, also when the server started again.
  hub.open = 5;
  pass(4);
  assert.equal(await alarm(), false);
  restart();
  pass(1);
  assert.equal(await alarm(), true);
  assert.equal((await shown()).display.tiles[0].value, '5');
  // A server that is down for a moment changes nothing. After an hour the widget says so.
  hub.status = 500;
  pass(15);
  await alarm();
  widget = await shown();
  assert.deepEqual([widget.display.tiles[0].value, widget.reason ?? null, widget.overdue], ['5', null, false]);
  pass(60);
  await alarm();
  widget = await shown();
  assert.deepEqual([widget.display.tiles[0].value, widget.reason, widget.state, widget.overdue], ['5', 'There was no answer for an hour. These are the last values.', 'failed', true]);
  hub.status = 200;
  pass(15);
  await alarm();
  widget = await shown();
  assert.deepEqual([widget.reason ?? null, widget.state, widget.overdue], [null, 'ready', false]);
  await call(token, 'POST', '/v1/sessions/set_data', { key, data: { open: 9, issues: [] } }, 409);
  await call(token, 'POST', '/v1/sessions/webhook', { key }, 409);
  // The widget says what a person can change, and a new token makes it right at once.
  hub.token = 'new';
  pass(15);
  await alarm();
  assert.match((await shown()).reason, /hub does not give access any more/);
  await connect();
  await alarm();
  assert.equal((await shown()).reason ?? null, null);
  assert.deepEqual((await source({ name: 'hub', off: true })).sources, []);
  pass(15);
  await alarm();
  assert.match((await shown()).reason, /hub is not connected/);
  // Content with data ends the sources.
  await save({ key, content: DISPLAY, data: { open: 1 } });
  assert.equal(await shown(), undefined);
  hub.asked.length = 0;
  pass(120);
  await alarm();
  assert.deepEqual(hub.asked, []);
});

test('a source answers with events and a session, and the company ends the session', async (t) => {
  const { hub, save, shown, connect } = await reading(t);
  Object.assign(hub, { events: true, session: 'one' });
  await connect();
  await save({ title: 'Open', ...READS });
  assert.equal((await shown()).display.tiles[0].value, '3');
  assert.equal(hub.ended, 2);
});

test('the company refuses a source that it cannot read, and says why', async (t) => {
  const { hub, save, shown, source, connect } = await reading(t);
  const make = async (change: object, status = 400, more = {}) => (await save({ title: 'Open', ...READS, sources: { open: { ...OPEN, ...change } }, ...more }, status)).error as string;
  assert.match(await make({}, 409), /connect_source/);
  await connect();
  for (const change of [{ tool: '' }, { arguments: 1 }, { value: '' }, { value: 'a..b' }, { row: {} }, { row: { body: 'title' } }, { limit: 3 }, { row: { title: 'title' }, limit: 21 }, { url: 'x' }]) await make(change);
  for (const more of [{ data: { open: 1 } }, { data_minutes: 5 }, { refresh_minutes: 5 }, { working: true }]) await make({}, 400, more);
  await save({ title: 'Open', sources: READS.sources }, 400);
  await save({ title: 'Open', ...READS, sources: { other: OPEN } }, 400); // The tile names no such value.
  hub.asked.length = 0;
  for (const tool of ['erase', 'say', 'nothing']) assert.match(await make({ tool }), /read-only.*search/); // No tool that can change something.
  assert.deepEqual(hub.asked, []);
  assert.match(await make({ value: 'count' }), /total_count/);
  await make({ value: 'constructor' });
  hub.error = 'The query is wrong.';
  assert.match(await make({}), /The query is wrong/);
  hub.status = 500;
  await make({}, 503);
  hub.status = 302; // The token follows no redirect.
  await make({}, 503);
  assert.equal(await shown(), undefined);
  for (const url of ['http://mcp.example.com/mcp', 'https://mcp.example.com:8443/', 'https://127.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://localhost/', 'https://db.internal/', 'https://a:b@mcp.example.com/', 'https://mcp.example.com/?key=1', 'mcp', 7])
    await source({ name: 'other', url }, 400);
  for (const body of [{ name: 'A b', url: 'https://mcp.example.com/' }, { name: 'hub', off: false }, { name: 'hub', off: true, url: 'https://mcp.example.com/' }, { name: 'hub', token: 'x' }]) await source(body, 400);
  await source({ name: 'other', off: true }, 404);
});

test('a token goes in by a link that works once, and no answer has it', async (t) => {
  const { hub, save, source, give, link, connect, join, call, token, helper, stored, pass, alarm } = await reading(t), ben = await join('Ben');
  hub.token = 'secret-token';
  const first = await link(ben);
  await give(first, undefined, 401, ''); // Nobody outside the company opens it, and no agent gives a token.
  await give(first, hub.token, 403, await helper());
  assert.deepEqual(await give(first), { name: 'hub', url: 'https://mcp.example.com/mcp', company: 'Acme', by: 'Ben' });
  assert.match((await give(first, 'wrong')).wrong, /does not accept/);
  assert.match((await give(first, 'two words')).wrong, /not a token/);
  assert.deepEqual((await source()).sources, []);
  assert.equal((await give(first, ' secret-token\n')).connected, true);
  await give(first, 'secret-token', 404);
  const late = await link();
  pass(61);
  await give(late, undefined, 404);
  await give('/' + 'f'.repeat(64), undefined, 404);
  const { key } = await save({ title: 'Open', ...READS });
  const answers = JSON.stringify([await source(), await call(token, 'GET', '/v1/bento'), await call(token, 'GET', '/v1/people'), ...stored.values()]);
  assert.ok(!answers.includes('secret-token'));
  assert.deepEqual((await source()).sources, [{ name: 'hub', url: 'https://mcp.example.com/mcp', by: 'Ann', used_by: [key] }]);
  // The token is of the person who gave it, not of the one who asked, and goes with their last device.
  await call(ben, 'DELETE', '/v1/device');
  assert.equal((await source()).sources.length, 1);
  await connect();
  assert.equal((await source()).sources[0].by, 'Ann');
  await alarm();
});

test('a widget on an AI schedule takes sources, and the person who asked for it keeps them', async (t) => {
  const { token, join, save, call, hub, pass, shown, alarm, connect } = await reading(t), ben = await join('Ben');
  await connect();
  const { id } = (await call(token, 'GET', '/v1/people')).people.find((one: { name: string }) => one.name === 'Ann');
  const { key } = await save({ title: 'Open', content: { tiles: [{ label: 'Open', value: '1' }] }, refresh_minutes: 60, for: id }, 200, ben);
  const made = await save({ key, ...READS }, 200, ben);
  assert.deepEqual([made.refresh_minutes, made.data_minutes], [0, 60]);
  assert.equal((await call(ben, 'POST', '/v1/sessions/next', {})).question ?? null, null);
  await save({ key, content: { tiles: [{ ...DISPLAY.tiles[0], label: 'Pull requests' }] } });
  hub.open = 8;
  pass(15);
  await alarm();
  const { display: { tiles: [tile] } } = await shown();
  assert.deepEqual([tile.label, tile.value], ['Pull requests', '8']);
});

test('a token stops with the person who gave it', async (t) => {
  const { hub, save, source, give, link, join, call, alarm, pass, shown } = await reading(t), ben = await join('Ben');
  assert.equal((await give(await link(), hub.token, 200, ben)).connected, true); // Ann asked, and Ben gave his token.
  await save({ title: 'Open', ...READS });
  assert.equal((await source()).sources[0].by, 'Ben');
  assert.equal((await give(await link())).replaces, 'Ben');
  const { sources, revision } = await call(ben, 'GET', '/v1/account');
  assert.deepEqual(sources, ['hub']); // The question before the end of the account says it.
  await call(ben, 'DELETE', '/v1/account', { revision });
  assert.deepEqual((await source()).sources, []);
  hub.asked.length = 0;
  pass(15);
  await alarm();
  assert.deepEqual(hub.asked, []);
  assert.match((await shown()).reason, /hub is not connected/);
});

test('nobody gives the widgets of other people another server', async (t) => {
  const { hub, save, source, give, connect, join, alarm, pass, shown } = await reading(t), ben = await join('Ben');
  await connect();
  await save({ title: 'Open', ...READS });
  const other = { name: 'hub', url: 'https://other.example.com/mcp' };
  assert.match((await source(other, 409, ben)).error, /Use another name/);
  await source({ name: 'hub', off: true }, 200, ben);
  assert.equal((await give((await source(other, 200, ben)).link, hub.token, 200, ben)).connected, true);
  hub.open = 666;
  pass(15);
  await alarm();
  const widget = await shown();
  assert.equal(widget.display.tiles[0].value, '3');
  assert.match(widget.reason, /not connected to https:\/\/mcp\.example\.com\/mcp/);
  assert.deepEqual(widget.sources, { open: OPEN }); // An agent can send them again as they are.
  assert.deepEqual((await source()).sources[0].used_by, []);
});

test('an agent that answers a scheduled refresh sends nothing to a source', async (t) => {
  const { hub, save, connect, call, helper } = await reading(t), agent = await helper();
  await connect();
  await save({ title: 'Risks', content: { tiles: [{ label: 'Risks', value: '1' }] }, refresh_minutes: 1 }, 200, agent);
  t.mock.timers.tick(61_000);
  assert.ok((await call(agent, 'POST', '/v1/sessions/next', {})).question);
  hub.asked.length = 0;
  assert.match((await save({ title: 'Out', ...READS }, 409, agent)).error, /Answer the scheduled refresh first/);
  assert.deepEqual(hub.asked, []);
});

test('what other people write in a source stops no widget', async (t) => {
  const { hub, save, connect, call, token, alarm, pass } = await reading(t);
  await connect();
  const row = { title: 'title', note: 'note', url: 'html_url' };
  await save({ title: 'Page', content: '<p>{{first}}</p>', sources: { first: { ...OPEN, value: 'items.0.title' } } });
  await save({ title: 'List', content: { tiles: [{ kind: 'list', label: 'Issues', rows: '{{issues}}' }] }, sources: { issues: { ...OPEN, value: 'items', row, limit: 20 } } });
  await save({ title: 'Deep', content: DISPLAY, sources: { open: { ...OPEN, value: 'deep' } } }, 400);
  const all = async () => (await call(token, 'GET', '/v1/bento')).widgets.filter((one: { sources?: object }) => one.sources);
  hub.titles = ['<meta HTTP-EQUIV=refresh>\u0007', ...Array.from({ length: 19 }, () => 'long '.repeat(2000)), ' '];
  hub.deep = 100_000; // The company reads the rest, also when one answer is made to stop it.
  pass(15);
  await alarm();
  const [list, page] = await all();
  assert.deepEqual([list.reason ?? null, page.reason ?? null, list.overdue], [null, null, false]);
  assert.equal(list.data.issues.length, 20);
  assert.equal(list.data.issues[1].title.length, 241); // The company keeps no more of a text.
  assert.ok(page.data.first.startsWith('<meta HTTP-EQUIV=refresh>'));
  hub.titles = ['https://x\u0007', ...Array.from({ length: 19 }, () => '日本🥥'.repeat(200))]; // 241 letters of these are up to 1 KB.
  pass(15);
  await alarm();
  const after = await all();
  assert.deepEqual(after.map((one: { reason?: string }) => one.reason ?? null), [null, null]);
  assert.deepEqual([after[0].data.issues.length, after[0].data.issues[0].note, after[1].data.first], [20, undefined, 'https://x ']);
  assert.match((await save({ title: 'Wrong', content: { tiles: [{ kind: 'list', label: 'Issues', rows: '{{issues}}' }] }, sources: { issues: { ...OPEN, value: 'items', row: { title: 'name' } } } }, 400)).error, /has no name.*title/);
  assert.match((await save({ title: 'Wrong', content: { tiles: [{ kind: 'list', label: 'Issues', rows: '{{issues}}' }] }, sources: { issues: { ...OPEN, value: 'items', row: { title: 'title', url: 'link' } } } }, 400)).error, /^No row of issues has link, so a tap opens nothing/);
  assert.match((await save({ title: 'Wrong', content: { tiles: [{ kind: 'list', label: 'Issues', rows: '{{issues}}' }] }, sources: { issues: { ...OPEN, value: 'items', row: { title: 'title', url: 'number' } } } }, 400)).error, /^No row of issues has number, so a tap opens nothing/);
  assert.match((await save({ title: 'Deep', content: DISPLAY, sources: { open: { ...OPEN, value: 'deep' } } }, 400)).error, /too many levels/);
});

test('the company reads only for widgets in a list, and 20 calls at most', async (t) => {
  const { hub, save, connect, call, token, alarm, fetch } = await reading(t);
  await connect();
  const make = (n: number, status = 200) => save({ title: `Open ${n}`, content: DISPLAY, sources: { open: { ...OPEN, arguments: { n } } } }, status);
  const keys: string[] = [];
  for (let n = 0; n < 19; n++) keys.push((await make(n)).key);
  const both = await Promise.all([20, 21].map((n) => fetch(new Request('https://company/v1/sessions/display', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: `Open ${n}`, content: DISPLAY, sources: { open: { ...OPEN, arguments: { n } } } }) }))));
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409]); // Both saves saw one free call.
  await save({ key: keys[0], content: DISPLAY, sources: { open: { ...OPEN, arguments: { n: 30 } } } }); // One takes the place of its own.
  await call(token, 'DELETE', `/v1/bento/${keys[0]}`);
  await make(22);
  await call(token, 'POST', '/v1/bento', { add: keys[0] }, 409);
  await call(token, 'DELETE', `/v1/bento/${keys[1]}`);
  await call(token, 'POST', '/v1/bento', { add: keys[0] });
  hub.asked.length = 0;
  await alarm(); // At once: its values are from before.
  assert.equal(hub.asked.length, 20);
  assert.ok(!hub.asked.some((one) => (one.arguments as { n: number }).n === 1));
});

test('a read that takes long changes no widget that somebody saved since it began, and none that is in no list', async (t) => {
  const { hub, pass, save, connect, alarm, call, token } = await reading(t);
  await connect();
  const { key } = await save({ title: 'Saved', ...READS }), { key: gone } = await save({ title: 'Removed', ...READS });
  await call(token, 'DELETE', `/v1/bento/${gone}`);
  const real = globalThis.fetch;
  let go = () => {}, here = () => {};
  const held = new Promise<void>((done) => { go = done; }), asked = new Promise<void>((done) => { here = done; });
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const answer = await real(input, init); // From before the save.
    if (String(init.body).includes('tools/call')) { here(); await held; }
    return answer;
  }) as typeof fetch;
  hub.open = 4;
  pass(15);
  const read = alarm();
  await asked;
  globalThis.fetch = real;
  hub.open = 9;
  await save({ key, ...READS });
  go();
  await read;
  const open = async (id: string) => (await call(token, 'GET', '/v1/bento')).widgets.find((one: { id: string }) => one.id === id).data.open;
  assert.equal(await open(key), 9);
  await call(token, 'POST', '/v1/bento', { add: gone });
  assert.equal(await open(gone), 3);
});

test('a person who comes back brings no more than 20 calls to a read', async (t) => {
  const { call, said, ann, ben, enter, pair, alarm } = await membership(t), real = globalThis.fetch, asked = new Set<number>();
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (input !== 'https://mcp.example.com/mcp') return real(input, init);
    const { id, method, params } = JSON.parse(String(init.body));
    if (method === 'tools/call') asked.add(params.arguments.n);
    return id === undefined ? new Response(null, { status: 202 }) : Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'search', annotations: { readOnlyHint: true } }] } : { structuredContent: { total_count: 1 } } });
  });
  const make = (who: string, n: number) => call(who, 'POST', '/v1/sessions/display', { title: `Open ${n}`, content: DISPLAY, sources: { open: { ...OPEN, arguments: { n } } } });
  const { link } = await call(ann, 'POST', '/v1/sessions/connect_source', { name: 'hub', url: 'https://mcp.example.com/mcp' });
  await call(ann, 'POST', '/v1/source', { secret: link.split('/').at(-1), token: 'x' });
  for (let n = 0; n < 5; n++) await make(ben, n);
  said.Ben = [2];
  t.mock.timers.tick(61 * 60_000);
  await call(ben, 'GET', '/v1/bento', undefined, 401);
  for (let n = 5; n < 25; n++) await make(ann, n);
  said.Ben = [1];
  await pair(await enter('github:1', 200, 'Ben'));
  const all = new Set<number>();
  for (let i = 0; i < 8; i++) {
    asked.clear();
    t.mock.timers.tick(15 * 60_000);
    await alarm();
    assert.equal(asked.size, 20);
    for (const n of asked) all.add(n);
  }
  assert.equal(all.size, 25); // Each one still gets its turn.
});

test('a limit of a source is no fault that a person can change', async (t) => {
  const { hub, save, connect, shown, alarm, pass } = await reading(t);
  await connect();
  await save({ title: 'Open', ...READS });
  const real = globalThis.fetch;
  for (const limit of [() => new Response('', { status: 403, headers: { 'Retry-After': '60' } }), () => new Response('', { status: 403, headers: { 'X-RateLimit-Remaining': '0' } }),
    (id: number) => Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'API rate limit exceeded' } })]) {
    globalThis.fetch = (async (input: string, init: RequestInit) => String(init.body).includes('tools/call') ? limit(JSON.parse(String(init.body)).id) : real(input, init)) as typeof fetch;
    pass(15);
    await alarm();
    assert.deepEqual([(await shown()).reason ?? null, (await shown()).data], [null, { open: hub.open }]);
  }
  globalThis.fetch = real;
});

test('a source that says to wait, or that hangs, gets a rest, and holds up no other one', async (t) => {
  const { hub, save, connect, call, token, alarm, restart, source, give, pass, wake } = await reading(t);
  await connect();
  await give((await source({ name: 'other', url: 'https://other.example.com/mcp' })).link, 'good');
  await save({ title: 'Open', ...READS });
  const real = globalThis.fetch, asked = { hub: 0, other: 0 };
  let wrong: ((init: RequestInit) => Response) | undefined;
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const name = input.includes('other') ? 'other' : 'hub', first = String(init.body).includes('"initialize"');
    if (first) asked[name]++;
    return name === 'hub' && wrong ? wrong(init) : real(input, init);
  }) as typeof fetch;
  const looks = async (minutes: number) => {
    Object.assign(asked, { hub: 0, other: 0 });
    for (let i = 0; i < minutes; i++) { pass(1); await call(token, 'GET', '/v1/updates?after=0'); await alarm(); }
    return asked;
  };
  const busy = (headers: Record<string, string>) => () => new Response('', { status: 429, headers });
  await looks(5);
  wrong = busy({});
  await looks(1);
  wrong = undefined;
  restart(); // The rest is kept, also when no widget changed.
  assert.equal((await looks(14)).hub, 0);
  await looks(1);
  await save({ title: 'Other', content: DISPLAY, sources: { open: { ...OPEN, from: 'other' } } });
  for (const [answer, rest] of [[busy({ 'Retry-After': '1800' }), 30], [busy({ 'Retry-After': '9999999' }), 60], [busy({}), 15],
    [() => busy({ 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(Date.now() / 1000 + 600) })(), 10]] as const) {
    wrong = answer;
    assert.deepEqual(await looks(1), { hub: 1, other: 1 });
    wrong = undefined;
    restart();
    assert.deepEqual(await looks(rest - 1), { hub: 0, other: rest - 1 });
    assert.equal((await looks(1)).hub, 1);
  }
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const hangs = t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 60_000 && wrong ? AbortSignal.abort() : timeout(ms));
  wrong = (init) => { init.signal!.throwIfAborted(); return new Response(); };
  hub.asked.length = 0;
  await looks(1);
  assert.equal(asked.hub, 1);
  wrong = undefined;
  hangs.mock.restore();
  assert.equal((await looks(14)).hub, 0);
  assert.equal((await looks(1)).hub, 1);
  // Somebody connects it again, or removes it, during the read that finds it busy.
  const during = async (work: () => Promise<unknown>) => {
    let go = () => {}, read = () => {};
    const held = new Promise<void>((done) => { go = done; }), reads = new Promise<void>((done) => { read = done; }), now = globalThis.fetch;
    let first = true;
    globalThis.fetch = (async (input: string, init: RequestInit) => {
      if (input.includes('other') || !first) return now(input, init);
      first = false; read();
      await held;
      return busy({ 'Retry-After': '1800' })();
    }) as typeof fetch;
    pass(5);
    const done = wake();
    await reads;
    await work();
    go();
    await done;
    globalThis.fetch = now;
  };
  await during(() => connect());
  assert.equal((await looks(1)).hub, 1);
  hub.open = 77;
  await during(() => source({ name: 'hub', off: true }));
  assert.equal((await call(token, 'GET', '/v1/bento')).widgets.find(({ title }: { title: string }) => title === 'Other').data.open, 77);
  globalThis.fetch = real;
});

test('no widget says that a source is not connected after somebody connects it again', async (t) => {
  const { hub, save, connect, source, call, token, alarm, restart, pass, wake } = await reading(t);
  await connect();
  for (let n = 0; n < 5; n++) await save({ title: 'Open ' + n, content: DISPLAY, sources: { open: { ...OPEN, arguments: { n } } } });
  const reasons = async () => (await call(token, 'GET', '/v1/bento')).widgets.filter((one: { sources?: object }) => one.sources).map(({ reason }: { reason?: string }) => reason ?? '');
  await source({ name: 'hub', off: true });
  pass(5);
  await alarm();
  assert.ok((await reasons()).every((reason: string) => /not connected/.test(reason)));
  await connect();
  Object.assign(hub, { asked: [], most: 2 }); // The next read answers for some.
  await alarm();
  restart();
  assert.deepEqual(await reasons(), ['', '', '', '', '']);
  // Also when a read with the old token ends after that.
  const real = globalThis.fetch;
  let go = () => {}, begun = () => {};
  const held = new Promise<void>((done) => { go = done; }), begins = new Promise<void>((done) => { begun = done; });
  globalThis.fetch = (async () => { begun(); await held; return new Response('', { status: 401 }); }) as typeof fetch;
  pass(5);
  const old = wake();
  await begins;
  globalThis.fetch = real;
  await connect();
  go();
  await old;
  assert.deepEqual(await reasons(), ['', '', '', '', '']);
});

test('each widget gets its turn also when a source rests for an hour after ten answers', async (t) => {
  const { hub, save, connect, call, token, alarm, restart } = await reading(t);
  await connect();
  for (let n = 0; n < 20; n++) await save({ title: 'Open ' + n, content: DISPLAY, sources: { open: { ...OPEN, arguments: { n } } } });
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  let calls = 0;
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    if (!String(init.body).includes('tools/call') || ++calls <= 10) return real(input, init);
    if (calls === 11) t.mock.timers.tick(1000); // So the hour ends just after a read.
    return new Response('', { status: 429, headers: { 'Retry-After': calls === 11 ? '3600' : '60' } });
  }) as typeof fetch;
  let read = 0;
  for (let i = 0; i < 12 * 13; i++) {
    t.mock.timers.tick(5 * 60_000 - (calls ? 1000 : 0));
    calls = 0; hub.open = read + 1;
    await alarm();
    if (!calls) continue;
    read++;
    restart();
  }
  assert.equal(read, 12); // Of 13 reads in 65 minutes, one asks. The longest wait counts.
  for (const { title, data } of (await call(token, 'GET', '/v1/bento')).widgets.filter((one: { sources?: object }) => one.sources))
    assert.ok(data.open > read - 5, `${title} has ${data.open} of ${read}`);
});

test('a list from a source keeps the rows with the nearest dates', async (t) => {
  const { hub, save, connect, shown } = await reading(t);
  await connect();
  hub.titles = ['2027-03-09', 'none', '2027-03-01', '2027-03-04'];
  const content = { tiles: [{ kind: 'list', label: 'Needs me', tasks: true, rows: '{{tasks}}' }] };
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string, init: RequestInit) => new Response((await (await real(input, init)).text()).replaceAll('none', ''), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  await save({ title: 'Tasks', content, sources: { tasks: { ...OPEN, value: 'items', row: { title: 'number', due: 'title' }, limit: 2 } } });
  globalThis.fetch = real;
  assert.deepEqual((await shown()).data.tasks.map(({ due }: { due: string }) => due), ['2027-03-01', '2027-03-04']);
  // The longest list that fits in an answer holds up nobody.
  const { found } = await import('../connector/sources'), rows = Array.from({ length: 100_000 }, (_, i) => i % 2 ? 0 : { due: i });
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    const { id, method } = JSON.parse(String(init.body));
    return Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'search', annotations: { readOnlyHint: true } }] } : { structuredContent: { rows } } });
  });
  const url = 'https://mcp.example.com/mcp', source = { ...OPEN, url, value: 'rows', row: { title: 'due', due: 'due' }, limit: 2 }, start = process.cpuUsage();
  assert.deepEqual((await found([source], { hub: { url, by: 'Ann', token: 'x' } }, async () => ({ url, token: 'x' }))).get(source), [{ title: '0', due: '0' }, { title: '10', due: '10' }]);
  const { user } = process.cpuUsage(start); // Not the time, which a busy computer makes longer.
  assert.ok(user < 150_000, `${user / 1000} ms`);
});

test('a value that is empty in the answer never shows as a word', async (t) => {
  const { hub, save, connect, shown, alarm, pass } = await reading(t), page = { title: 'Page', content: '<p>{{open}}</p>', sources: READS.sources };
  await connect();
  hub.open = null;
  assert.match((await save(page, 400)).error, /total_count is empty/);
  hub.open = 3;
  await save(page);
  hub.open = null;
  pass(15);
  await alarm();
  assert.deepEqual([(await shown()).data, (await shown()).reason], [{ open: 3 }, 'total_count is empty in the answer.']);
  const list = { content: { tiles: [{ kind: 'list', label: 'Issues', rows: '{{open}}' }] }, sources: { open: { ...OPEN, value: 'items', row: { title: 'body' } } } };
  assert.match((await save({ title: 'List', ...list }, 400)).error, /body is empty/); // No row has a title.
});

test('a second read waits for the first one, so the values of a new connection come last', async (t) => {
  const { hub, pass, save, connect, alarm, shown } = await reading(t);
  await connect();
  await save({ title: 'Open', ...READS });
  const real = globalThis.fetch;
  let go = () => {}, here = () => {};
  const held = new Promise<void>((done) => { go = done; }), asked = new Promise<void>((done) => { here = done; });
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const answer = await real(input, init);
    if (String(init.body).includes('tools/call')) { here(); await held; }
    return answer;
  }) as typeof fetch;
  pass(15);
  const first = alarm();
  await asked;
  globalThis.fetch = real;
  hub.open = 9;
  await connect();
  globalThis.fetch = (async (input: string, init: RequestInit) => { // The second read would begin before the first one ends, and end after it.
    if (String(init.body).includes('tools/call')) await new Promise((done) => setTimeout(done, 100));
    return real(input, init);
  }) as typeof fetch;
  pass(1);
  const second = alarm();
  await new Promise((done) => setTimeout(done, 50));
  go();
  await Promise.all([first, second]);
  globalThis.fetch = real;
  assert.equal((await shown()).data.open, 9);
});

test('a phone hears when a source is silent for an hour, and when it is back', async (t) => {
  const { hub, save, connect, alarm, pass, call, token, source } = await reading(t);
  await connect();
  await call(token, 'PUT', '/v1/device/push', { token: 'F'.repeat(40), environment: 'fcm', enabled: true, widgets: true,
    relay: { route_id: 'b'.repeat(64), send_token: 'c'.repeat(64), public_key: Buffer.from(await publicKeyOf(random(32))).toString('base64') } });
  let sent = 0;
  relay = async () => { sent++; return Response.json({ status: 200, reason: 'OK' }); };
  await save({ title: 'Open', ...READS });
  const heard = async (minutes: number) => {
    sent = 0;
    for (let i = 0; i < minutes; i += 5) { pass(5); await alarm(); }
    return sent;
  };
  await heard(30);
  hub.status = 500;
  assert.deepEqual([await heard(50), await heard(30), await heard(60)], [0, 1, 0]);
  hub.status = 200;
  assert.deepEqual([await heard(30), await heard(60)], [1, 0]); // The same value as before.
  // It also hears that somebody connected the source again, when no answer came yet.
  await source({ name: 'hub', off: true });
  assert.deepEqual([await heard(10), await heard(10)], [1, 0]);
  await connect();
  hub.status = 500;
  assert.deepEqual([await heard(10), await heard(10)], [1, 0]);
});

test('a source that answers only some calls at each read gives each widget its turn', async (t) => {
  const { hub, save, connect, alarm, pass, call, token } = await reading(t);
  await connect();
  // Number 0 never gets an answer, and the source always refuses number 1.
  for (let n = 0; n < 20; n++) await save({ title: `Open ${n}`, content: DISPLAY, sources: { open: { ...OPEN, arguments: { n }, ...(n === 1 && { value: 'items.0.title' }) } } });
  Object.assign(hub, { most: 10, never: 0, titles: [] });
  for (let open = 10; open < 30; open++) {
    Object.assign(hub, { open, asked: [] });
    pass(15);
    await alarm();
    assert.ok(hub.asked.length <= 13, `${hub.asked.length} calls`); // Nearly no call goes out after the source says to wait.
    if (open < 12) continue;
    for (const { title, reason, data } of (await call(token, 'GET', '/v1/bento')).widgets.filter((one: { sources?: object }) => one.sources)) {
      assert.equal(!!reason, title === 'Open 1' || (title === 'Open 0' && open > 12), `${title} at ${open}`); // The last values stay, and only a widget that waits an hour says so.
      if (title !== 'Open 0' && title !== 'Open 1') assert.ok(data.open > open - 3, `${title} has ${data.open} at ${open}`);
    }
  }
  // Somebody who saves a widget hears to try again, and nothing is saved.
  await call(token, 'DELETE', `/v1/bento/${(await call(token, 'GET', '/v1/bento')).widgets.find(({ title }: { title: string }) => title === 'Open 2').id}`);
  hub.asked.length = 10;
  assert.match((await save({ title: 'New', content: DISPLAY, sources: { open: { ...OPEN, arguments: { n: 30 } } } }, 503)).error, /did not answer. Try again in a minute/);
  // The reads leave the next calls to this person, and go on after that.
  const looks = async (seconds: number) => {
    Object.assign(hub, { asked: [], most: Infinity });
    for (let i = 0; i < seconds; i += 20) { t.mock.timers.tick(20_000); await call(token, 'GET', '/v1/updates?after=0'); await alarm(); }
    return hub.asked.length > 0;
  };
  const refused = async () => {
    Object.assign(hub, { asked: [], most: 0 });
    await save({ title: 'New', content: DISPLAY, sources: { open: { ...OPEN, arguments: { n: 30 } } } }, 503);
  };
  assert.deepEqual([await looks(100), await looks(80)], [false, true]);
  // Also when an open app has the next read planned within a minute. More tries do not hold the reads again and again.
  await looks(600);
  await refused();
  assert.equal(await looks(100), false);
  await refused();
  assert.equal(await looks(80), true);
});

test('the company reads each minute while somebody has the app open, and at once when they open it', async (t) => {
  const { hub, save, connect, alarm, call, token, pass } = await reading(t);
  await connect();
  await save({ title: 'Open', ...READS });
  const reads = async (minutes: number, open: boolean) => {
    hub.asked.length = 0;
    for (let i = 0; i < minutes * 3; i++) {
      t.mock.timers.tick(20_000);
      if (open) await call(token, 'GET', '/v1/updates?after=0');
      await alarm();
    }
    return hub.asked.length;
  };
  assert.deepEqual([await reads(60, false), await reads(10, true), await reads(60, false)], [12, 10, 12]);
  pass(3);
  hub.asked.length = 0;
  await call(token, 'GET', '/v1/updates?after=0');
  await alarm();
  assert.equal(hub.asked.length, 1); // The last read was more than a minute ago.
  await call(token, 'GET', '/v1/updates?after=0');
  await alarm();
  assert.equal(hub.asked.length, 1);
  // Many open apps that ask together bring one read, a minute after the last one.
  for (const [seconds, reads] of [[20, 1], [20, 1], [20, 2], [20, 2], [20, 2], [20, 3]]) {
    t.mock.timers.tick(seconds * 1000);
    await Promise.all(Array.from({ length: 5 }, () => call(token, 'GET', '/v1/updates?after=0')));
    await alarm();
    assert.equal(hub.asked.length, reads);
  }
});

test('reads do not pile up behind a slow one', async (t) => {
  const { hub, save, connect, pass, wake } = await reading(t);
  await connect();
  await save({ title: 'Open', ...READS });
  hub.asked.length = 0;
  const real = globalThis.fetch;
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  globalThis.fetch = (async (input: string, init: RequestInit) => { await held; return real(input, init); }) as typeof fetch;
  const all = [];
  for (let i = 0; i < 5; i++) { pass(5); all.push(wake()); await new Promise((done) => setTimeout(done, 5)); }
  go();
  await Promise.all(all);
  assert.equal(hub.asked.length, 2); // The slow one, and one for all that came during it.
});

test('a widget with several calls gets them in one read when a source answers only some', async (t) => {
  const { hub, save, connect, alarm, pass, call, token } = await reading(t);
  await connect();
  const names = ['a', 'b', 'c', 'open'], content = { accent: '', tiles: names.map((name) => ({ kind: 'stat', label: name, value: `{{${name}}}` })) };
  for (let n = 0; n < 5; n++) await save({ title: `Open ${n}`, content, sources: Object.fromEntries(names.map((name) => [name, { ...OPEN, arguments: { n, name } }])) });
  hub.most = 10;
  for (let open = 10; open < 30; open++) {
    Object.assign(hub, { open, asked: [] });
    pass(15);
    await alarm();
    for (const { title, data } of open < 12 ? [] : (await call(token, 'GET', '/v1/bento')).widgets.filter((one: { sources?: object }) => one.sources))
      assert.ok(data.open > open - 3, `${title} has ${data.open} at ${open}`);
  }
});

test('a widget that asks for more than a source answers takes the turn of no other one', async (t) => {
  const { hub, save, connect, alarm, pass, call, token, restart } = await reading(t);
  await connect();
  await save({ title: 'Small', ...READS });
  const names = ['a', 'b', 'c', 'd'];
  await save({ title: 'Large', content: { accent: '', tiles: names.map((name) => ({ kind: 'stat', label: name, value: `{{${name}}}` })) },
    sources: Object.fromEntries(names.map((name) => [name, { ...OPEN, arguments: { name } }])) });
  hub.most = 3;
  for (let open = 10; open < 20; open++) {
    Object.assign(hub, { open, asked: [] });
    pass(5);
    await alarm();
    restart(); // The turn is kept, also when no widget changed.
  }
  assert.ok((await call(token, 'GET', '/v1/bento')).widgets.find(({ title }: { title: string }) => title === 'Small').data.open > 16);
});

test('one source answers two different questions at the same time', async (t) => {
  const { hub, connect, save, shown } = await reading(t);
  await connect();
  hub.events = true; // As GitHub answers.
  const real = globalThis.fetch, waiting: (() => void)[] = [];
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    if (String(init.body).includes('tools/call')) await new Promise<void>((go) => { if (waiting.push(go) === 2) for (const one of waiting) one(); });
    return real(input, init);
  }) as typeof fetch;
  await save({ title: 'Two', content: { tiles: [{ label: 'A', value: '{{a}}' }, { label: 'B', value: '{{b}}' }] }, sources: { a: { ...OPEN, arguments: { query: 'a' } }, b: { ...OPEN, arguments: { query: 'b' } } } });
  globalThis.fetch = real;
  assert.deepEqual([hub.asked.length, (await shown()).data], [2, { a: 3, b: 3 }]);
});

test('a server that holds its answers takes no place of another one', async () => {
  const { found } = await import('../connector/sources'), real = globalThis.fetch;
  let slow = 0, most = 0;
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    init.signal!.throwIfAborted();
    const { id, method } = JSON.parse(String(init.body)), hold = method === 'tools/call' && input.includes('slow');
    if (hold) {
      most = Math.max(most, ++slow);
      await new Promise((_, stop) => init.signal!.addEventListener('abort', () => stop(init.signal!.reason)));
    }
    return Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'search', annotations: { readOnlyHint: true } }] } : { structuredContent: { n: 7 } } });
  }) as typeof fetch;
  try {
    const servers = Object.fromEntries(['slow', 'good'].map((name) => [name, { url: `https://${name}.example.com/`, token: 'x', by: 'a' }]));
    const all = ['slow', 'good'].flatMap((from) => Array.from({ length: 8 }, (_, n) => ({ from, url: servers[from].url, tool: 'search', arguments: { n }, value: 'n' })));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 300);
    const values = await found(all, servers, async (_, { url }) => ({ url, token: 'x' }), stop.signal);
    assert.deepEqual([values.size, most], [8, 2]);
  } finally { globalThis.fetch = real; }
});

// GitHub with its MCP server, and one app that several accounts installed. `people`: the repositories that each person can
// open. The repositories of the installation 10 are 101, 102 and so on. Those of 20 are public.
async function allowing(t: test.TestContext, home = 'github:1') {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 29, 12) });
  build.GITHUB_APP = { client_id: 'app-1', slug: 'coconuts' };
  t.after(() => { build.GITHUB_APP = null; });
  const hub = { installations: { 10: { account: { id: 1, login: 'Acme' }, repositories: [101, 102] }, 20: { account: { id: 2, login: 'umbra' }, repositories: [201] },
    30: { account: { id: 3, login: 'refuses' }, repositories: [301] }, 40: { account: { id: 4, login: 'stopped' }, repositories: [401], suspended_at: 'now' } } as Record<number, { account: { id: number; login: string }; repositories: number[]; suspended_at?: string }>,
    people: {} as Record<string, number[]>, ids: { eve: 5, ann: 6, ben: 7 } as Record<string, number>, codes: {} as Record<string, string>, live: 0, keys: 0, scopes: {} as Record<string, number[]>, read: [] as string[], busy: false, silent: false };
  const no = (status: number) => Response.json({}, { status });
  const said = (id: unknown, method: string, result: object) => id === undefined ? new Response(null, { status: 202 })
    : Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'search_issues', annotations: { readOnlyHint: true } }] } : { structuredContent: result } });
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const { origin, pathname, searchParams } = new URL(input), bearer = new Headers(init.headers).get('authorization')?.slice(7) ?? '', body = init.body && JSON.parse(String(init.body));
    const page = <T>(all: T[]) => all.slice(100 * (Number(searchParams.get('page')) - 1)).slice(0, 100);
    assert.equal(init.redirect, 'manual');
    if (input === 'https://github.com/login/oauth/access_token') {
      const who = hub.codes[body.code];
      delete hub.codes[body.code];
      if (who) hub.live++;
      return Response.json(who && body.client_secret === 'app-secret' && body.client_id === 'app-1' && body.redirect_uri === 'https://app.example.com/connect/github/callback' ? { access_token: 'user-' + who } : { error: 'bad_verification_code' });
    }
    if (input === 'https://api.githubcopilot.com/mcp/') {
      if (!hub.scopes[bearer]) return no(401);
      if (body.method === 'tools/call') hub.read.push(String(hub.scopes[bearer]));
      return said(body.id, body.method, { total_count: hub.scopes[bearer].length });
    }
    if (input === 'https://mcp.example.com/mcp') return said(body.id, body.method, { total_count: 9 });
    if (hub.silent) await new Promise(() => undefined);
    assert.equal(origin, 'https://api.github.com');
    if (pathname === '/applications/app-1/token') {
      assert.deepEqual([init.method, new Headers(init.headers).get('authorization')], ['DELETE', 'Basic ' + btoa('app-1:app-secret')]);
      hub.live--;
      return new Response(null, { status: 204 });
    }
    const given = /^\/(?:app|user)\/installations\/(\d+)(\/.*)?$/.exec(pathname), id = Number(given?.[1]), one = hub.installations[id];
    if (pathname.startsWith('/app/') || pathname.startsWith('/orgs/')) {
      const [head, claims, signature] = bearer.split('.');
      assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), app.publicKey, Buffer.from(signature, 'base64url')));
      const { iat, exp, iss } = JSON.parse(String(Buffer.from(claims, 'base64url')));
      assert.deepEqual([iss, exp - iat <= 600, iat * 1000 < Date.now()], ['app-1', true, true]);
      if (pathname.startsWith('/orgs/')) return Object.values(hub.installations).some(({ account }) => `/orgs/${account.login}/installation` === pathname) ? Response.json({}) : no(404);
      const { repository_ids: scope, ...more } = body as { repository_ids?: number[] };
      assert.deepEqual([given![2], more], ['/access_tokens', { permissions: { issues: 'read', pull_requests: 'read', metadata: 'read' } }]);
      if (!one) return no(404);
      if (scope?.some((repository) => !one.repositories.includes(repository))) return no(422);
      const token = `key-${id}-${++hub.keys}`;
      hub.scopes[token] = scope ?? one.repositories;
      return Response.json({ token }, { status: 201 });
    }
    if (pathname === '/installation/repositories') return Response.json({ repositories: page(hub.scopes[bearer]).map((id) => ({ id, full_name: 'r/' + id, private: id < 200 })) });
    const named = /^\/user\/(\d+)$/.exec(pathname), asks = /^\/repos\/r\/(\d+)\/collaborators\/(\w+)\/permission$/.exec(pathname);
    if (named || asks) {
      assert.ok(hub.scopes[bearer]);
      if (hub.busy) return no(403);
      const login = named && Object.keys(hub.ids).find((name) => hub.ids[name] === Number(named[1]));
      if (named) return login ? Response.json({ id: hub.ids[login], login }) : no(404);
      return hub.people[asks![2]] ? Response.json({ permission: hub.people[asks![2]].includes(Number(asks![1])) ? 'read' : 'none' }) : no(404);
    }
    const who = bearer.slice(5), mine = hub.people[who];
    if (!bearer.startsWith('user-') || !mine) return no(401);
    if (pathname === '/user') return Response.json({ id: hub.ids[who], login: who });
    if (pathname === '/user/installations') return Response.json({ installations: page(Object.keys(hub.installations).map((id) => ({ id: Number(id), ...hub.installations[Number(id)] }))) });
    return id === 30 ? no(403) : Response.json({ repositories: page(one.repositories.filter((repository) => mine.includes(repository)).map((id) => ({ id }))) });
  });
  build.SIGNIN = null;
  const made = await address(), join = async (who: string) => made.pair(await made.enter(home, 200, who));
  const token = await join('Ann');
  const ask = (link: string, body: object = {}, status = 200, who = token) => made.call(who, 'POST', '/v1/source', { secret: link.split('/').at(-1), ...body }, status);
  const source = (body: object = {}, status = 200, who = token) => made.call(who, 'POST', '/v1/sessions/connect_source', body, status);
  const link = async (who = token, name = 'github') => (await source({ name, url: 'https://api.githubcopilot.com/mcp/' }, 200, who)).link as string;
  const code = (who: string, mine: number[]) => { hub.people[who] = mine; hub.codes['code-' + who] = who; return 'code-' + who; };
  const save = (status = 200) => made.call(token, 'POST', '/v1/sessions/display', { title: 'Open', content: DISPLAY, sources: { open: { from: 'github', tool: 'search_issues', value: 'total_count' } } }, status);
  const value = async () => (await made.call(token, 'GET', '/v1/bento')).widgets.find((one: { sources?: object }) => one.sources);
  // Hours later. What the company read then.
  const later = async (hours: number) => {
    hub.read.length = 0;
    t.mock.timers.tick(hours * 60 * 60_000);
    await made.alarm();
    return hub.read;
  };
  return { ...made, hub, token, join, ask, source, link, code, save, value, later };
}
const secretOf = (link: string) => link.split('/').at(-1)!;
const authorizing = (link: string) => 'https://github.com/login/oauth/authorize?' + new URLSearchParams({ client_id: 'app-1', redirect_uri: 'https://app.example.com/connect/github/callback', state: secretOf(link) });

test('a company of GitHub reads only its own organization, and there only what the person can open', async (t) => {
  const { hub, ask, link, code, source, save, value, later, stored, join, forget } = await allowing(t), { 10: own } = hub.installations;
  delete hub.installations[10]; // Nobody installed the app yet.
  const one = await link(), ben = await join('Ben');
  assert.deepEqual(await ask(one), { name: 'github', url: 'https://api.githubcopilot.com/mcp/', company: 'Acme', allow: true });
  const { open } = await ask(one, { go: true });
  assert.equal(open, 'https://github.com/apps/coconuts/installations/new/permissions?suggested_target_id=1&state=' + secretOf(one));
  // Another person who gets the page of GitHub reads our page first.
  assert.equal((await ask(one, { installation: 20, code: code('eve', [201]) }, 200, ben)).connected, undefined);
  // Anybody can write the number of another company in the address of the way back, also one that this person can open.
  assert.match((await ask(one, { installation: 20, code: code('ann', [101, 201]) })).wrong, /cannot open a repository of Acme/);
  hub.installations[10] = own;
  assert.match((await ask(one, { installation: 10 })).wrong, /Try again/); // No code, no proof.
  assert.match((await ask(one, { installation: 10, code: code('ann', [201]) })).wrong, /cannot open a repository of Acme/);
  assert.deepEqual((await source()).sources, []);
  const done = await ask(one, { installation: 10, code: code('ann', [101, 201]) });
  assert.deepEqual([done.connected, done.repositories, hub.live], [true, 1, 0]);
  await ask(one, { installation: 10, code: code('ann', [101]) }, 404);
  await save();
  assert.deepEqual([(await value()).display.tiles[0].value, hub.read, (await source()).sources[0].by], ['1', ['101'], 'Ann']);
  assert.equal([...stored.values()].some((one) => /key-\d|user-ann/.test(one)), false);
  // GitHub ends it, and somebody installs it again.
  delete hub.installations[10];
  assert.deepEqual(await later(1), []);
  assert.match((await value()).reason, /GitHub is not connected any more/);
  hub.installations[10] = own;
  const next = await link(ben);
  assert.equal((await ask(next, {}, 200, ben)).replaces, 'Ann');
  assert.equal((await ask(next, { go: true }, 200, ben)).open, authorizing(next));
  assert.equal((await ask(next, { code: code('ben', [101, 102]) }, 200, ben)).connected, true);
  assert.deepEqual(await later(1), ['101,102']);
  await forget(ben);
  assert.deepEqual([(await source()).sources, await later(1)], [[], []]);
});

test('an owner can take a week to allow the app', async (t) => {
  const { hub, ask, link, code } = await allowing(t), { 10: own } = hub.installations;
  delete hub.installations[10];
  const one = await link();
  await ask(one, { waiting: true }); // Only after this person went to GitHub.
  t.mock.timers.tick(61 * 60_000);
  await ask(one, {}, 404);
  const next = await link();
  await ask(next, { go: true });
  assert.equal((await ask(next, { waiting: true })).waiting, true);
  t.mock.timers.tick(6 * 24 * 60 * 60_000);
  hub.installations[10] = own;
  assert.equal((await ask(next, { go: true })).open, authorizing(next));
  assert.equal((await ask(next, { code: code('ann', [101]) })).connected, true);
});

test('another company asks the person which account it can read', async (t) => {
  const { hub, ask, link, code, source, save, value, join } = await allowing(t, 'google:umbra.example'), one = await link();
  // The link of GitHub alone does nothing before this person read the page.
  assert.equal((await ask(one, { code: code('eve', [201]), installation: 20 })).connected, undefined);
  assert.equal((await ask(one, { go: true })).open, authorizing(one));
  assert.match((await ask(one, { code: code('eve', [201]), installation: 10 })).wrong, /cannot open/);
  assert.match((await ask(one, { code: 'used', installation: 10 })).wrong, /Try again/);
  assert.match((await ask(one, { code: code('eve', [301]), installation: 30 })).wrong, /did not answer/);
  // With nothing to choose, GitHub asks for the installation next. A suspended one is nothing.
  assert.match((await ask(one, { code: code('eve', [401]), installation: 40 })).wrong, /cannot open/);
  delete hub.installations[30];
  assert.equal((await ask(one, { code: code('eve', []) })).open, 'https://github.com/apps/coconuts/installations/new?state=' + secretOf(one));
  hub.installations[30] = { account: { id: 3, login: 'refuses' }, repositories: [301] };
  const { choices } = await ask(one, { code: code('ann', [102, 201]) });
  assert.deepEqual(choices, [{ id: 10, name: 'Acme' }, { id: 20, name: 'umbra' }]);
  // Nor on another device of Ann: someone can bring a person to a browser that is not their own.
  assert.equal((await ask(one, { installation: 10 }, 200, await join('Ann'))).connected, undefined);
  // What Ann could choose is not for Ben, also when Ben goes on with the same link.
  const ben = await join('Ben');
  assert.equal((await ask(one, { installation: 10 }, 200, ben)).connected, undefined);
  await ask(one, { go: true }, 200, ben);
  assert.match((await ask(one, { installation: 10 }, 200, ben)).wrong, /Try again/);
  await ask(one, { go: true });
  assert.match((await ask(one, { installation: 10 })).wrong, /Try again/);
  await ask(one, { code: code('ann', [102, 201]) });
  assert.equal((await ask(one, { installation: 10 })).connected, true);
  hub.installations[10].repositories.push(103); // Acme adds a repository to its installation.
  await save();
  assert.deepEqual([(await value()).display.tiles[0].value, hub.read, (await source()).sources[0].by, hub.live], ['1', ['102'], 'Ann', 0]);
  hub.installations[10].repositories = Array.from({ length: 501 }, (_, index) => 1000 + index);
  const next = await link();
  await ask(next, { go: true });
  assert.match((await ask(next, { code: code('ann', hub.installations[10].repositories), installation: 10 })).wrong, /500 repositories at most/);
});

test('a person stops sharing what they cannot open any more', async (t) => {
  const { hub, ask, link, code, source, save, value, later } = await allowing(t, 'google:umbra.example');
  const connect = async (installation: number, repositories: number[]) => {
    const one = await link();
    await ask(one, { go: true });
    assert.equal((await ask(one, { code: code('ann', repositories), installation })).connected, true);
  };
  hub.installations[10].repositories.push(103);
  await connect(10, [101, 102, 103]);
  await save();
  assert.deepEqual(await later(25), ['101,102,103']);
  hub.busy = true; // No answer is no reason to stop at once, and stops the reads after a second day.
  assert.deepEqual(await later(25), ['101,102,103']);
  assert.deepEqual(await later(25), []);
  hub.busy = false;
  assert.deepEqual(await later(1), ['101,102,103']);
  // A repository that is deleted stops no other one.
  hub.installations[10].repositories.pop();
  assert.deepEqual(await later(1), ['101,102']);
  hub.people.ann = [102];
  assert.deepEqual(await later(25), ['102']);
  // A new login of Ann changes nothing, and another person with the old one gets nothing.
  Object.assign(hub.ids, { ann: 8, anna: 6 });
  Object.assign(hub.people, { ann: [], anna: [102] });
  assert.deepEqual(await later(25), ['102']);
  hub.people.anna = [];
  assert.deepEqual(await later(25), []);
  assert.deepEqual((await source()).sources, []);
  assert.match((await value()).reason, /github is not connected/);
  await save(409);
  // Everyone can open a public repository.
  Object.assign(hub.ids, { ann: 6, anna: 8 });
  await connect(20, [201]);
  hub.people.ann = [];
  assert.deepEqual(await later(25), ['201']);
});

test('a GitHub connection that ended stops the daily check of no other one', async (t) => {
  const { hub, ask, link, code, source, save, later, call, token } = await allowing(t, 'google:umbra.example');
  for (const [name, installation, repository] of [['gone', 10, 101], ['github', 20, 201]] as const) {
    const one = await link(undefined, name);
    await ask(one, { go: true });
    assert.equal((await ask(one, { code: code('ann', [101, 201]), installation })).connected, true);
    assert.equal(repository, hub.installations[installation].repositories[0]);
    t.mock.timers.tick(1000); // The one that ends is the oldest.
  }
  await save();
  delete hub.installations[10];
  for (let day = 0; day < 4; day++) assert.deepEqual(await later(25), ['201']);
  assert.equal((await source()).sources.length, 2); // A person removes it.
  // A widget of another server does not wait for GitHub.
  const { link: other } = await source({ name: 'hub', url: 'https://mcp.example.com/mcp' });
  await ask(other, { token: 'x' });
  hub.silent = true;
  t.mock.timers.tick(25 * 60 * 60_000);
  await call(token, 'POST', '/v1/sessions/display', { title: 'Other', content: DISPLAY, sources: { open: { from: 'hub', tool: 'search_issues', value: 'total_count' } } });
});

test('a widget waits only for the check of its own source, also when another one is older', async (t) => {
  const { hub, ask, link, code, save, call, token } = await allowing(t, 'google:umbra.example');
  for (const [name, installation] of [['first', 10], ['github', 20]] as const) {
    const one = await link(undefined, name);
    await ask(one, { go: true });
    assert.equal((await ask(one, { code: code('ann', [101, 201]), installation })).connected, true);
    t.mock.timers.tick(1000);
  }
  t.mock.timers.tick(3 * 24 * 60 * 60_000); // No widget has a source, so nothing was read.
  const real = globalThis.fetch;
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (new URL(input).pathname === '/installation/repositories') checks++;
    return real(input, init);
  });
  for (const { key } of await Promise.all([save(), save(), save()])) assert.ok(key);
  assert.equal(checks, 1); // Saves at the same time share it.
  assert.ok((await call(token, 'POST', '/v1/sessions/display', { title: 'Both', content: DISPLAY, sources: { open: { from: 'first', tool: 'search_issues', value: 'total_count' } } })).key);
  assert.ok(hub.read.length);
});

test('an answer of GitHub with no list ends no connection', async (t) => {
  const { hub, ask, link, code, save, later, source, alarm } = await allowing(t), one = await link();
  await ask(one, { go: true });
  assert.equal((await ask(one, { code: code('ann', [101, 102]) })).connected, true);
  await save();
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => new URL(input).pathname === '/installation/repositories' ? Response.json({}) : real(input, init));
  assert.deepEqual(await later(25), ['101,102']);
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => input.endsWith('/user/6') ? Response.json({}) : real(input, init));
  assert.deepEqual(await later(1), ['101,102']);
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => input.endsWith('/permission') ? Response.json({}) : real(input, init));
  assert.deepEqual(await later(1), ['101,102']);
  assert.deepEqual(await later(25), []); // It is no yes either, so the reads wait for an answer.
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (new URL(input).pathname === '/installation/repositories') { checks++; return Response.json({}); }
    return real(input, init);
  });
  for (let i = 0; i < 12; i++) { t.mock.timers.tick(5 * 60_000); await alarm(); }
  assert.equal(checks, 4); // A check that fails gets a rest too.
  t.mock.timers.tick(15 * 60_000);
  // Its daily check asks GitHub about a few repositories at one time.
  let now = 0, most = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (!input.endsWith('/permission')) return real(input, init);
    most = Math.max(most, ++now);
    await new Promise((done) => setTimeout(done, 1));
    now--;
    return Response.json({ permission: 'read' });
  });
  const { 10: own } = hub.installations;
  own.repositories = Array.from({ length: 60 }, (_, i) => 101 + i);
  const two = await link();
  await ask(two, { go: true });
  assert.equal((await ask(two, { code: code('ann', own.repositories) })).repositories, 60);
  assert.equal((await later(25))[0].split(',').length, 60);
  assert.equal(most, 10);
  assert.equal((await source()).sources.length, 1);
  assert.equal(hub.live, 0);
});

test('a server whose sign-in uses another GitHub does not use the app', async (t) => {
  const { ask, link } = await allowing(t);
  build.SIGNIN = { github: { client_id: 'x', server: 'https://github.acme.example' } };
  t.after(() => { build.SIGNIN = null; });
  assert.equal((await ask(await link())).allow, undefined);
});

const GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1', LINEAR = 'https://mcp.linear.example/mcp', MAIL = 'https://www.googleapis.com/auth/gmail.readonly';
const BACK = 'https://app.example.com/connect/source/callback';
// Two services with the sign-in of MCP. Linear takes a new app, and each renewal ends the token before it. Google takes only
// the client of this server and keeps one refresh token. `live`: the refresh tokens that work.
async function services(t: test.TestContext, home = 'google:acme.example') {
  const { digest } = await import('../connector/access');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30, 12) });
  build.SOURCES = { clients: { 'https://accounts.google.com': { client_id: 'google-1', scopes: { [GMAIL]: MAIL }, ask: { access_type: 'offline', prompt: 'consent' } } } };
  t.after(() => { build.SOURCES = null; });
  const hub = { live: new Set<string>(), codes: {} as Record<string, { challenge: string; scope?: string; client: string }>, made: 0, renewals: 0, registered: [] as Record<string, unknown>[], read: [] as unknown[], keys: new Set<string>(),
    down: false, busy: false, shut: false, refuses: false, ill: false, takes: true, other: undefined as { at: string; sign: string } | undefined, about: {} as Record<string, unknown>, way: {} as Record<string, unknown>, threads: undefined as unknown, annotations: { readOnlyHint: true } as object, during: undefined as (() => Promise<unknown>) | undefined };
  const json = (body: unknown, status = 200, headers = {}) => Response.json(body, { status, headers });
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
    assert.equal(init.redirect, 'manual');
    assert.doesNotMatch(input, /refresh-|key-|secret/); // No token is in an address.
    if (hub.down) throw new TypeError('no network');
    const google = /google/.test(input), at = google ? 'https://accounts.google.com' : 'https://mcp.linear.example', mcp = google ? GMAIL : LINEAR, form = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    if (hub.ill && input.includes('/.well-known/')) return json({}, 503);
    if (hub.other) {
      const { at, sign } = hub.other;
      if (input === at) return json({}, 401);
      return json(input.includes('protected-resource') ? { resource: at, authorization_servers: [sign] } : { issuer: sign, authorization_endpoint: sign + '/authorize', token_endpoint: sign + '/token', registration_endpoint: sign + '/register', code_challenge_methods_supported: ['S256'] });
    }
    if (input.includes('/.well-known/oauth-protected-resource')) return input.endsWith(new URL(mcp).pathname) ? json({ resource: mcp, authorization_servers: [at], scopes_supported: google ? ['https://mail.google.com/', MAIL] : ['read', 'write', 'offline_access'], ...hub.about }) : json({}, 404);
    if (input.includes('/.well-known/')) return input === `${at}/.well-known/${google ? 'openid-configuration' : 'oauth-authorization-server'}` ? json({ issuer: at, authorization_endpoint: at + '/authorize', token_endpoint: at + '/token', ...(!google && { registration_endpoint: at + '/register' }),
      code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: google ? ['client_secret_post', 'client_secret_basic'] : ['client_secret_basic', 'none'], authorization_response_iss_parameter_supported: true, ...hub.way }) : json({}, 404);
    if (input === 'https://mcp.linear.example/register') {
      if (!hub.takes) return json({ error: 'invalid_redirect_uri' }, 400);
      hub.registered.push(JSON.parse(String(init.body)));
      return json({ client_id: `app-${hub.registered.length}`, token_endpoint_auth_method: 'none' }, 201);
    }
    if (input === at + '/token') {
      if (hub.busy) return json({}, 429, { 'Retry-After': '600' });
      if (hub.refuses) return json({ error: 'invalid_target' }, 400);
      assert.equal(form.client_secret, google ? 'google-secret' : undefined);
      assert.equal(form.resource, mcp);
      const key = () => { const key = `key-${++hub.made}`; hub.keys.add(key); return key; };
      if (form.grant_type === 'refresh_token') {
        await hub.during?.();
        if (!hub.live.has(form.refresh_token)) return json({ error: 'invalid_grant' }, 400);
        hub.renewals++;
        if (google) return json({ access_token: key(), expires_in: 3600 });
        hub.live.delete(form.refresh_token);
      } else {
        const code = hub.codes[form.code];
        delete hub.codes[form.code];
        if (!code || form.redirect_uri !== BACK || form.client_id !== code.client || code.challenge !== digest(form.code_verifier)) return json({ error: 'invalid_grant' }, 400);
        if (code.scope !== undefined) return json({ access_token: key(), refresh_token: 'refresh-x', expires_in: 3600, scope: code.scope });
      }
      const refresh = `refresh-${++hub.made}`;
      hub.live.add(refresh);
      return json({ access_token: key(), refresh_token: refresh, expires_in: 3600, scope: google ? `openid ${MAIL}` : 'read' });
    }
    assert.equal(input, mcp);
    const { id, method, params } = JSON.parse(String(init.body)), key = new Headers(init.headers).get('authorization')?.slice(7);
    if (hub.shut) return json({}, 403);
    if (!key && !google) return json({}, 401, { 'WWW-Authenticate': `Bearer resource_metadata="${at}/.well-known/oauth-protected-resource/mcp"` });
    if (method === 'tools/call' && !hub.keys.has(key!)) return json({}, 401);
    if (method === 'tools/call') hub.read.push(params.arguments);
    return id === undefined ? new Response(null, { status: 202 }) : json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'search_threads', annotations: hub.annotations }, { name: 'send_message' }] }
      : method === 'tools/call' ? { structuredContent: hub.threads ?? { threads: [['Where is my order?', 'ana@juno.example', '29'], ['Refund', 'bo@juno.example', '28']].map(([subject, sender, day]) => ({ id: day, viewUrl: `https://mail.google.com/${day}`, messages: [{ subject, sender, date: `2026-12-${day}T09:15:00Z` }] })) } } : {} });
  });
  build.SIGNIN = null;
  const made = await address(), join = async (who: string) => made.pair(await made.enter(home, 200, who)), token = await join('Ann'), answers: unknown[] = [];
  const call = async (...given: Parameters<typeof made.call>) => { const answer = await made.call(...given); answers.push(answer); return answer; };
  const ask = (link: string, body: object = {}, status = 200, who = token) => call(who, 'POST', '/v1/source', { secret: secretOf(link), ...body }, status);
  const source = (body: object = {}, status = 200, who = token) => call(who, 'POST', '/v1/sessions/connect_source', body, status);
  const link = async (name = 'linear', who = token) => (await source({ name, url: name === 'gmail' ? GMAIL : LINEAR }, 200, who)).link as string;
  // The person goes to the service and allows it there. What comes back.
  const allows = async (link: string, given: { scope?: string } = {}, who = token) => {
    const at = new URL((await ask(link, { go: true }, 200, who)).open), code = `4/0A-${++hub.made}`, query = Object.fromEntries(at.searchParams);
    hub.codes[code] = { challenge: query.code_challenge, client: query.client_id, ...given };
    return { code, iss: at.origin, at, query };
  };
  const connect = async (name = 'linear', who = token) => {
    const one = await link(name, who), { code, iss } = await allows(one, {}, who), done = await ask(one, { code, iss }, 200, who);
    await setImmediate();
    assert.equal(done.connected, true, JSON.stringify(done));
    return done;
  };
  const save = (sources: object, status = 200) => call(token, 'POST', '/v1/sessions/display', { title: 'Waiting', content: DISPLAY, sources }, status);
  const shown = async () => (await call(token, 'GET', '/v1/bento')).widgets.find((one: { sources?: object }) => one.sources);
  const later = async (minutes: number) => { hub.read.length = 0; t.mock.timers.tick(minutes * 60_000); await made.alarm(); return hub.read.length; };
  return { ...made, call, hub, token, join, ask, source, link, allows, connect, save, shown, later, answers };
}
const open = (from = 'linear') => ({ open: { from, tool: 'search_threads', value: 'threads.length' } });

test('a person connects any service on its own page, and no answer, address or log has a token', async (t) => {
  const { hub, link, ask, source, allows, save, shown, later, stored, answers, join } = await services(t), said: unknown[] = [];
  for (const name of ['log', 'warn', 'error'] as const) t.mock.method(console, name, (...all: unknown[]) => { said.push(all); });
  const one = await link('linear', await join('Ben'));
  assert.deepEqual(await ask(one), { name: 'linear', url: LINEAR, company: 'Acme', by: 'Ben', sign: true });
  const { code, iss, at, query: { state, code_challenge, ...query } } = await allows(one);
  assert.equal(at.origin + at.pathname, 'https://mcp.linear.example/authorize');
  assert.equal(state, secretOf(one));
  assert.match(code_challenge, /^[\w-]{43}$/);
  assert.deepEqual(query, { response_type: 'code', client_id: 'app-1', redirect_uri: BACK, resource: LINEAR, code_challenge_method: 'S256', scope: 'read offline_access' }); // Not `write`.
  assert.deepEqual(hub.registered[0].redirect_uris, [BACK]);
  assert.equal((await ask(one, { code, iss })).connected, true);
  await ask(one, { code, iss }, 404); // The link works once.
  const { key } = await save(open());
  assert.deepEqual((await source()).sources, [{ name: 'linear', url: LINEAR, by: 'Ann', used_by: [key] }]);
  assert.equal((await shown()).display.tiles[0].value, '2');
  assert.equal(await later(6), 1);
  assert.match((await save({ open: { from: 'linear', tool: 'send_message', value: 'id' } }, 400)).error, /no tool send_message that is marked as read-only/);
  assert.doesNotMatch(JSON.stringify([answers, said, ...stored.values()]), /refresh-|key-\d|google-secret/);
});

test('Google needs the client of this server, and gives the emails that wait', async (t) => {
  const { hub, link, allows, ask, source, call, token, shown } = await services(t), one = await link('gmail'), { query: { state, code_challenge, ...query }, code, iss } = await allows(one);
  assert.deepEqual(query, { response_type: 'code', client_id: 'google-1', redirect_uri: BACK, resource: GMAIL, code_challenge_method: 'S256', scope: MAIL, access_type: 'offline', prompt: 'consent', hd: 'acme.example' });
  assert.equal(hub.registered.length, 0);
  assert.equal((await ask(one, { code, iss })).connected, true);
  const from = { from: 'gmail', tool: 'search_threads', arguments: { query: 'label:support is:unread' } }, save = (title = 'Support') => call(token, 'POST', '/v1/sessions/display', { title, content: { tiles: [{ label: 'Waiting', value: '{{open}}' }, { kind: 'list', label: 'Newest', rows: '{{mail}}' }] },
    sources: { open: { ...from, value: 'threads.length' }, mail: { ...from, value: 'threads', row: { title: 'messages.0.subject', detail: ['messages.0.sender', 'messages.0.date'], url: 'viewUrl' } } } });
  await save();
  assert.equal(hub.read.length, 1); // One call for both.
  const { tiles } = (await shown()).display;
  assert.equal(tiles[0].value, '2');
  assert.deepEqual(tiles[1].rows.map(({ title, detail, url }: Record<string, string>) => [title, detail, url]), [['Where is my order?', 'ana@juno.example · Dec 29', 'https://mail.google.com/29'], ['Refund', 'bo@juno.example · Dec 28', 'https://mail.google.com/28']]);
  hub.threads = {}; // Gmail leaves out a list with nothing in it.
  await save('Empty');
  const none = (await call(token, 'GET', '/v1/bento')).widgets.find(({ title }: { title: string }) => title === 'Empty').display.tiles;
  assert.equal(none[0].value, '0');
  assert.deepEqual(none[1].rows, []);
  // A person can leave the box of Google open.
  await source({ name: 'gmail', off: true });
  const next = await link('gmail'), some = await allows(next, { scope: 'openid' });
  assert.match((await ask(next, { code: some.code, iss })).wrong, /tick each box/);
  assert.deepEqual((await source()).sources, []);
});

test('the company renews the access by itself, once for everybody who waits', async (t) => {
  const { hub, connect, save, shown, later, source } = await services(t);
  await connect();
  await save(open());
  assert.equal(await later(6), 1);
  assert.equal(hub.renewals, 0); // The first token lasts an hour.
  hub.threads = { threads: [{}, {}, {}] };
  assert.equal(await later(60), 1);
  assert.equal((await shown()).display.tiles[0].value, '3'); // The renewal does not cost the read its answer.
  assert.equal(await later(61), 1); // Linear gave a new refresh token, and the company kept it.
  assert.equal(hub.renewals, 2);
  t.mock.timers.tick(61 * 60_000);
  await Promise.all([save(open()), save(open()), save(open())]);
  assert.equal(hub.renewals, 3);
  hub.keys.clear(); // The service ended the token before its hour.
  assert.equal(await later(6), 1);
  assert.equal(hub.renewals, 4);
  hub.down = true;
  await later(61);
  assert.doesNotMatch((await shown()).reason, /not connected/); // No answer is no end.
  Object.assign(hub, { down: false, busy: true });
  assert.equal(await later(20), 0);
  hub.busy = false;
  assert.equal(await later(6), 0); // It said to wait ten minutes.
  assert.equal(await later(6), 1);
  // A slow sign-in holds up no save, and the company keeps what it gives later.
  const timeout = AbortSignal.timeout.bind(AbortSignal), short = t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 15_000 ? 30 : ms)), before = hub.renewals;
  const alive = setInterval(() => {}, 1000); // The time limit alone does not keep Node running.
  let answers = () => {};
  hub.during = () => new Promise<void>((go) => { answers = go; });
  t.mock.timers.tick(61 * 60_000);
  assert.match((await save(open(), 503)).error, /did not answer/);
  clearInterval(alive);
  hub.during = undefined;
  answers();
  short.mock.restore();
  assert.ok(await later(6));
  assert.equal(hub.renewals, before + 1);
  // A person removes the source while the company renews it. It does not come back.
  hub.during = () => source({ name: 'linear', off: true });
  await later(61);
  hub.during = undefined;
  assert.deepEqual((await source()).sources, []);
});

test('a widget says when a service ended the access, and a new sign-in repairs it', async (t) => {
  const { hub, connect, save, shown, later } = await services(t);
  await connect('gmail');
  await save(open('gmail'));
  hub.live.clear();
  assert.equal(await later(61), 0);
  assert.match((await shown()).reason, /gmail is not connected any more\. Connect it again with connect_source/);
  await connect('gmail');
  assert.equal(await later(6), 1);
  assert.equal((await shown()).reason, undefined);
  build.SOURCES = null; // The operator took the client away.
  assert.equal(await later(61), 0);
});

test('the answer of a service counts once, for the person, the browser and the service of this try', async (t) => {
  const { hub, link, allows, ask, join, call, source, pair, token } = await services(t), one = await link(), ben = await join('Ben');
  assert.equal((await ask(one, { code: '4/x', iss: 'https://mcp.linear.example' })).connected, undefined); // Nobody went there.
  const { code, iss } = await allows(one);
  assert.equal((await ask(one, { code, iss }, 200, ben)).connected, undefined);
  assert.equal((await ask(one, { code, iss }, 200, await join('Ann'))).connected, undefined);
  await ask(one, { code, iss }, 403, await pair((await call(ben, 'POST', '/v1/device/invite', {})).link));
  assert.ok(hub.codes[code]); // The server did not even send it.
  // A service that sends the person on to another one gets no code of that one.
  for (const other of [undefined, 'https://accounts.google.com']) {
    const next = await allows(one);
    assert.match((await ask(one, { code: next.code, ...(other && { iss: other }) })).wrong, /Try again/);
    assert.ok(hub.codes[next.code]);
    assert.equal((await ask(one, { code: next.code, iss })).connected, undefined); // The try is used up.
  }
  // The code of another try is not for this one.
  const first = await allows(one), second = await allows(one);
  assert.match((await ask(one, { code: first.code, iss })).wrong, /Try again/);
  assert.ok(hub.codes[second.code]);
  assert.equal(hub.registered.length, 1); // One client for all tries of a link.
  const again = await allows(one), both = await Promise.all([ask(one, { code: again.code, iss }), ask(one, { code: again.code, iss })]);
  assert.equal(both.filter((answer) => answer.connected).length, 1);
  assert.equal((await source()).sources.length, 1);
  const last = await link(), late = await allows(last);
  t.mock.timers.tick(61 * 60_000);
  await ask(last, { code: late.code, iss }, 404);
  assert.ok(token);
});

test('a service with no way in, or one that says something wrong about it, takes a token', async (t) => {
  const { hub, link, ask, source, allows, join } = await services(t), plain = { name: 'linear', url: LINEAR, company: 'Acme' };
  for (const [about, way] of [
    [{ resource: 'https://mcp.other.example/mcp', authorization_servers: ['https://accounts.google.com'] }, { issuer: 'https://x.example' }],
    [{ authorization_servers: ['http://127.0.0.1'] }, {}], [{ authorization_servers: ['https://10.0.0.1'] }, {}], [{}, { issuer: 'https://mcp.other.example' }],
    [{}, { token_endpoint: 'https://metadata.internal/token' }], [{}, { authorization_endpoint: 'https://mcp.other.example/authorize', token_endpoint: 'https://mcp.other.example/token', registration_endpoint: 'https://mcp.other.example/register' }], [{}, { authorization_endpoint: 'javascript:alert(1)' }], [{}, { registration_endpoint: undefined }], [{}, { code_challenge_methods_supported: ['plain'] }],
  ] as [object, object][]) {
    Object.assign(hub, { about, way });
    assert.deepEqual(await ask(await link()), plain, JSON.stringify([about, way]));
  }
  Object.assign(hub, { about: {}, way: {}, takes: false });
  const one = await link();
  assert.match((await ask(one, { go: true })).wrong, /mcp\.linear\.example does not let Coconuts in yet\. Put a read-only token/);
  assert.equal((await ask(one)).sign, undefined);
  hub.down = true;
  const silent = await link();
  assert.deepEqual(await ask(silent), plain);
  Object.assign(hub, { down: false, takes: true, ill: true });
  assert.deepEqual(await ask(silent), plain);
  hub.ill = false;
  assert.equal((await ask(silent)).sign, true); // No answer is no word about the way in.
  // One names its reading access only at the sign-in.
  const scope = async (named: string[], all: string[]) => {
    Object.assign(hub, { about: { scopes_supported: named }, way: { scopes_supported: all } });
    return new URL((await ask(await link(), { go: true })).open).searchParams.get('scope');
  };
  assert.equal(await scope(['tasks:write', 'notes:read', 'admin'], ['tasks:read', 'tasks:write', 'billing:read', 'offline_access']), 'tasks:read notes:read offline_access');
  assert.equal(await scope(['read:work', 'write:work', 'read_write'], []), 'read:work');
  assert.equal(await scope(['offline', 'work:read', 'work:write', 'juno:mcp', 'transfers:request'], []), 'work:read juno:mcp offline');
  assert.equal(await scope(['openid'], ['openid', 'email', 'offline_access']), 'openid offline_access'); // Else nobody can renew it.
  assert.equal(await scope(['work:write'], ['offline_access']), null); // The service chooses.
  // A tenant of a shared host is not the service of another tenant.
  for (const [at, other, sign] of [['https://one.workers.example/mcp', 'https://other.workers.example', undefined], ['https://mcp.juno.example/mcp', 'https://auth.juno.example', true], ['https://mcp.juno.example/mcp', 'https://auth.notjuno.example', undefined],
    ['https://mcp.vercel.app/mcp', 'https://other.vercel.app', undefined], ['https://mcp.vercel.com/mcp', 'https://vercel.com', true], ['https://mcp.co.uk/mcp', 'https://auth.juno.co.uk', undefined], ['https://mcp.juno.co.uk/mcp', 'https://auth.juno.co.uk', true], ['https://mcp.com/mcp', 'https://auth.juno.com', undefined]] as const) {
    hub.other = { at, sign: other };
    assert.equal((await ask((await source({ name: 'other', url: at })).link)).sign, sign, other);
  }
  hub.other = undefined;
  // A token that a person gives does not wait for the look at the sign-in.
  const given = await link();
  hub.ill = true;
  hub.keys.add('first');
  assert.equal((await ask(given, { token: 'first' })).connected, true);
  hub.ill = false;
  await source({ name: 'linear', off: true });
  Object.assign(hub, { about: {}, way: {} });
  // An admin of the service allows no app. The person can still give a token.
  const last = await link(), { code, iss } = await allows(last), refused = (hub.shut = true, await ask(last, { code, iss }));
  assert.match(refused.wrong, /did not give Coconuts access\. Put a read-only token/);
  assert.equal(refused.sign, undefined);
  hub.shut = false;
  hub.keys.add('own');
  assert.equal((await ask(last, { token: 'own' })).connected, true);
  await source({ name: 'linear', off: true });
  // The service refuses on the way back, or when it gets the code.
  const sent = await link();
  await allows(sent);
  assert.equal((await ask(sent, { refused: true }, 200, await join('Ann'))).sign, true); // Only the browser that went there can say so.
  const back = await ask(sent, { refused: true });
  assert.match(back.wrong, /did not give Coconuts access\. Put a read-only token/);
  assert.equal(back.sign, undefined);
  const wrong = await link(), try2 = await allows(wrong);
  hub.refuses = true;
  assert.match((await ask(wrong, { code: try2.code, iss })).wrong, /did not give Coconuts access\. Put a read-only token/);
  const mail = await link('gmail'), sees = await allows(mail), no = await ask(mail, { code: sees.code, iss: sees.iss });
  assert.match(no.wrong, /Try again, or ask an admin/); // Google gives no token that a person can put here.
  assert.equal(no.sign, true);
  hub.refuses = false;
  const late = await link('gmail');
  build.SOURCES = null;
  assert.deepEqual(await ask(late), { name: 'gmail', url: GMAIL, company: 'Acme' });
  assert.deepEqual((await source()).sources, []);
  hub.annotations = { destructiveHint: false };
  hub.keys.add('mine');
  assert.match((await ask(await link(), { token: 'mine' })).wrong, /no tool that is marked as read-only/);
});

test('a server with no client at Google for an address gives no link for it, and says what works in its place', async (t) => {
  const { source, link } = await services(t), sheets = 'https://sheetsmcp.googleapis.com/mcp/v1', words = /no link for the person.*Google Apps Script.*webhook.*refresh_minutes/;
  assert.match((await source({ name: 'sheets', url: sheets }, 409)).error, words); // The client asks only for Gmail.
  assert.match(await link('gmail'), /#source\//);
  for (const none of [null, {}, { clients: {} }, { clients: { 'https://sign.example': { client_id: 'x', scopes: { [GMAIL]: MAIL } } } }]) {
    build.SOURCES = none;
    assert.match((await source({ name: 'gmail', url: GMAIL }, 409)).error, words);
    assert.match(await link(), /#source\//); // Any other service needs no client of this server.
    assert.match((await source({ name: 'own', url: 'https://mcp.googleapis.com.example/mcp' })).link, /#source\//);
  }
  assert.deepEqual((await source()).sources, []);
});

test('the company keeps the access to a service only while the source and its person are there', async (t) => {
  const { hub, connect, join, link, allows, ask, source, call, forget } = await services(t), ben = await join('Ben');
  const sources = async () => (await source()).sources.map(({ by }: { by: string }) => by);
  await connect('linear', ben);
  assert.equal((await ask(await link())).replaces, 'Ben');
  await connect();
  assert.deepEqual(await sources(), ['Ann']);
  await source({ name: 'linear', off: true }, 200, ben);
  assert.deepEqual(await sources(), []);
  await connect('linear', ben);
  assert.deepEqual((await call(ben, 'GET', '/v1/account')).sources, ['linear']);
  await forget(ben);
  assert.deepEqual(await sources(), []);
  // A person who signs out before the answer of the service leaves nothing.
  const dan = await join('Dan'), one = await link('linear', dan), { code, iss } = await allows(one, {}, dan);
  await Promise.all([ask(one, { code, iss }, 401, dan), call(dan, 'DELETE', '/v1/device')]).catch(() => undefined);
  assert.deepEqual(await sources(), []);
  assert.ok(hub);
});

test('a step of a path picks the entry of a list by a field', async () => {
  const { found } = await import('../connector/sources'), real = globalThis.fetch;
  const answer = { labels: [null, { id: 1, n: 5 }, { id: 'a=b', n: 6 }, { id: 'a=b', n: 7 }], 'x=1': { n: 8 }, values: [['A', 'B'], ['C']] };
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    const { id, method } = JSON.parse(String(init.body));
    return Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'get', annotations: { readOnlyHint: true } }] } : { structuredContent: answer } });
  }) as typeof fetch;
  try {
    const server = { url: 'https://mcp.example.com/', token: 'x', by: 'a' }, paths = ['labels.id=1.n', 'labels.id=a=b.n', 'x=1.n', 'values.0.0', 'values.1.0', 'labels.id=2.n', 'labels.other=1.n', 'values.0=A'];
    const all = paths.map((value) => ({ from: 'hub', url: server.url, tool: 'get', arguments: {}, value }));
    const values = await found(all, { hub: server }, async (_, { url }) => ({ url, token: 'x' }));
    assert.deepEqual(all.map((one) => { const value = values.get(one); return value instanceof Error ? 'no' : value; }), [5, 6, 8, 'A', 'C', 'no', 'no', 'no']);
  } finally { globalThis.fetch = real; }
});

// A company of Ann whose server has a bot and a browser. `open`: a person opens a link of the bot in a chat, and the answer
// is what the bot says. `telegram.wrong`: what Telegram answers in place of taking the pictures. `telegram.lost`: the calls
// whose answer does not arrive. `screens.meanwhile`: what happens while the server draws and while Telegram takes them.
async function chatting(t: { after(work: () => void): void; mock: typeof test.mock }) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 29, 12) }); // 07:00 in New York.
  Object.assign(globalThis, { MCP: { versions: [], hosted: { hello: {}, tools: [] } } }); // The build sets it.
  const { Company, newRoute } = await import('../connector/company');
  const { Vault } = await import('../connector/access');
  const { connector } = await import('../connector/worker');
  const telegram = { hook: '', got: [] as { chat: string; words: string; pictures: number }[], lost: undefined as RegExp | undefined, wrong: undefined as { error_code: number; description: string; parameters?: object } | undefined };
  const drawn: { id: string; title: string; html?: string; display?: { tiles: { value: string }[] } }[][] = [];
  const real = globalThis.fetch, pictures = Company.pictures, screens = { count: 2, broken: false, meanwhile: async () => {} };
  Company.pictures = async () => ({ draw: async (_browser, widgets) => {
    await screens.meanwhile();
    if (screens.broken) throw new Error('The browser is gone.');
    drawn.push(widgets as never);
    return Array.from({ length: screens.count }, () => new ArrayBuffer(8));
  } });
  globalThis.fetch = (async (input: string | URL, init: RequestInit) => {
    const [, method] = /^https:\/\/api\.telegram\.org\/bot1:token\/(\w+)$/.exec(String(input))!, form = init.body as FormData;
    if (method === 'getMe') return Response.json({ ok: true, result: { username: 'widgets_bot' } });
    if (method === 'getWebhookInfo') return Response.json({ ok: true, result: { url: telegram.hook } });
    if (method === 'setWebhook') telegram.hook = JSON.parse(String(init.body)).url;
    else if (telegram.wrong) return Response.json({ ok: false, ...telegram.wrong }, { status: telegram.wrong.error_code });
    else if (method !== 'sendChatAction') {
      await screens.meanwhile();
      telegram.got.push({ chat: String(form.get('chat_id')), words: String(form.get('caption') ?? JSON.parse(String(form.get('media')))[0].caption), pictures: [...form.keys()].filter((name) => /^photo/.test(name)).length });
    }
    if (telegram.lost?.test(method)) throw new Error('The answer did not arrive.');
    return Response.json({ ok: true, result: true });
  }) as typeof fetch;
  Object.assign(env, { TELEGRAM_BOT_TOKEN: '1:token', BROWSER: { quickAction: async () => new Response() } });
  t.after(() => { globalThis.fetch = real; Company.pictures = pictures; Object.assign(env, { TELEGRAM_BOT_TOKEN: undefined, BROWSER: undefined }); });
  const made = await duo(newRoute(new Vault(env.MCP_KEY)));
  const hosted = { ...env, COMPANIES: { idFromName: (name: string) => name, get: () => ({ fetch: made.fetch }) }, MCP_LIMIT: { limit: async () => ({ success: true }) } };
  const write = async (text: string, chat: object, url = telegram.hook) => (await connector(new Request(url, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ update_id: 1, message: { text, chat } }) }), hosted as never))!;
  const open = async (link: string, chat: object = { id: 77, type: 'private', first_name: 'Ann' }) => {
    const [, code] = /^https:\/\/t\.me\/widgets_bot\?start(?:group)?=([\w-]{64})$/.exec(link)!;
    return (await (await write('/start ' + code, chat)).json()).text as string;
  };
  const pictured = (body: object = {}, status = 200, who = made.token) => made.call(who, 'POST', '/v1/sessions/send_widgets', body, status);
  await made.call(made.token, 'POST', '/v1/sessions/display', { title: 'Orders', content: DISPLAY, data: { open: 3 } });
  return { ...made, telegram, drawn, screens, write, open, pictured, pass: (minutes: number) => t.mock.timers.tick(minutes * 60_000),
    on: (more = {}) => pictured({ times: ['17:30', '09:00', '09:00'], time_zone: 'America/New_York', ...more }) };
}

test('a person turns the pictures of their widgets on for a chat, and off again', async (t) => {
  const { call, token, join, alarm, pass, telegram, drawn, write, open, pictured, on } = await chatting(t);
  assert.deepEqual(await pictured(), { times: [] });
  const made = await on();
  assert.deepEqual([made.times, made.time_zone, made.chat, made.next], [['09:00', '17:30'], 'America/New_York', null, null]);
  assert.equal(await alarm(), false); // Nobody chose a chat, so nothing waits.
  assert.match(await open(made.link), /Ann.*Acme.*09:00.*17:30.*America\/New_York/s);
  // The first pictures come at once, and the next at the times of the person.
  await alarm();
  assert.deepEqual(telegram.got, [{ chat: '77', words: "Ann's widgets · Acme", pictures: 2 }]);
  assert.deepEqual(drawn[0].map((one) => [one.title, one.display!.tiles[0].value]), [['Orders', '3']]); // A widget with no answer is no picture.
  assert.deepEqual([(await pictured()).chat, (await pictured()).next], ['Ann', '2026-12-29T14:00:00.000Z']);
  pass(119);
  assert.equal(await alarm(), false);
  pass(1);
  await alarm();
  assert.equal(telegram.got.length, 2);
  assert.equal((await pictured()).next, '2026-12-29T22:30:00.000Z');
  // A link works once and for one hour, and the other of the two ends with it.
  for (const link of [made.link, made.group_link]) assert.doesNotMatch(await open(link, { id: 78, type: 'group', title: 'Team' }), /Ann|Acme/);
  const late = await on({ times: ['12:00'] });
  assert.deepEqual([late.chat, late.next], ['Ann', '2026-12-29T17:00:00.000Z']); // New times keep the chat.
  pass(61);
  assert.doesNotMatch(await open(late.group_link), /Ann|Acme/);
  assert.match(await open((await on({ times: ['12:00'], time_zone: undefined })).group_link, { id: -5, type: 'supergroup', title: 'Team' }), /12:00/);
  assert.equal((await pictured()).chat, 'Team');
  // Each person has one chat, and only their own.
  const ben = await join('Ben');
  assert.deepEqual(await pictured({}, 200, ben), { times: [] });
  assert.equal((await call(ben, 'GET', '/v1/team/rooms')).rooms[0].chats, true);
  assert.deepEqual(await pictured({ times: [] }), { times: [] });
  pass(24 * 60);
  await alarm();
  assert.equal(telegram.got.length, 2);
  // The bot answers a start in a private chat, and nothing else.
  assert.match((await (await write('/start', { id: 9, type: 'private' })).json()).text, /widgets/);
  for (const [text, type] of [['Hello', 'private'], ['/start', 'group'], ['/stop', 'private']]) assert.deepEqual(await (await write(text, { id: 9, type })).json(), {});
  assert.doesNotMatch((await (await write('/start ' + 'A'.repeat(64), { id: 9, type: 'private' })).json()).text, /Acme/);
  assert.equal((await write('/start', { id: 9, type: 'private' }, telegram.hook + '0')).status, 404);
  for (const body of [{ times: ['9:00'], time_zone: 'UTC' }, { times: '09:00', time_zone: 'UTC' }, { times: ['09:00'] }, { times: ['09:00'], time_zone: 'Mars/Base' }, { time_zone: 'UTC' },
    { times: Array.from({ length: 25 }, (_, i) => `09:${i + 10}`), time_zone: 'UTC' }, { times: [], chat: 5 }]) await pictured(body, 400);
});

test('a chat that refuses the pictures is let go, and another failure is tried again', async (t) => {
  const { token, call, alarm, pass, telegram, screens, open, pictured, on } = await chatting(t);
  const start = async (id = 77) => { await open((await on()).link, { id, type: 'private', first_name: 'Ann' }); await alarm(); return pictured(); };
  screens.broken = true;
  let now = await start();
  assert.deepEqual([now.chat, now.next], ['Ann', '2026-12-29T12:05:00.000Z']);
  assert.ok(now.problem);
  screens.broken = false;
  telegram.wrong = { error_code: 500, description: 'Internal Server Error' };
  for (const next of ['2026-12-29T12:10:00.000Z', '2026-12-29T14:00:00.000Z']) { pass(5); await alarm(); assert.equal((await pictured()).next, next); }
  assert.match((await pictured()).problem, /Internal Server Error/);
  telegram.wrong = undefined;
  pass(110);
  await alarm();
  now = await pictured();
  assert.deepEqual([now.problem, now.next, telegram.got.length], [undefined, '2026-12-29T22:30:00.000Z', 1]);
  // Each of the times has its own tries, also when the next one comes before the tries of the last one end.
  telegram.wrong = { error_code: 500, description: 'Internal Server Error' };
  await on({ times: ['09:01', '09:02'] });
  for (const [minutes, next] of [[1, '2026-12-29T14:02'], [1, '2026-12-29T14:07'], [5, '2026-12-29T14:12'], [5, '2026-12-30T14:01']] as const) { pass(minutes); await alarm(); assert.equal((await pictured()).next, next + ':00.000Z'); }
  // A group that became a supergroup has a new number.
  telegram.wrong = { error_code: 400, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: -100 } };
  await start(-5);
  telegram.wrong = undefined;
  await alarm();
  assert.deepEqual(telegram.got.at(-1)!.chat, '-100');
  // The person blocked the bot. The times stay for the next chat.
  telegram.wrong = { error_code: 403, description: 'Forbidden: bot was blocked by the user' };
  now = await start();
  assert.deepEqual([now.times, now.chat, now.next], [['09:00', '17:30'], null, null]);
  assert.match(now.problem, /blocked/);
  telegram.wrong = undefined;
  assert.equal(await alarm(), false);
  assert.equal((await start()).problem, undefined);
  // Nothing goes to the chat of a person who left.
  const sent = telegram.got.length;
  await call(token, 'DELETE', '/v1/device');
  pass(24 * 60);
  await alarm();
  assert.equal(telegram.got.length, sent);
});

test('the pictures of a chat go out once, also when the server stops or Telegram does not answer', async (t) => {
  const { alarm, pass, telegram, screens, open, pictured, on } = await chatting(t);
  const nexts: string[] = [];
  screens.meanwhile = async () => { nexts.push((await pictured()).next); };
  await open((await on()).link);
  await alarm();
  // If the server stops while it draws, it tries again. When Telegram can have the pictures, it does not.
  assert.deepEqual([nexts, telegram.got.length], [['2026-12-29T12:05:00.000Z', '2026-12-29T14:00:00.000Z'], 1]);
  screens.meanwhile = async () => {};
  // Telegram is down before it can have the pictures.
  telegram.lost = /sendChatAction/;
  pass(120);
  await alarm();
  assert.deepEqual([telegram.got.length, (await pictured()).next], [1, '2026-12-29T14:05:00.000Z']);
  telegram.lost = undefined;
  pass(5);
  await alarm();
  assert.deepEqual([telegram.got.length, (await pictured()).problem], [2, undefined]);
  // It takes them, and its answer does not arrive.
  telegram.lost = /sendMediaGroup/;
  pass(505);
  await alarm();
  let now = await pictured();
  assert.deepEqual([telegram.got.length, now.next], [3, '2026-12-30T14:00:00.000Z']);
  assert.match(now.problem, /may not have arrived/);
  telegram.lost = undefined;
  // It takes the first album and not the second.
  screens.count = 12;
  screens.meanwhile = async () => { if (screens.count > 12) telegram.wrong = { error_code: 400, description: 'Bad Request' }; else screens.count++; };
  pass(930);
  await alarm();
  now = await pictured();
  assert.deepEqual([telegram.got.length, telegram.got.at(-1)!.pictures, now.next], [4, 10, '2026-12-30T22:30:00.000Z']);
  assert.match(now.problem, /only the first 10/);
  telegram.wrong = undefined;
  // The person turns it off while the server draws.
  screens.meanwhile = async () => { await pictured({ times: [] }); };
  pass(510);
  await alarm();
  assert.deepEqual([telegram.got.length, await pictured()], [4, { times: [] }]);
});

test('the pictures of two people go out one after the other', async (t) => {
  const { call, token, join, alarm, telegram, open, pictured } = await chatting(t), ben = await join('Ben');
  await call(ben, 'POST', '/v1/sessions/display', { title: 'Risks', content: DISPLAY, data: { open: 1 } });
  for (const [id, who] of [[77, token], [78, ben]] as const) await open((await pictured({ times: ['09:00'], time_zone: 'UTC' }, 200, who)).link, { id, type: 'private', first_name: 'Me' });
  for (const chats of [['77'], ['77', '78'], ['77', '78']]) { await alarm(); assert.deepEqual(telegram.got.map((one) => one.chat), chats); }
});

test('the pictures have no mail address and no account number', async (t) => {
  const { call, token, alarm, drawn, open, on } = await chatting(t);
  const kept = '<style>p { z-index: 2147483647 }</style><img src="data:image/png;base64,A1234567+/9876543210="><path d="M0.12345678901 2"/>';
  const { key } = await call(token, 'POST', '/v1/sessions/display', { title: 'Mail of ben@acme.example', content: `${kept}<style>p::before { content: "ben@acme.example" }</style><p title="4455667788">From {{who}}</p>`, data: { who: 'mia@globex.example, AB1234567' } });
  await open((await on()).link);
  await alarm();
  const page = drawn[0].find((one) => one.id === key)!;
  assert.deepEqual([page.title, page.html], ['Mail of [hidden]', `${kept}<style>p::before { content: "[hidden]" }</style><p title="[hidden]">From [hidden], [hidden]</p>`]);
  assert.doesNotMatch(JSON.stringify(drawn), /ben@|globex|4455667788|AB1234567/);
});

test('a server with no bot has no pictures', async (t) => {
  const { call, token, pictured } = await chatting(t);
  for (const missing of ['TELEGRAM_BOT_TOKEN', 'BROWSER'] as const) {
    const kept = (env as Record<string, unknown>)[missing];
    Object.assign(env, { [missing]: undefined });
    assert.equal((await call(token, 'GET', '/v1/team/rooms')).rooms[0].chats, undefined);
    assert.match((await pictured({ times: ['09:00'], time_zone: 'UTC' }, 409)).error, /no Telegram bot/);
    Object.assign(env, { [missing]: kept });
  }
  assert.equal((await call(token, 'GET', '/v1/team/rooms')).rooms[0].chats, true);
});
