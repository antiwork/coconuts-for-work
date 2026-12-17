import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import { computer } from './computer';

const APP = resolve(import.meta.dirname, '..');
const RELAY_PORT = Number(process.env.JOURNEY_RELAY_PORT ?? 8797);
const CONTROL_PORT = Number(process.env.JOURNEY_CONTROL_PORT ?? 8798);
const CONTROL = `http://127.0.0.1:${CONTROL_PORT}`;
const OUT = process.env.JOURNEY_OUT ?? mkdtempSync(join(tmpdir(), 'coconuts-journey-'));
const TYPES: Record<string, string> = { '.html': 'text/html', '.txt': 'text/plain', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.ttf': 'font/ttf' };

let scratch: ChildProcess | undefined;
let server: Server | undefined;
let browser: Browser | undefined;
let site = '';

// The scratch Mac prints one line of JSON when its relay, tunnel and company are up.
function startScratch(): Promise<ChildProcess> {
  const child = spawn('python3', ['../scripts/app_scratch.py', '--relay-port', String(RELAY_PORT), '--control-port', String(CONTROL_PORT)], {
    cwd: APP, stdio: ['ignore', 'pipe', 'inherit'], detached: true,
  });
  return new Promise((done, failed) => {
    const timer = setTimeout(() => failed(new Error('The scratch Mac did not start in 240 seconds.')), 240_000);
    child.once('exit', (code) => failed(new Error(`The scratch Mac stopped with ${code}.`)));
    createInterface({ input: child.stdout! }).once('line', () => {
      clearTimeout(timer);
      done(child);
    });
  });
}

// The web build of the app, for the relay of the scratch Mac, served with the index for every path.
function serveBuild(): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), 'coconuts-web-'));
  execFileSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', folder], {
    cwd: APP, stdio: 'inherit', env: { ...process.env, CI: '1', EXPO_NO_DOTENV: '1', COCONUTS_COMPANY: resolve(APP, '../company.example.json'),
      EXPO_PUBLIC_COCONUTS_DIRECT: '', EXPO_PUBLIC_COCONUTS_RELAY: `http://127.0.0.1:${RELAY_PORT}` },
  });
  // `/relay/...` goes on to the relay of the scratch Mac, as the Worker of the updates does (scripts/app.py).
  server = createServer((request, answer) => {
    if (request.url?.startsWith('/relay/')) {
      const onward = httpRequest({ host: '127.0.0.1', port: RELAY_PORT, path: request.url.slice(6), method: request.method, headers: { ...request.headers, host: `127.0.0.1:${RELAY_PORT}` } }, (reply) => {
        answer.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(answer);
      });
      onward.on('error', () => answer.destroy());
      request.pipe(onward);
      return;
    }
    const name = new URL(request.url ?? '/', 'http://x').pathname;
    const html = request.headers.accept?.includes('text/html') && !/curl/i.test(request.headers['user-agent'] ?? '');
    const path = join(folder, name === '/setup' ? (html ? 'setup.html' : 'setup.txt') : decodeURIComponent(name));
    const file = path.startsWith(folder) && existsSync(path) && statSync(path).isFile() ? path : join(folder, 'index.html');
    answer.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    answer.end(readFileSync(file));
  });
  server.on('upgrade', (request, socket, head) => {
    const onward = connect(RELAY_PORT, '127.0.0.1', () => {
      const lines = [`${request.method} ${(request.url ?? '').slice(6)} HTTP/1.1`];
      for (let i = 0; i < request.rawHeaders.length; i += 2) {
        const [name, value] = [request.rawHeaders[i], request.rawHeaders[i + 1]];
        lines.push(`${name}: ${name.toLowerCase() === 'host' ? `127.0.0.1:${RELAY_PORT}` : value}`);
      }
      onward.write(lines.join('\r\n') + '\r\n\r\n');
      onward.write(head);
      onward.pipe(socket).pipe(onward);
    });
    onward.on('error', () => socket.destroy());
    socket.on('error', () => onward.destroy());
  });
  return new Promise((done) => server!.listen(0, '127.0.0.1', () => {
    const address = server!.address();
    const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    execFileSync('python3', ['../scripts/connect.py', folder, origin, `http://127.0.0.1:${RELAY_PORT}`], { cwd: APP });
    done(origin);
  }));
}

async function control(path: string): Promise<string> {
  const answer = await fetch(CONTROL + path);
  const body = await answer.text();
  assert.equal(answer.status, 200, `${path}: ${body}`);
  return body.trim();
}

