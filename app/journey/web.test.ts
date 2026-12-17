// The journey of a new member, in the web build of the app against a scratch Mac (scripts/app_scratch.py): pair by a
// link and by the code of the phone, see the bento, ask the agent, open the session that the question started, and
// go back to the bento. The scratch Mac is the real service, the real relay Worker and the real Swift tunnel, so this
// needs a Mac with Xcode, Node and Google Chrome (docs/app.md, "Tests").
//
//   npm run journey                 # in app/; JOURNEY_RELAY_PORT and JOURNEY_CONTROL_PORT change the ports
//
// On a failure the screen of each page is in JOURNEY_OUT (a temporary folder when unset).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

const APP = resolve(import.meta.dirname, '..');
const RELAY_PORT = Number(process.env.JOURNEY_RELAY_PORT ?? 8797);
const CONTROL_PORT = Number(process.env.JOURNEY_CONTROL_PORT ?? 8798);
const CONTROL = `http://127.0.0.1:${CONTROL_PORT}`;
const OUT = process.env.JOURNEY_OUT ?? mkdtempSync(join(tmpdir(), 'coconuts-journey-'));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.ttf': 'font/ttf' };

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
    cwd: APP, stdio: 'inherit', env: { ...process.env, CI: '1', EXPO_PUBLIC_COCONUTS_RELAY: `http://127.0.0.1:${RELAY_PORT}` },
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
    const path = join(folder, decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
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
    done(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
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

// See the bento, ask the agent (the session of the question opens), go back, open that session from its widget and go
// back again.
async function useBento(page: Page, question: string): Promise<void> {
  const close = page.getByTestId('chat-close');
  const inChat = async (): Promise<void> => {
    await close.waitFor({ timeout: 30_000 });
    await page.getByText(question, { exact: true }).last().waitFor({ timeout: 30_000 });
  };
  const back = async (): Promise<void> => {
    await close.click();
    await close.waitFor({ state: 'detached', timeout: 10_000 });
    await page.getByTestId('ask').waitFor({ state: 'visible', timeout: 10_000 });
  };
  await page.getByTestId('ask').waitFor({ timeout: 60_000 });
  // The main screen has no title: content only.
  assert.equal(await page.getByTestId('company').count(), 0);
  await page.getByTestId('ask').fill(question);
  await page.getByTestId('ask-send').click();
  await inChat();
  await back();
  const widget = page.locator('[data-testid^="widget-ask:"]', { hasText: question }).first();
  await widget.click({ timeout: 30_000 });
  await inChat();
  await back();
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

test('pair by a link, see the bento, ask, open the session and go back', { timeout: 180_000 }, () => journey('link', async (page) => {
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Ann'));
  await useBento(page, 'How many sales came in today?');
}));

test('ask in a GitHub repository of the company', { timeout: 180_000 }, () => journey('repo', async (page) => {
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Ann'));
  await page.getByTestId('ask').waitFor({ timeout: 60_000 });
  // The select lists the repositories of acme, the owner of the repository of the company, the newest push first.
  // It is in the ask box: a placeholder until the member chooses, and the select of the platform.
  const select = page.getByTestId('repo-select');
  await select.waitFor({ state: 'attached', timeout: 30_000 });
  assert.equal(await page.getByTestId('repo-name').textContent(), 'Select repository');
  assert.deepEqual(await select.locator('option').evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value)),
    ['', 'acme/shop', 'acme/site', 'acme/books']);
  await select.selectOption('acme/shop');
  assert.equal(await page.getByTestId('repo-name').textContent(), 'shop');
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, 'repos.png') });
  await useBento(page, 'Which issues are open in the shop?');
}));

test('pair by the code of the phone, see the bento, ask, open the session and go back', { timeout: 180_000 }, () => journey('code', async (page) => {
  const command = (await page.getByTestId('pair-code').textContent({ timeout: 30_000 })) ?? '';
  const code = /coconuts member pair (\S+) /.exec(command)?.[1];
  assert.ok(code, `No code on the pairing screen: ${command}`);
  await control(`/code?code=${encodeURIComponent(code)}&member=Bob`);
  await useBento(page, 'Which product sold best this week?');
}));

// The sessions that a question started on the bento of a member, in the order of the service.
async function serviceOrder(name: string): Promise<string[]> {
  const room = (JSON.parse(await control('/mac?path=/v1/team/rooms')).rooms as { room: string; state: string }[]).find((r) => r.state === 'active')!.room;
  const found = JSON.parse(await control(`/mac?path=${encodeURIComponent(`/v1/team/rooms/${room}/widgets?member=${name}`)}`));
  return (found.widgets as { id: string }[]).map((w) => w.id).filter((id) => id.startsWith('ask:'));
}

// Where each widget of a question stands on the screen.
async function places(page: Page): Promise<Record<string, string>> {
  const all = page.locator('[data-testid^="widget-ask:"]');
  await all.first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  // From the row of people at the top, so that the scroll of the bento does not count.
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
  await page.getByTestId('ask').waitFor({ timeout: 60_000 });
  const close = page.getByTestId('chat-close');
  for (const question of ['First question of Cy', 'Second question of Cy', 'Third question of Cy']) {
    await page.getByTestId('ask').fill(question);
    await page.getByTestId('ask-send').click();
    await close.waitFor({ timeout: 30_000 });
    await close.click();
    await close.waitFor({ state: 'detached', timeout: 10_000 });
  }
  await page.locator('[data-testid^="widget-ask:"]', { hasText: 'Third question of Cy' }).first().waitFor({ timeout: 30_000 });
  const before = await serviceOrder('Cy');
  assert.equal(before.length, 3, `The bento of Cy: ${before}`);
  // Hold the first session of the bento, then drag it onto the last one.
  const [moving, onto] = [before[0], before[2]];
  const widget = (id: string) => page.getByTestId(`widget-${id}`);
  // The sessions of the questions stand under the pages of the company: bring them into the screen.
  await page.locator('[data-testid^="widget-ask:"]').last().scrollIntoViewIfNeeded();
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
}));
