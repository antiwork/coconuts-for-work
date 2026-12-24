import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { client } from './connector';
import { journey, newPage, site, useScratch } from './scratch';

useScratch({ mac: false });

// A company from the first tap to an agent, a second person and a webhook. Its browsers open no tunnel to a Mac.
test('start a company, connect Claude, share it and update it by a webhook, with no Mac', { timeout: 300_000 }, () => journey('hosted', async (page) => {
  const tunnels: string[] = [];
  page.on('websocket', (socket) => tunnels.push(socket.url()));
  const start = page.getByRole('button', { name: 'Start', exact: true });
  await page.getByTestId('start-company').fill('Globex');
  await page.getByTestId('start-member').fill('Hal');
  await start.click();
  const finance = page.getByTestId('widget-finance');
  await finance.waitFor({ timeout: 60_000 });
  await page.getByText('Globex is only on this device.', { exact: false }).waitFor();
  await page.getByTestId('menu-Later').click();
  await page.reload();
  await finance.waitFor({ timeout: 60_000 });

  const { begin, grant, rpc, redirect_uri } = await client(site);
  const approval = await page.context().newPage();
  await begin(approval);
  await approval.getByText('Let Claude make widgets for you in Globex?').waitFor();
  await approval.getByRole('button', { name: 'Allow' }).click();
  await approval.waitForURL(redirect_uri + '?*');
  const { access_token } = await grant(approval.url());
  await approval.close();
  const tool = async (name: string, args = {}) => (await rpc(access_token, 'tools/call', { name, arguments: args })).result;
  const call = async (name: string, args = {}) => {
    const result = await tool(name, args);
    assert.equal(result.isError, false, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
  const { key } = await call('save_widget', { title: 'Open orders', content, data: { open: 37 } });
  const widget = page.getByTestId(`widget-${key}`);
  await widget.getByText('37', { exact: true }).waitFor({ timeout: 10_000 });
  await widget.getByTestId('updated').getByText('Updated just now').waitFor();
  await page.getByTestId(`home-${key}`).click();
  await page.getByTestId('home-steps').getByText(/Open orders/).first().waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  await call('save_widget', { key: 'finance', content: { tiles: [{ kind: 'hero', label: 'Revenue', value: '$5' }] } });
  await finance.getByText('$5', { exact: true }).waitFor({ timeout: 10_000 });

  const risks = await call('save_widget', { title: 'Risks', question: 'What can go wrong?', content: '<p>Not read yet</p>', refresh_minutes: 1 });
  assert.match(risks.warning, /next_question/);

  // A page of HTML shows its values. Nothing in it runs, reaches a server or touches the app.
  let reached = 0;
  const server = createServer((socket) => { reached++; socket.destroy(); }).listen(0, '127.0.0.1').unref();
  await once(server, 'listening');
  const out = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const html = `<style>@import "${out}a"; @font-face{font-family:x;src:url(${out}b)} b{font-family:x;background:url(${out}c)}</style>
    <base href="${out}"><b>{{total}}</b> orders <img src="${out}e" onerror="document.title='ran'">
    <video src="${out}j" poster="${out}k" autoplay></video><svg onload="document.title='ran'"><image href="${out}l"/><use href="${out}m#a"/></svg>
    <form action="${out}n"><button autofocus>1</button></form><a href="${out}o" target="_top">o</a><img srcset="${out}p 1x">`;
  const drawn = await call('save_widget', { title: 'Orders this week', content: html, data: { total: 188 } });
  const inside = page.getByTestId(`picture-${drawn.key}`).frameLocator('iframe');
  await inside.getByText('188', { exact: true }).waitFor({ timeout: 10_000 });
  await call('set_data', { key: drawn.key, data: { total: '<i>189</i>' } });
  await inside.getByText('<i>189</i>', { exact: true }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(1000);
  assert.equal(reached, 0);
  assert.equal(await page.title(), 'Coconuts');
  assert.equal(new URL(page.url()).origin, site);
  server.close();
  for (const content of [`<script src="${out}q"></script>`, `<link rel="preconnect" href="${out}">`, `<iframe src="${out}f"></iframe>`, `<object data="${out}h">`, `<embed src="${out}i">`,
    `<meta http-equiv="refresh" content="0;url=${out}d">`])
    assert.match((await tool('save_widget', { title: 'Page', content })).content[0].text, /Scripts, links, frames and http-equiv do not work/);
  await page.getByTestId(`widget-${drawn.key}`).click();
  const full = page.getByTestId('full-widget');
  await full.frameLocator('iframe').getByText('<i>189</i>').waitFor();
  // A narrow screen does not cut the end of a page, and a wide one leaves no empty space under it.
  for (const width of [390, 1200]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(Math.round((await full.locator('iframe').boundingBox())!.height), 382);
  }
  await page.goBack();
  await full.waitFor({ state: 'detached' });

  const { url } = await call('webhook', { key });
  const posted = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ open: 41 }) });
  assert.equal(posted.status, 200);
  await widget.getByText('41', { exact: true }).waitFor({ timeout: 10_000 });

  // The example of a top priority is a widget like any other: a script reads a label and sends the list.
  const guide = readFileSync(join(import.meta.dirname, '../../skills/coconut/references/examples/top-priority.md'), 'utf8');
  const top = await call('save_widget', JSON.parse(guide.match(/```json\n([\s\S]+?)```/)![1]));
  const priority = page.getByTestId(`widget-${top.key}`);
  await priority.getByText('Checkout fails for some cards').waitFor({ timeout: 10_000 });
  const { url: address } = await call('webhook', { key: top.key });
  const send = (issues: object[]) => fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ issues }) });
  assert.equal((await send([{ title: 'Refunds wait for a day', detail: 'shop #402' }])).status, 200);
  await priority.getByText('Refunds wait for a day').waitFor({ timeout: 10_000 });
  if (process.env.JOURNEY_SHOT) await priority.screenshot({ path: process.env.JOURNEY_SHOT });
  assert.equal((await send([])).status, 200);
  await priority.getByText('Nothing is marked').waitFor({ timeout: 10_000 });

  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-People').click();
  await page.getByTestId('people-name').fill('Ida');
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const invite = await page.getByTestId('people-invite').getByTestId('connect-link').innerText();
  const other = await newPage();
  try {
    await other.goto(invite);
    await other.getByRole('button', { name: 'Pair this browser' }).click();
    await other.getByText('This browser is paired.').waitFor({ timeout: 60_000 });
    await other.getByTestId('connector').getByText(site + '/mcp', { exact: true }).waitFor();
    await other.getByRole('button', { name: 'Open my widgets' }).click();

    // A second person opens what the agent works on, and adds it to the own list.
    await call('save_widget', { key, working: true });
    await other.getByTestId('widget-sessions').getByText('Open orders').waitFor({ timeout: 60_000 });
    await other.getByTestId('widget-sessions').click();
    await other.getByTestId(`active-${key}`).click();
    await other.getByTestId('full-widget').getByText('41', { exact: true }).waitFor();
    await other.getByRole('button', { name: 'Add to my widgets' }).click();
    await other.getByRole('button', { name: 'Add to Home Screen', exact: true }).waitFor();
    await other.getByTestId('session-close').click();
    await call('save_widget', { key, content, data: { open: 42 } });
    await other.getByTestId(`widget-${key}`).getByText('42', { exact: true }).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Back to people' }).click();
    await page.getByTestId('people-Ida').click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Ida' }).click();
    await page.getByTestId('people-Ida').waitFor({ state: 'detached' });
    await other.reload();
    await other.getByTestId('start-company').waitFor({ timeout: 60_000 });
  } finally { await other.context().close(); }

  // What a run cost shows in the list, and the company says what it is for.
  await call('save_widget', { key, line: 'Checked', usage: { model: 'claude-opus-5-5', cost_usd: 1.25 } });
  const now = Date.now() / 1000;
  await call('record_usage', { run: 'fix-1', client: 'Claude Code', model: 'claude-opus-5-5', started_at: now - 60, ended_at: now, cost_usd: 2 });
  assert.equal((await call('spend', { range: 'day' })).total.known_usd, 3.25);
  await call('company_settings', { vision: 'Every shop sells online.' });
  await page.goto(site);
  await page.getByTestId('widget-spend').getByText('$3.25').first().waitFor({ timeout: 60_000 });
  await finance.click();
  await page.getByText('Every shop sells online.').waitFor({ timeout: 10_000 });
  await page.getByTestId('session-close').click();

  // The schedule of a client takes the refresh when it is due.
  let due = await call('next_question');
  for (let i = 0; i < 80 && !due.id; i++) {
    await page.waitForTimeout(1000);
    due = await call('next_question');
  }
  assert.deepEqual([due.key, due.question], [risks.key, 'What can go wrong?']);
  await call('save_widget', { key: due.key, content: '<p>One supplier</p>' });
  await call('answer', { id: due.id, text: 'Read the contracts' });
  await page.getByTestId(`picture-${risks.key}`).frameLocator('iframe').getByText('One supplier').waitFor({ timeout: 10_000 });

  await page.reload();
  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-Remove this device').click();
  await page.getByText(/Globex and all its data are erased/).waitFor();
  await page.getByTestId('menu-Remove this device').click();
  await page.getByTestId('start-company').waitFor();
  const gone = await tool('bento').catch(() => null); // 401: the company and the connector are gone.
  assert.equal(gone, null);
  assert.deepEqual(tunnels, []);
}));
