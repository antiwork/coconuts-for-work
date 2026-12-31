import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import type { Page } from 'playwright-core';
import { connected, handoff, protocol } from './connector';
import { journey, newPage, site, useScratch } from './scratch';
import { playTelegram } from './telegram';

process.env.SCRATCH_MINUTE_MS = '6000'; // The scheduled refresh below is due in 6 seconds, not 60.
let telegram: Awaited<ReturnType<typeof playTelegram>>;
useScratch(async () => ['--telegram', (telegram = await playTelegram()).address]);

// A company from the first tap to an agent, a second person and a webhook. Its browsers open no tunnel to a Mac.
test('start a company, connect Claude, share it and update it by a webhook, with no Mac', { timeout: 300_000 }, () => journey('hosted', async (page) => {
  const tunnels: string[] = [];
  page.on('websocket', (socket) => tunnels.push(socket.url()));
  const plans: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith('/v1/plan')) plans.push(request.url()); });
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

  const { tool, call } = await connected(page, site, 'Globex');
  const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
  const { key } = await call('save_widget', { title: 'Open orders', content, data: { open: 37 } });
  const widget = page.getByTestId(`widget-${key}`);
  await widget.getByText('37', { exact: true }).waitFor({ timeout: 10_000 });
  await widget.getByTestId('updated').getByText('Updated just now').waitFor();
  // The Home Screen of the phone is one choice away: hold the tile, or open the widget.
  const steps = async () => {
    await page.getByTestId('home-steps').getByText(/Open orders/).first().waitFor();
    await page.getByRole('button', { name: 'Done' }).click();
  };
  await widget.click({ delay: 600 });
  await page.getByTestId('menu-Add to Home Screen').click();
  await steps();
  await widget.click();
  await page.getByTestId('full-widget').getByText('37', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Add to Home Screen', exact: true }).click();
  await steps();
  await page.getByTestId('session-close').click();
  await page.getByTestId('full-widget').waitFor({ state: 'detached' });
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
  // A chat gets pictures of the widgets, this page among them, until the person switches that off.
  if (process.env.SCRATCH_SERVICE !== 'node') {
    const { link } = await call('send_widgets', { times: ['09:00'], time_zone: 'Europe/Paris' });
    const said = await telegram.open(link, { id: 77, first_name: 'Hal' });
    for (const words of ['Hal', 'Globex', '09:00', 'Europe/Paris']) assert.ok(said.includes(words), said);
    for (let i = 0; i < 240 && !telegram.got.length; i++) await page.waitForTimeout(500); // The first time, the server gets its browser.
    const [{ chat, words, pictures }] = telegram.got;
    const sizes = new Set(pictures.map((picture) => `${picture.readUInt32BE(16)} x ${picture.readUInt32BE(20)}`));
    assert.deepEqual([chat, words, [...sizes]], [77, "Hal's widgets · Globex", ['1290 x 2796']]);
    assert.doesNotMatch(await telegram.open(link, { id: 78, first_name: 'Eve' }), /Globex/); // A link works once.
    assert.equal((await call('send_widgets')).chat, 'Hal');
    assert.deepEqual(await call('send_widgets', { times: [] }), { times: [] });
  }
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
    let high = 0; // The page says its new height a moment after the window changed.
    for (let i = 0; i < 50 && high !== 382; i++) { high = Math.round((await full.locator('iframe').boundingBox())!.height); await page.waitForTimeout(100); }
    assert.equal(high, 382);
  }
  await page.goBack();
  await full.waitFor({ state: 'detached' });
  // With a first view, the list shows its tiles, and a tap opens the page.
  await call('save_widget', { key: drawn.key, content: html, data: { total: 190 }, first_view: { tiles: [{ kind: 'hero', label: 'Orders', value: '{{total}}' }] } });
  const tile = page.getByTestId(`widget-${drawn.key}`);
  await tile.getByText('190', { exact: true }).waitFor({ timeout: 10_000 });
  assert.equal(await tile.locator('iframe').count(), 0);
  await tile.click();
  await full.frameLocator('iframe').getByText('190', { exact: true }).waitFor();
  await page.goBack();
  await full.waitFor({ state: 'detached' });

  // The agent pairs, lists and removes devices of its person. The links that it makes open the app.
  const guest = await newPage();
  await guest.goto((await call('invite')).url);
  await guest.getByRole('button', { name: 'Pair This Browser' }).click();
  await guest.getByText('This browser is paired.').waitFor({ timeout: 60_000 });
  await call('remove_access', { device: (await call('people')).people[0].paired.at(-1).id });
  await guest.context().close();
  const { people } = await call('people');
  assert.deepEqual([people.length, people[0].devices], [1, 2]);
  assert.equal((await tool('remove_access', { device: people[0].paired[0].id })).isError, true); // The last app of the company.
  assert.equal((await tool('remove_access')).isError, true);

  const { url } = await call('webhook', { key });
  const posted = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ open: 41 }) });
  assert.equal(posted.status, 200);
  await widget.getByText('41', { exact: true }).waitFor({ timeout: 10_000 });

  // A list: the expanded widget shows each row with its note, and a tap on a row opens its address.
  const issue = 'https://github.com/acme/shop/issues/18';
  const issues = [{ title: 'Checkout fails for some cards', detail: 'shop #18 · 3 days', note: 'Ann: I can reproduce it with a test card.', url: issue, urgent: true },
    { title: 'Receipts show no tax', detail: 'shop #21 · 2 days', note: 'Ben: Waiting for the tax table.', url: 'javascript:alert(1)' }];
  const waiting = await call('save_widget', { title: 'Open over a day', data: { open: 2, issues },
    content: { tiles: [{ kind: 'hero', label: 'Open over 24 hours', value: '{{open}}' }, { kind: 'list', label: 'Oldest first', rows: '{{issues}}' }] } });
  await page.getByTestId(`widget-${waiting.key}`).click();
  const list = page.getByTestId('full-widget');
  await list.getByText('Ann: I can reproduce it with a test card.').waitFor({ timeout: 10_000 });
  await list.getByText('Ben: Waiting for the tax table.').waitFor();
  assert.equal(await list.getByRole('link').count(), 1, 'only the row with an https address is a link');
  await page.evaluate(() => { const w = window as unknown as { opened: string[]; open: (url: string) => null }; w.opened = []; w.open = (url) => { w.opened.push(url); return null; }; });
  await list.getByRole('link', { name: /Checkout fails for some cards/ }).click();
  assert.deepEqual(await page.evaluate(() => (window as unknown as { opened: string[] }).opened), [issue]);
  if (process.env.JOURNEY_SHOTS) for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.JOURNEY_SHOTS}/rows-after-${colorScheme}.png` });
  }
  await page.getByTestId('session-close').click();
  await list.waitFor({ state: 'detached' });

  // The people sheet lists the company and asks for no name.
  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-Invite People').click();
  await page.getByTestId('people-Hal').getByText('You').waitFor();
  assert.equal(await page.getByTestId('people').locator('input').count(), 0);

  const before = (await call('people')).people[0].paired.map((one: { id: string }) => one.id);
  const other = await newPage();
  try {
    await other.goto((await call('invite')).url);
    await other.getByRole('button', { name: 'Pair This Browser' }).click();
    await other.getByText('This browser is paired.').waitFor({ timeout: 60_000 });
    await other.getByRole('button', { name: 'Open My Widgets' }).click();

    // A widget that is open stays open when it leaves the list.
    await other.getByTestId(`widget-${key}`).click();
    await other.getByTestId('full-widget').getByText('41', { exact: true }).waitFor();
    await call('remove_widget', { key });
    await other.getByRole('button', { name: 'Add to My Widgets' }).click();
    await other.getByRole('button', { name: 'Add to Home Screen', exact: true }).waitFor();
    await other.getByTestId('session-close').click();
    // The widget closes with an animation, and then the app goes back in the history. A reload before that is cancelled.
    await other.waitForFunction(() => !window.history.state?.widget);
    await call('save_widget', { key, content, data: { open: 42 } });
    await other.getByTestId(`widget-${key}`).getByText('42', { exact: true }).waitFor({ timeout: 10_000 });
    const added = (await call('people')).people[0].paired.find((one: { id: string; agent: boolean }) => !one.agent && !before.includes(one.id));
    await call('remove_access', { device: added.id });
    await other.reload();
    await other.getByTestId('start-company').waitFor({ timeout: 60_000 });
  } finally { await other.context().close(); }

  // MCP says what the runs cost, and the company says what it is for.
  await call('save_widget', { key, line: 'Checked', usage: { model: 'claude-opus-5-5', cost_usd: 1.25 } });
  const now = Date.now() / 1000;
  await call('record_usage', { run: 'fix-1', client: 'Claude Code', model: 'claude-opus-5-5', started_at: now - 60, ended_at: now, cost_usd: 2 });
  assert.equal((await call('spend', { range: 'week' })).total.known_usd, 3.25); // A minute after midnight, a day has only one of the two.
  await call('set_company_settings', { vision: 'Every shop sells online.' });
  assert.equal((await call('company_settings')).settings.vision, 'Every shop sells online.');
  assert.equal((await tool('company_settings', { vision: 'No.' })).isError, true); // The tool that reads changes nothing.
  await page.goto(site);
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

  await protocol(page, site, 'Globex');
  await handoff(page, site, 'Globex');

  await page.reload();
  await page.getByTestId('company-menu').click();
  await page.getByTestId('sign-out').click();
  await page.getByText(/Globex and all its data are erased/).waitFor();
  await page.getByTestId('menu-Sign Out').click();
  await page.getByTestId('start-company').waitFor();
  const gone = await tool('bento').catch(() => null); // 401: the company and the connector are gone.
  assert.equal(gone, null);
  assert.deepEqual(tunnels, []);
  assert.deepEqual(plans, [], 'the app asks for a plan that this server does not sell');
}));