async function newPage(): Promise<Page> {
  const video = process.env.JOURNEY_VIDEO ? { recordVideo: { dir: process.env.JOURNEY_VIDEO, size: { width: 430, height: 932 } } } : {};
  const page = await (await browser!.newContext({ viewport: { width: 430, height: 932 }, ...video })).newPage();
  page.on('pageerror', (error) => console.error(`page: ${error.message}`));
  await page.goto(site);
  await page.getByPlaceholder('Or paste a pairing link').waitFor({ timeout: 60_000 });
  return page;
}

async function useBento(page: Page, member: string) {
  await page.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  await page.getByText('Make widgets in Claude Code or Codex').waitFor();
  await page.getByRole('button', { name: 'Connect Claude Code or Codex' }).waitFor();
  assert.equal(await page.getByRole('textbox').count(), 0);
  assert.equal(await page.getByRole('combobox').count(), 0);
  const id = await control(`/save?member=${member}&working=true`);
  const widget = page.getByTestId(`widget-${id}`);
  await widget.getByText(/Working…/).waitFor();
  const save = (value: number) => control(`/save?member=${member}&key=${encodeURIComponent(id)}&value=${value}`);
  assert.equal(await save(42), id);
  await widget.getByText('42', { exact: true }).waitFor();
  await widget.click();
  const full = page.getByTestId('full-widget');
  await full.getByText('Across all repositories.').waitFor();
  await full.getByText(/Asked by .* · \$0.01/).waitFor();
  await full.getByText(/^Updated /).waitFor();
  await page.getByTestId('questions').getByText('Count open issues', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox').count(), 0);
  assert.equal(await save(39), id);
  await full.getByText('39', { exact: true }).waitFor();
  await full.getByText(/\$0.02/).waitFor();
  const close = page.getByTestId('session-close');
  await close.click();
  await widget.getByText('39', { exact: true }).waitFor();
  await widget.click();
  await full.getByText('39', { exact: true }).waitFor();
  await close.click();
}

async function journey(name: string, steps: (page: Page) => Promise<void>): Promise<void> {
  const page = await newPage();
  try {
    await steps(page);
  } catch (error) {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true }).catch(() => undefined);
    console.error(`The screen of ${name}: ${join(OUT, `${name}.png`)}`);
    throw error;
  } finally {
    await page.context().close();
  }
}

before(async () => {
  [scratch, site] = await Promise.all([startScratch(), serveBuild()]);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
}, { timeout: 420_000 });

after(async () => {
  await browser?.close();
  server?.close();
  if (scratch?.pid && scratch.exitCode === null) process.kill(-scratch.pid, 'SIGTERM');
});

async function painted(label: string, value: Locator, start: number) {
  const frame = await value.screenshot({ timeout: 5000 });
  const ms = Math.round(performance.now() - start);
  assert.ok(frame.length > 100);
  console.log(`save_widget to ${label} pixels: ${ms} ms`);
  assert.ok(ms < 2000, `The ${label} took ${ms} ms to update.`);
}

test('pair by a link, watch a widget made in MCP and open it at full size', { timeout: 180_000 }, () => journey('link', async (page) => {
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Ann'));
  await useBento(page, 'Ann');
}));

