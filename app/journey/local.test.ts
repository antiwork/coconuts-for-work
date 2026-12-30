import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { site, startScratch, stopScratch } from './scratch';

// A minute of a schedule is 6 seconds here: for the scratch company, and for the job that waits (a second of 100 ms).
process.env.SCRATCH_MINUTE_MS = '6000';

function createInterfaceOf(child: { stdout: NodeJS.ReadableStream | null }) {
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  return async () => String((await lines.next()).value);
}

// A company on a person's own computer (docs/company.md): its data is in the folder that they name, and nowhere else.
test('a company on this computer keeps its widgets in its folder when the service starts again', { timeout: 600_000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'coconuts-local-'));
  const start = () => startScratch(['--data', data]);
  let service = await start();
  try {
    const send = async (path: string, token?: string, body?: object) => {
      const answer = await fetch(site + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      assert.equal(answer.status, 200, `${path}: ${await answer.clone().text()}`);
      return answer.json();
    };
    const { token, route } = await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name: 'Computer of Hal' });
    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
    const { key } = await send(`/company/${route}/v1/sessions/display`, token, { title: 'Open orders', content, data: { open: 37 } });
    // Under Node.js alone the companies are one file. A local Worker keeps one file for each.
    if (process.env.SCRATCH_SERVICE === 'node') assert.ok(existsSync(join(data, 'company/companies.sqlite3')) && !existsSync(join(data, 'relay')));
    else assert.equal(readdirSync(join(data, 'relay/v3/do')).filter((name) => name.endsWith('-Company')).length, 1);

    await stopScratch(service);
    await assert.rejects(fetch(site + '/health'));
    service = await start();
    const list = await send(`/company/${route}/v1/bento`, token);
    assert.equal(list.name, 'Globex');
    const widget = list.widgets.find((one: { id: string }) => one.id === key);
    assert.deepEqual([widget.title, widget.display.tiles[0].value], ['Open orders', '37']);
  } finally {
    await stopScratch(service);
    rmSync(data, { recursive: true, force: true });
  }
});

