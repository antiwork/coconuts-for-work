import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { parseSetup } from '../lib/tunnel';
import { serve } from '../service/host';

const PORT = 8795;
process.env.EXPO_PUBLIC_COCONUTS_WEB = `http://127.0.0.1:${PORT}`;
process.env.EXPO_PUBLIC_COCONUTS_RELAY = 'https://relay.example.com';
// The build gives the list of the MCP tools (scripts/connect.py). No request of this test reads it.
(globalThis as Record<string, unknown>).MCP = { versions: [], mac: {}, hosted: {} };

// The company service under Node.js alone (docs/company.md): the same routes as the hosted server, with the records
// in one file of the folder.
test('a company under Node.js keeps its widgets in its folder when the service starts again', async () => {
  const data = mkdtempSync(join(tmpdir(), 'coconuts-host-'));
  const start = () => serve({ data, port: PORT });
  let service = await start();
  try {
    const send = async (path: string, token?: string, body?: object, status = 200) => {
      const answer = await fetch(service.address + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      assert.equal(answer.status, status, `${path}: ${await answer.clone().text()}`);
      return answer.json();
    };
    assert.deepEqual(await send('/health'), { ok: true });
    const { token, route } = await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name: 'Computer of Hal' });
    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
    const { key } = await send(`/company/${route}/v1/sessions/display`, token, { title: 'Open orders', content, data: { open: 37 } });
    await send(`/company/${route}/v1/bento`, 'x'.repeat(43), undefined, 401);

    assert.deepEqual(readdirSync(data).filter((name) => !name.includes('sqlite3-')).sort(), ['companies.sqlite3', 'key']);
    for (const name of ['companies.sqlite3', 'key']) assert.equal(statSync(join(data, name)).mode & 0o777, 0o600);
    // The file holds the records locked: neither the name of the company nor the title of a widget is in it.
    const stored = readFileSync(join(data, 'companies.sqlite3')).toString('latin1');
    assert.ok(!stored.includes('Globex') && !stored.includes('Open orders'));

    await service.close();
    await assert.rejects(fetch(service.address + '/health'));
    service = await start();
    const list = await send(`/company/${route}/v1/bento`, token);
    assert.equal(list.name, 'Globex');
    const widget = list.widgets.find((one: { id: string }) => one.id === key);
    assert.deepEqual([widget.title, widget.display.tiles[0].value], ['Open orders', '37']);
  } finally {
    await service.close();
    await assert.rejects(fetch(service.address + '/health')); // No later test gets this connection.
    rmSync(data, { recursive: true, force: true });
  }
});