test('one invite pairs the app and a member MCP server, and another member can see the result', { timeout: 180_000 }, () => journey('invite', async (page) => {
  const invite = await control(`/invite?member=Ivy&web=${encodeURIComponent(site)}`);
  await page.goto(invite + ';exit');
  await page.getByText('This invite is invalid. Ask for a new one.').waitFor();
  assert.equal(await page.getByTestId('connect-command').count(), 0);
  await page.goto(invite);
  await page.getByRole('heading', { name: 'Get the app' }).waitFor();
  await page.getByRole('heading', { name: 'Connect Claude Code or Codex' }).waitFor();
  await page.getByRole('button', { name: 'Pair this browser' }).click();
  await page.getByText('This browser is paired.').waitFor();
  assert.equal(page.url(), site + '/');
  const command = await copyCommand(page, 'sentence');
  assert.ok(!command.includes(invite.split('/').at(-2)!));
  assert.ok(command.endsWith('/setup#connect/' + invite.split('/').pop()));
  await page.getByRole('button', { name: 'Open my bento' }).click();
  await page.getByTestId('widget-finance').waitFor();
  const other = await newPage();
  try {
    await other.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Jay'));
    await other.getByTestId('widget-finance').waitFor();
    await computer(command, async (call) => {
      let start = performance.now();
      const { key } = await call('save_widget', { title: 'Open issues', question: 'Count open issues', working: true });
      const id = `widget-${key}`;
      const widget = page.getByTestId(id);
      const full = other.getByTestId('full-widget');
      await painted('working', widget.getByText(/Working…/), start);
      assert.equal(await other.getByTestId(id).count(), 0);
      await other.getByTestId('widget-sessions').click();
      await full.getByText('Working…').waitFor();
      start = performance.now();
      const saved = await call('save_widget', { key, line: 'Across all repositories.',
        content: { tiles: [{ kind: 'hero', label: 'Open', value: '18' }] }, usage: { cost_usd: 0.03 }, refresh_minutes: 30 });
      assert.equal(saved.cost.cost_usd, 0.03);
      await Promise.all([painted('bento', widget.getByText('18', { exact: true }), start),
        painted('active session', full.getByText('18', { exact: true }), start)]);
      await full.getByText(/Asked by Ivy · \$0.03/).waitFor();
      assert.equal(await other.getByRole('textbox').count(), 0);
      await other.getByRole('button', { name: 'Add to my bento' }).click();
      await other.getByTestId(id).getByText('18', { exact: true }).waitFor();
      assert.deepEqual(await serviceOrder('Jay'), [key]);
      assert.equal((await call('bento')).me.name, 'Ivy');
      assert.equal((await call('bento', { member: 'Jay' })).member_name, 'Jay');
      await assert.rejects(call('bento', { member: ['Jay'] }));
      const shared = await control('/save?member=Jay&value=7');
      await call('add_widget', { key: shared });
      await call('order', { order: [shared, key] });
      await call('resize_widget', { key: shared, size: 'large' });
      assert.equal((await call('bento')).widgets[0].size, 'large');
      assert.equal((await call('bento', { member: 'Jay' })).widgets[0].size, 'small');
      const added = page.getByTestId(`widget-${shared}`);
      await added.getByText('Across all repositories.').waitFor({ timeout: 2000 });
      await added.scrollIntoViewIfNeeded({ timeout: 2000 });
      const height = async () => (await added.boundingBox())!.height;
      assert.ok(await height() >= 300);
      for (const size of ['small', 'medium']) {
        await added.click({ delay: 750 });
        await page.getByTestId(`resize-${size}`).click();
        await page.getByTestId('menu-close').waitFor({ state: 'hidden' });
        await added.hover();
        assert.equal((await call('bento')).widgets[0].size, size);
        assert.equal((await added.boundingBox())!.width < 215, size === 'small');
        assert.ok(await height() < 300);
      }
      await assert.rejects(call('resize_widget', { key: shared, size: 'small', member: 'Jay' }));
      await assert.rejects(call('resize_widget', { key: shared, size: 'tiny' }));
      assert.deepEqual(await serviceOrder('Ivy'), [shared, key]);
      await assert.rejects(call('save_widget', { key: shared, content: '<p>8</p>' }));
      await assert.rejects(call('remove_widget', { key: [shared] }));
      await call('remove_widget', { key: shared });
      assert.deepEqual(await serviceOrder('Ivy'), [key]);
      await call('save_widget', { key, title: 'Open issues today', line: 'All repositories', refresh_minutes: 0 });
      const updated = (await call('bento')).widgets.find((item: { id: string }) => item.id === key);
      assert.deepEqual([updated.title, updated.line, updated.refresh_minutes, updated.cost.turns], ['Open issues today', 'All repositories', 0, 1]);
      await widget.click();
      const opened = page.getByTestId('full-widget');
      await opened.getByText('All repositories', { exact: true }).waitFor();
      start = performance.now();
      const changed = await call('save_widget', { key, content: { tiles: [{ kind: 'hero', label: 'Open', value: '17' }] },
        usage: { cost_usd: 0.01 } });
      assert.equal(changed.cost.cost_usd, 0.04);
      await Promise.all([painted('open session', opened.getByText('17', { exact: true }), start),
        painted('shared bento', other.getByTestId(id).getByText('17', { exact: true }), start)]);
      assert.ok((await call('spend', { range: 'day' })).total.cost_usd >= 0.04);
      await opened.getByText(/Asked by Ivy · \$0.04/).waitFor();
      if (process.platform === 'darwin' && existsSync(join(APP, '../mac/.build/debug/CoconutTool'))) {
        await other.getByTestId(id).click({ delay: 750 });
        await other.getByTestId('resize-small').click();
        await other.getByTestId('menu-close').waitFor({ state: 'hidden' });
        start = performance.now();
        await call('save_widget', { key, content: '<body style="background:#128750;color:white;font:48px system-ui">17 open</body>' });
        const picture = async (label: string, parent: Locator) => {
          const view = parent.getByTestId(`picture-${key}`);
          const pixel = await view.locator('img').evaluate(async (image: HTMLImageElement) => {
            await image.decode();
            const canvas = document.createElement('canvas').getContext('2d')!;
            canvas.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
            return [...canvas.getImageData(0, 0, 1, 1).data];
          }, undefined, { timeout: 6000 });
          assert.ok(pixel[0] < 80 && pixel[1] > 100 && pixel[2] < 130 && pixel[3] === 255);
          await painted(label, view, start);
        };
        await Promise.all([picture('HTML open session', opened), picture('HTML shared bento', other.getByTestId(id))]);
      }
      await page.getByTestId('session-close').click();
      await widget.click({ delay: 750 });
      await page.getByTestId('menu-Remove from my bento').click();
      await widget.waitFor({ state: 'hidden' });
      assert.ok(!(await call('bento')).widgets.some((s: { id: string }) => s.id === key));
      await other.getByTestId(id).waitFor();
    });
  } finally {
    await other.context().close();
  }
}));