// Claude Code as the job starts it: it writes down how it was started, then takes the refresh through the server of
// this computer, as the prompt asks.
const CLAUDE = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const home = process.env.HOME, kept = home + '/claude', [first, second, ...rest] = process.argv.slice(2);
if (first === 'mcp' && second === 'get') {
  if (!existsSync(kept)) process.exit(1);
  const lines = readFileSync(kept, 'utf8').trim().split('\\n');
  console.log('Scope: User config\\nCommand: ' + lines.at(-2) + '\\nArgs: ' + lines.at(-1));
} else if (first === 'mcp' && second === 'add') appendFileSync(kept, rest.join('\\n') + '\\n');
else {
  appendFileSync(home + '/runs', JSON.stringify({ args: process.argv.slice(2), search: process.env.ENABLE_TOOL_SEARCH }) + '\\n');
  if (existsSync(home + '/idle')) process.exit(0);
  const server = spawn(process.execPath, [home + '/.coconuts/mcp.cjs'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const replies = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  let sequence = 0;
  const call = async (name, args) => {
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name, arguments: args } }) + '\\n');
    const { result } = JSON.parse((await replies.next()).value);
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  (async () => {
    const due = await call('next_question', {});
    if (due.question) {
      await call('save_widget', { key: due.key, content: '<p>Read by ' + due.question + '</p>' });
      await call('answer', { id: due.id, text: 'Read the contracts' });
    }
    server.stdin.end();
  })().catch((error) => { console.error(error.message); process.exit(1); });
}
`;

// What the Mac does with `coconuts agent on`, on any computer: wait with no model, then start the client for one refresh.
test('a computer of the company starts Claude Code when a widget is due, and only then', { timeout: 600_000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'coconuts-local-')), home = mkdtempSync(join(tmpdir(), 'Coconuts computer '));
  const service = await startScratch(['--data', data]);
  const bin = join(home, 'bin'), server = join(home, '.coconuts/mcp.cjs'), lock = join(home, '.coconuts/refresh.pid');
  const options = { cwd: home, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, COCONUTS_SECOND_MS: '100' } };
  const run = (args: string[], input = '') => {
    const child = promisify(execFile)('node', args, { ...options, timeout: 30_000 });
    child.child.stdin!.end(input);
    return child;
  };
  const job = () => spawn('node', [server, 'refresh'], { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  const runs = () => existsSync(join(home, 'runs')) ? readFileSync(join(home, 'runs'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  let first: ReturnType<typeof job> | undefined;
  try {
    const send = async (path: string, token?: string, body?: object) => {
      const answer = await fetch(site + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      assert.equal(answer.status, 200, `${path}: ${await answer.clone().text()}`);
      return answer.json();
    };
    const { token, route } = await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name: 'Computer of Hal' });
    const { link } = await send(`/company/${route}/v1/device/invite`, token, {});
    mkdirSync(bin);
    symlinkSync(process.execPath, join(bin, 'node'));
    writeFileSync(join(bin, 'claude'), CLAUDE, { mode: 0o700 });
    writeFileSync(join(home, 'mcp.cjs'), Buffer.from(await (await fetch(site + '/mcp.cjs')).arrayBuffer()));
    await assert.rejects(run([join(home, 'mcp.cjs'), 'refresh']), /Connect again from the app/);
    const paired = await run([join(home, 'mcp.cjs'), 'pair'], `${site}/setup#connect/${link.split('/').pop()}`);
    assert.match(paired.stdout, /Claude Code: connected/);
    await assert.rejects(run([server, 'refresh', 'codex']), /Connect Codex first/);
    await assert.rejects(run([server, 'refresh', 'gpt']), /Choose claude or codex/);

    const { key } = await send(`/company/${route}/v1/sessions/display`, token, { title: 'Risks', question: 'What can go wrong?', content: '<p>Not read yet</p>', refresh_minutes: 1 });
    const page = async () => (await send(`/company/${route}/v1/sessions/${key}/html`, token)).html;
    // `refresh on` writes the job that the system starts at sign-in, and `off` takes it away.
    const tool = process.platform === 'darwin' ? 'launchctl' : 'systemctl', calls = join(home, 'calls');
    writeFileSync(join(bin, tool), `#!/bin/sh\necho "$*" >> "${calls}"\n`, { mode: 0o700 });
    const unit = join(home, process.platform === 'darwin' ? 'Library/LaunchAgents/com.coconutsforwork.refresh.plist'
      : '.config/systemd/user/coconuts-refresh.service');
    assert.match((await run([server, 'refresh', 'on'])).stdout, /also after you sign in again/);
    assert.match(readFileSync(unit, 'utf8'), /mcp\.cjs(<\/string><string>|" ")refresh(<\/string><string>|" ")claude/);
    assert.match(readFileSync(calls, 'utf8'), /bootstrap gui|--user enable --now/);
    await run([server, 'refresh', 'off']);
    assert.ok(!existsSync(unit));

    first = job();
    const lines = createInterfaceOf(first);
    assert.match(await lines(), /Claude Code refreshes a scheduled widget when it is due\. Each refresh can cost money/);
    await assert.rejects(run([server, 'refresh']), /already run on this computer/);
    assert.equal(readFileSync(lock, 'utf8'), String(first.pid));
    await new Promise((done) => setTimeout(done, 2_000));
    assert.deepEqual(runs(), []); // Nothing is due yet, and no model ran to learn that.
    assert.match(await lines(), /Claude Code ended/);
    assert.match(await page(), /Read by What can go wrong\?/);
    const [{ args, search }, ...more] = runs();
    assert.deepEqual(more, []);
    assert.equal(search, 'false');
    assert.deepEqual(args.slice(0, 5), ['--no-session-persistence', '--permission-mode', 'dontAsk', '--tools', '']);
    assert.equal(args[6], ['next_question', 'save_widget', 'answer', 'spend', 'bento'].map((name) => 'mcp__coconuts__' + name).join(','));
    assert.equal(args[8], ['people', 'invite', 'remove_access', 'connect_source', 'send_widgets'].map((name) => 'mcp__coconuts__' + name).join(','));
    assert.match(args[10], /^Take one scheduled widget refresh with coconuts next_question\./);
    const widget = (await send(`/company/${route}/v1/bento`, token)).widgets.find((one: { id: string }) => one.id === key);
    assert.deepEqual([widget.line, widget.state], ['Read the contracts', 'ready']);

    // A client that takes nothing is not started again at once: the widget is due again, and the job waits a minute more.
    writeFileSync(join(home, 'idle'), '');
    assert.match(await lines(), /Claude Code ended/);
    const again = Date.now();
    assert.equal(runs().length, 2);
    await new Promise((done) => setTimeout(done, 4_500));
    assert.equal(runs().length, 2);
    assert.match(await lines(), /Claude Code ended/);
    assert.ok(Date.now() - again >= 5_500);

    first.kill('SIGTERM');
    await once(first, 'exit');
    assert.equal(first.exitCode, 0);
    assert.ok(!existsSync(lock));
    writeFileSync(lock, '999999'); // A job that was killed left its file.
    const next = job();
    assert.match(await createInterfaceOf(next)(), /Claude Code refreshes/);
    next.kill('SIGHUP'); // Its terminal closed.
    await once(next, 'exit');
    assert.ok(!existsSync(lock));
  } finally {
    first?.kill('SIGKILL');
    await stopScratch(service);
    rmSync(data, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