test('the operator reads how many companies a person used in the last 7 days, and nothing else of them', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const data = mkdtempSync(join(tmpdir(), 'coconuts-host-')), secrets: Record<string, string | undefined> = { COUNT_KEY: 'count' };
  let service = await serve({ data, port: PORT, secrets });
  try {
    const send = async (path: string, token?: string, body?: object, agent = 'node') => {
      const answer = await fetch(service.address + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'User-Agent': agent, ...(token && { Authorization: 'Bearer ' + token }) } });
      return { status: answer.status, body: await answer.json() };
    };
    const stop = async () => { await service.close(); await assert.rejects(fetch(service.address + '/health')); };
    const count = async () => (await send('/company/active', 'count')).body;
    const start = async (device_name: string) => {
      const { token, route } = (await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name })).body;
      return { token, route, at: `/company/${route}/v1` };
    };
    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] }, widget = { title: 'Open orders', content, data: { open: 37 } };
    assert.equal((await send('/company/active')).status, 401);
    assert.equal((await send('/company/active', 'wrong')).status, 401);
    assert.deepEqual(await count(), { active: 0 });

    // A browser on a computer, a list that a phone or its Home Screen reads by itself and new numbers from a webhook do not count.
    const web = await start('Coconuts on the web'), phone = await start('Coconuts on iPhone');
    const { key } = (await send(web.at + '/sessions/display', web.token, widget)).body;
    await send(`${web.at}/sessions/${key}`, web.token);
    await send(phone.at + '/bento', phone.token);
    const { key: home } = (await send(phone.at + '/device/widget-key', phone.token, {})).body;
    const read = (seen = '') => fetch(service.address + phone.at + '/home-screen', { headers: { 'User-Agent': 'Coconuts on iPhone', Authorization: 'Widget ' + home, 'If-None-Match': seen } });
    const first = await read();
    assert.deepEqual([(await first.json()).widgets.length, (await read(first.headers.get('etag')!)).status], [4, 304]);
    const { url } = (await send(web.at + '/sessions/webhook', web.token, { key })).body;
    assert.equal((await send(new URL(url).pathname, undefined, { open: 38 })).status, 200);
    assert.deepEqual(await count(), { active: 0 });

    // A phone counts once, with the app or in its browser.
    for (let i = 0; i < 2; i++) assert.equal((await send(phone.at + '/sessions/finance', phone.token)).status, 200);
    assert.deepEqual(await count(), { active: 1 });
    await send(`${web.at}/sessions/${key}`, web.token, undefined, 'Mozilla/5.0 (Linux; Android 16) Mobile');
    assert.deepEqual(await count(), { active: 2 });

    // After 7 days they leave. An agent counts when it changes a widget, and not when it answers a refresh on a schedule.
    t.mock.timers.tick(7 * 86_400_000);
    assert.deepEqual(await count(), { active: 0 });
    const { link } = (await send(web.at + '/device/invite', web.token, {})).body;
    const code = Buffer.from(parseSetup(link)!.secret).toString('base64url');
    const { token: agent } = (await send(web.at + '/pair', undefined, { code, device_name: 'Claude Code' })).body;
    await send(web.at + '/sessions/display', web.token, { key, refresh_minutes: 60 });
    t.mock.timers.tick(3_600_000);
    const { id } = (await send(web.at + '/sessions/next', agent, {})).body;
    assert.equal((await send(web.at + '/sessions/display', agent, { key, content, data: { open: 39 } })).status, 200);
    assert.equal((await send(web.at + '/sessions/answer', agent, { id, text: 'Done.' })).status, 200);
    assert.deepEqual(await count(), { active: 0 });
    assert.equal((await send(web.at + '/sessions/display', agent, { ...widget, title: 'Late orders' })).status, 200);
    assert.deepEqual(await count(), { active: 1 });

    // The operator leaves out its own companies, and with no key there is no count.
    await stop();
    service = await serve({ data, port: PORT, secrets: { ...secrets, UNCOUNTED: `github:1 ${phone.route}` } });
    await send(phone.at + '/sessions/finance', phone.token);
    assert.deepEqual(await count(), { active: 1 });
    await stop();
    service = await serve({ data, port: PORT });
    assert.equal((await send('/company/active', 'count')).status, 404);
  } finally {
    await service.close();
    await assert.rejects(fetch(service.address + '/health')); // No later test gets this connection.
    rmSync(data, { recursive: true, force: true });
  }
});