async function copyCommand(page: Page, what = 'command') {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.bringToFront();
  await page.getByRole('button', { name: 'Copy ' + what }).click();
  await page.getByRole('button', { name: 'Copied' }).waitFor();
  const command = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(command, await page.getByTestId('connect-' + what).textContent());
  return command;
}

test('a phone shares only the computer step and the invite can be read without scripts', async () => {
  const invite = await control(`/invite?member=Mo&web=${encodeURIComponent(site)}`);
  const plain = await browser!.newPage({ javaScriptEnabled: false });
  const phone = await browser!.newPage({ userAgent: 'iPhone Mobile Safari' });
  try {
    await plain.goto(invite);
    assert.deepEqual(await plain.locator('h2').allInnerTexts(), ['1. Get the app', '2. Connect Claude Code or Codex']);
    await phone.addInitScript("Object.defineProperty(navigator, 'share', {value: async data => { window.sent = data.text; }})");
    const shared = () => phone.evaluate<string>('window.sent');
    await phone.goto(invite);
    await phone.getByRole('button', { name: 'Send to my computer' }).click();
    assert.equal(await phone.getByTestId('connect-command').count(), 0);
    assert.ok(await shared() === `Set up Coconuts for me: ${site}/setup#connect/${invite.split('/').pop()}`);
    await phone.getByText('Pair this browser').click();
    await phone.getByText('Open my bento').click();
    await phone.getByTestId('space').click({ delay: 850 });
    await phone.getByTestId('menu-Connect Claude Code or Codex').click();
    await phone.getByRole('button', { name: 'Send to my computer' }).click();
    assert.ok((await shared()).startsWith(`Set up Coconuts for me: ${site}/setup#connect/`));
    assert.ok(!(await shared()).includes(invite.split('/').pop()!));
    assert.equal(await phone.getByTestId('connect-command').count(), 0);
  } finally {
    await phone.close();
    await plain.close();
  }
});

test('a paired browser connects one more device of the same member', { timeout: 180_000 }, () => journey('connect', async (page) => {
  const invite = await control(`/invite?member=Kim&web=${encodeURIComponent(site)}`);
  await page.getByPlaceholder('Or paste a pairing link').fill(invite);
  await page.getByTestId('widget-finance').waitFor();
  await page.getByTestId('space').scrollIntoViewIfNeeded();
  await page.getByTestId('space').click({ delay: 850 });
  await page.getByTestId('menu-Connect Claude Code or Codex').click();
  await page.getByRole('button', { name: 'Show full command' }).click();
  const command = await copyCommand(page);
  assert.ok(!command.includes(invite.split('/').pop()!));
  await page.getByRole('button', { name: 'Done' }).click();
  await computer(command, async (call) => {
    assert.equal((await call('bento')).me.name, 'Kim');
    const { key } = await call('save_widget', { title: 'Waiting for review', content: { tiles: [{ label: 'Pull requests', value: '8' }] } });
    await page.getByTestId(`widget-${key}`).getByText('8', { exact: true }).waitFor();
    assert.deepEqual(await serviceOrder('Kim'), [key]);
  });
}));