test('the operator reads for each starting week how many companies still open a widget on a phone in their fourth week', async (t) => {
  const week = 7 * 86_400_000, first = Date.UTC(2027, 0, 18); // A Monday.
  t.mock.timers.enable({ apis: ['Date'], now: first + 6 * 86_400_000 }); // Its Sunday.
  const data = mkdtempSync(join(tmpdir(), 'coconuts-host-')), secrets: Record<string, string | undefined> = { COUNT_KEY: 'count' };
  await assert.rejects(fetch(`http://127.0.0.1:${PORT}/health`)); // Drops the connection of the last server.
  let service = await serve({ data, port: PORT, secrets });
  try {
    const send = async (path: string, token?: string, body?: object, method = body ? 'POST' : 'GET') => {
      const answer = await fetch(service.address + path, { method, body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      return { status: answer.status, body: await answer.json() };
    };
    const count = async () => (await send('/company/weeks', 'count')).body.weeks;
    const restart = async (next: typeof secrets) => {
      await service.close();
      await assert.rejects(fetch(service.address + '/health'));
      service = await serve({ data, port: PORT, secrets: next });
    };
    const start = async (device_name = 'Coconuts on iPhone') => {
      const { token, route } = (await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name })).body;
      const at = `/company/${route}/v1`;
      return { token, route, at, open: async () => assert.equal((await send(at + '/sessions/finance', token)).status, 200) };
    };
    assert.equal((await send('/company/weeks')).status, 401);
    assert.equal((await send('/company/weeks', 'wrong')).status, 401);
    assert.deepEqual(await count(), []);

    // Four companies start in one week, and one in the next. All count from their first device on.
    const back = await start(), gone = await start(), agent = await start(), left = await start();
    await back.open();
    await gone.open();
    t.mock.timers.setTime(first + week);
    const later = await start();
    const early = [{ week: '2027-01-18', started: 4, fourth_week: null }, { week: '2027-01-25', started: 1, fourth_week: null }];
    assert.deepEqual(await count(), early);

    // `gone` comes back only in its third week. The last device of `left` leaves, and the company still counts as started.
    t.mock.timers.setTime(first + 3 * week - 1);
    await gone.open();
    assert.deepEqual((await send(left.at + '/device', left.token, {}, 'DELETE')).body, { left: true });

    // In the fourth week `back` opens a widget twice. A changed widget is no opened one, although it makes a company active.
    t.mock.timers.setTime(first + 3 * week);
    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
    const { link } = (await send(agent.at + '/device/invite', agent.token, {})).body;
    const code = Buffer.from(parseSetup(link)!.secret).toString('base64url');
    const { token } = (await send(agent.at + '/pair', undefined, { code, device_name: 'Claude Code' })).body;
    assert.equal((await send(agent.at + '/sessions/display', token, { title: 'Open orders', content, data: { open: 37 } })).status, 200);
    await send(agent.at + '/bento', agent.token);
    assert.deepEqual((await send('/company/active', 'count')).body, { active: 2 }); // `gone` was here less than 7 days ago.
    await back.open();
    await back.open();
    assert.deepEqual(await count(), early); // The week is not over.
    t.mock.timers.setTime(first + 4 * week);
    await gone.open(); // Too late: its fifth week.
    await later.open(); // Its fourth week.
    assert.deepEqual(await count(), [{ week: '2027-01-18', started: 4, fourth_week: 1 }, early[1]]);

    // The list stays when the service starts again. A company that the operator leaves out later takes itself out.
    await restart({ ...secrets, UNCOUNTED: gone.route });
    await send(gone.at + '/bento', gone.token);
    t.mock.timers.setTime(first + 5 * week);
    assert.deepEqual(await count(), [{ week: '2027-01-18', started: 3, fourth_week: 1 }, { week: '2027-01-25', started: 1, fourth_week: 1 }]);

    // What did not arrive in the list comes with the next request of a device, although the service started again since.
    await service.close();
    await assert.rejects(fetch(service.address + '/health'));
    const file = new DatabaseSync(join(data, 'companies.sqlite3'));
    assert.equal(file.prepare("DELETE FROM records WHERE name = '~weeks'").run().changes, 1);
    file.close();
    service = await serve({ data, port: PORT, secrets });
    assert.deepEqual(await count(), []);
    for (const one of [back, later]) await send(one.at + '/bento', one.token);
    assert.deepEqual(await count(), [{ week: '2027-01-18', started: 1, fourth_week: 1 }, { week: '2027-01-25', started: 1, fourth_week: 1 }]);

    // Each company leaves the list 26 weeks after the week it started in, and does not come back into it.
    t.mock.timers.setTime(first + 26 * week);
    await back.open();
    assert.deepEqual(await count(), [{ week: '2027-01-25', started: 1, fourth_week: 1 }]);
    t.mock.timers.setTime(first + 27 * week);
    assert.deepEqual(await count(), []);

    // With no key there is no count, and a company that starts then is in none.
    await restart({});
    assert.equal((await send('/company/weeks', 'count')).status, 404);
    const quiet = await start();
    await restart(secrets);
    await quiet.open();
    assert.deepEqual(await count(), []);
  } finally {
    await service.close();
    await assert.rejects(fetch(service.address + '/health')); // No later test gets this connection.
    rmSync(data, { recursive: true, force: true });
  }
});