test('pair by code and watch a widget update in place', { timeout: 180_000 }, () => journey('code', async (page) => {
  const command = (await page.getByTestId('pair-code').textContent({ timeout: 30_000 })) ?? '';
  const code = /coconuts member pair (\S+) /.exec(command)?.[1];
  assert.ok(code, `No code on the pairing screen: ${command}`);
  await control(`/code?code=${encodeURIComponent(code)}&member=Bob`);
  await useBento(page, 'Bob');
  await page.getByTestId('person-Ann').click();
  await page.getByText('Open issues', { exact: true }).click();
  await page.getByTestId('full-widget').getByText(/Asked by Ann/).waitFor();
  assert.equal(await page.getByRole('textbox').count(), 0);
  await page.getByRole('button', { name: 'Add to my bento' }).click();
  await page.getByTestId('widget-finance').waitFor();
  await page.getByText('Open issues', { exact: true }).nth(1).waitFor();
  assert.equal((await serviceOrder('Bob')).length, 2);
}));

async function serviceWidgets(name: string): Promise<{ id: string; size: string }[]> {
  const room = (JSON.parse(await control('/mac?path=/v1/team/rooms')).rooms as { room: string; state: string }[]).find((r) => r.state === 'active')!.room;
  const found = JSON.parse(await control(`/mac?path=${encodeURIComponent(`/v1/team/rooms/${room}/widgets?member=${name}`)}`));
  return found.widgets;
}

async function serviceOrder(name: string): Promise<string[]> {
  return (await serviceWidgets(name)).map((w) => w.id).filter((id) => id.startsWith('ask:'));
}

async function places(page: Page): Promise<Record<string, string>> {
  const all = page.locator('[data-testid^="widget-ask:"]');
  await all.first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  const top = (await page.locator('[data-testid^="person-"]').first().boundingBox())!;
  const out: Record<string, string> = {};
  for (const one of await all.all()) {
    const box = (await one.boundingBox())!;
    out[(await one.getAttribute('data-testid'))!.slice(7)] = `${Math.round(box.x - top.x)},${Math.round(box.y - top.y)}`;
  }
  return out;
}

test('drag a session to another place: the order stays after a restart and on a second device', { timeout: 240_000 }, () => journey('drag', async (page) => {
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Cy'));
  await page.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  for (const value of [14, 15, 16]) {
    const id = await control(`/save?member=Cy&title=Review+${value}&value=${value}&kind=${value === 14 ? 'hero' : 'stat'}`);
    await page.getByTestId(`widget-${id}`).getByText(String(value), { exact: true }).waitFor();
  }
  const before = await serviceOrder('Cy');
  assert.equal(before.length, 3, `The bento of Cy: ${before}`);
  // Hold the first session of the bento, then drag it onto the last one.
  const [moving, onto] = [before[0], before[2]];
  const widget = (id: string) => page.getByTestId(`widget-${id}`);
  await page.waitForTimeout(500);
  const from = (await widget(moving).boundingBox())!;
  const to = (await widget(onto).boundingBox())!;
  assert.ok([from, to].every((box) => box.y > 0 && box.y + box.height < 932), `Not on the screen: ${JSON.stringify([from, to])}`);
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(900);
  for (let step = 1; step <= 20; step += 1) {
    await page.mouse.move(x + ((to.x + to.width / 2 - x) * step) / 20, y + ((to.y + to.height / 2 - y) * step) / 20);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  const want = [before[1], before[2], before[0]];
  for (let tries = 0; JSON.stringify(await serviceOrder('Cy')) !== JSON.stringify(want); tries += 1) {
    assert.ok(tries < 50, `The service kept ${await serviceOrder('Cy')}, not ${want}`);
    await page.waitForTimeout(200);
  }
  assert.equal(await page.getByTestId('menu-close').isVisible(), false, 'A drag opened the menu.');
  await page.waitForTimeout(1500);
  const seen = await places(page);
  await page.reload();
  assert.deepEqual(await places(page), seen, 'The order changed after a restart.');
  const second = await newPage();
  try {
    await second.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Cy'));
    assert.deepEqual(await places(second), seen, 'The second device shows another order.');
  } finally {
    await second.context().close();
  }
  // A long press without a drag still opens the menu.
  await widget(before[1]).hover();
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.getByTestId('menu-Move to the top').waitFor({ timeout: 5_000 });
  await page.getByTestId('menu-Add to Home Screen').click();
  const steps = page.getByTestId('home-steps');
  await steps.getByText(/Edit Widget.*Review 15/).waitFor();
  await steps.getByText(/drag it into place.*Review 15/).waitFor();
  await steps.getByText(/First on my bento/).waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  assert.deepEqual(await serviceOrder('Cy'), want);
}));