test('a login and a password open the one demo company, until the operator changes the password', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const hash = (password: string) => createHash('sha256').update(password).digest('hex');
  const data = mkdtempSync(join(tmpdir(), 'coconuts-host-')), secrets = { COUNT_KEY: 'count', DEMO_PASSWORD_HASH: hash('sample data 1') };
  let service = await serve({ data, port: PORT });
  try {
    const stop = async () => { await service.close(); await assert.rejects(fetch(service.address + '/health')); };
    const send = async (path: string, token?: string, body?: object) => {
      const answer = await fetch(service.address + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      return { status: answer.status, body: await answer.json() };
    };
    const enter = (login: string, password: string, Origin = service.address) => fetch(service.address + '/signin/demo',
      { method: 'POST', redirect: 'manual', headers: { Origin }, body: new URLSearchParams({ login, password }) });
    // The browser of that answer pairs, once.
    const pair = async (answer: Response) => {
      assert.equal(answer.status, 302);
      assert.equal(answer.headers.get('location'), service.address + '/#signed/demo');
      const { route, token } = await (await fetch(service.address + '/signin/demo/pair', { method: 'POST', body: '{"device_name":"Coconuts on the web"}',
        headers: { 'Content-Type': 'application/json', Origin: service.address, Cookie: answer.headers.get('set-cookie')!.split(';')[0] } })).json() as { route: string; token: string };
      return { token, at: `/company/${route}/v1` };
    };

    assert.equal((await fetch(service.address + '/signin/demo')).status, 404); // Without the secret there is no such sign-in.
    assert.equal((await enter('demo', '')).status, 404);
    await stop();
    service = await serve({ data, port: PORT, secrets });
    const form = await fetch(service.address + '/signin/demo');
    assert.deepEqual([form.status, form.headers.get('referrer-policy')], [200, 'same-origin']);
    assert.equal((await enter('demo', 'wrong')).status, 403);
    assert.equal((await enter('demo', secrets.DEMO_PASSWORD_HASH)).status, 403);
    assert.equal((await enter('admin', 'sample data 1')).status, 403);
    assert.equal((await enter('demo', 'sample data 1', 'https://evil.example')).status, 403);

    const first = await pair(await enter('demo', 'sample data 1')), second = await pair(await enter('Demo ', 'sample data 1'));
    assert.equal(first.at, second.at);
    const list = (await send(first.at + '/bento', first.token)).body;
    assert.deepEqual([list.name, list.widgets.length], ['Demo company', 4]);
    assert.equal((await send(first.at + '/sessions/finance', first.token)).status, 200);
    assert.deepEqual((await send('/company/active', 'count')).body, { active: 0 }); // A reviewer is no active company.
    assert.deepEqual((await send('/company/weeks', 'count')).body, { weeks: [] });

    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
    const { key } = (await send(first.at + '/sessions/display', first.token, { title: 'Open orders', content, data: { open: 37 } })).body;

    // The same password still opens it after an hour. A new one ends the old sign-ins and keeps the data.
    t.mock.timers.tick(61 * 60_000);
    for (let i = 0; i < 2; i++) assert.equal((await send(first.at + '/bento', first.token)).status, 200);
    await stop();
    service = await serve({ data, port: PORT, secrets: { ...secrets, DEMO_PASSWORD_HASH: hash('sample data 2') } });
    t.mock.timers.tick(61 * 60_000);
    let status = 200;
    for (let i = 0; i < 20 && status === 200; i++) ({ status } = await send(first.at + '/bento', first.token));
    assert.equal(status, 401);
    assert.equal((await enter('demo', 'sample data 1')).status, 403);
    const third = await pair(await enter('demo', 'sample data 2'));
    assert.equal((await send(`${third.at}/sessions/${key}`, third.token)).body.title, 'Open orders');

    // The last device that leaves does not erase the sample data.
    const gone = await fetch(service.address + third.at + '/device', { method: 'DELETE', body: '{}',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + third.token } });
    assert.deepEqual(await gone.json(), { left: true });
    const fourth = await pair(await enter('demo', 'sample data 2'));
    assert.equal((await send(`${fourth.at}/sessions/${key}`, fourth.token)).body.title, 'Open orders');
  } finally {
    await service.close();
    rmSync(data, { recursive: true, force: true });
  }
});

test('the token that proves who runs this server is served only when the operator set it', async () => {
  const data = mkdtempSync(join(tmpdir(), 'coconuts-host-'));
  await assert.rejects(fetch(`http://127.0.0.1:${PORT}/health`)); // Drops the connection of the last server.
  let service = await serve({ data, port: PORT });
  try {
    const read = () => fetch(service.address + '/.well-known/openai-apps-challenge');
    assert.equal((await read()).status, 404);
    await service.close();
    await assert.rejects(fetch(service.address + '/health'));
    service = await serve({ data, port: PORT, secrets: { OPENAI_APPS_CHALLENGE: 'a-token' } });
    const answer = await read();
    assert.deepEqual([answer.status, answer.headers.get('content-type'), await answer.text()], [200, 'text/plain', 'a-token']);
  } finally {
    await service.close();
    rmSync(data, { recursive: true, force: true });
  }
});
