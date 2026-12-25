import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import type { Page } from 'playwright-core';
import { client, handoff, protocol } from './connector';
import { journey, newPage, site, useScratch } from './scratch';

process.env.SCRATCH_MINUTE_MS = '6000'; // The scheduled refresh below is due in 6 seconds, not 60.
useScratch();

// A company from the first tap to an agent, a second person and a webhook. Its browsers open no tunnel to a Mac.
// The tools of an MCP client that the person of this browser lets in.
async function connected(page: Page) {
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
  return { tool, call };
}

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

  const { tool, call } = await connected(page);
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

  // The agent invites, lists and removes people and devices. The links that it makes open the app.
  for (const args of [{ name: 'Kim' }, {}]) {
    const guest = await newPage();
    await guest.goto((await call('invite', args)).url);
    await guest.getByRole('button', { name: 'Pair this browser' }).click();
    await guest.getByText('This browser is paired.').waitFor({ timeout: 60_000 });
    const { people: [me, kim] } = await call('people');
    if (kim) await call('remove_access', { person: kim.id });
    else await call('remove_access', { device: me.paired.at(-1).id });
    await guest.context().close();
  }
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

  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-Invite people').click();
  await page.getByTestId('people-name').fill('Ida');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const invite = await page.getByTestId('people-invite').getByTestId('connect-link').innerText();
  const other = await newPage();
  try {
    await other.goto(invite);
    await other.getByRole('button', { name: 'Pair this browser' }).click();
    await other.getByText('This browser is paired.').waitFor({ timeout: 60_000 });
    await other.getByTestId('connector').getByText(site + '/mcp', { exact: true }).waitFor();
    await other.getByRole('button', { name: 'Open my widgets' }).click();

    // Everyone invites a new person, and only the lead changes one who is here.
    await other.getByTestId('company-menu').click();
    await other.getByTestId('menu-Invite people').click();
    await other.getByTestId('people-name').fill('Max');
    await other.getByRole('button', { name: 'Invite someone' }).click();
    await other.getByTestId('people-invite').getByText('Invite for Max').waitFor();
    await other.getByRole('button', { name: 'Back to people' }).click();
    await other.getByTestId('people-Max').waitFor();
    assert.equal(await other.getByTestId('people-Max').getAttribute('role'), null);
    await other.reload();

    // The agent of a second person finds the widget and adds it. A widget that is open stays open when it leaves the list.
    const { call: ask } = await connected(other);
    const [{ id: member }] = (await ask('bento')).people;
    const found = (await ask('bento', { member })).widgets.find((one: { title: string }) => one.title === 'Open orders');
    await ask('add_widget', { key: found.id });
    await other.getByTestId(`widget-${key}`).click();
    await other.getByTestId('full-widget').getByText('41', { exact: true }).waitFor();
    await ask('remove_widget', { key });
    await other.getByRole('button', { name: 'Add to my widgets' }).click();
    await other.getByRole('button', { name: 'Add to Home Screen', exact: true }).waitFor();
    await other.getByTestId('session-close').click();
    // The widget closes with an animation, and then the app goes back in the history. A reload before that is cancelled.
    await other.waitForFunction(() => !window.history.state?.widget);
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

  // MCP says what the runs cost, and the company says what it is for.
  await call('save_widget', { key, line: 'Checked', usage: { model: 'claude-opus-5-5', cost_usd: 1.25 } });
  const now = Date.now() / 1000;
  await call('record_usage', { run: 'fix-1', client: 'Claude Code', model: 'claude-opus-5-5', started_at: now - 60, ended_at: now, cost_usd: 2 });
  assert.equal((await call('spend', { range: 'day' })).total.known_usd, 3.25);
  await call('company_settings', { vision: 'Every shop sells online.' });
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
  await page.getByTestId('menu-Remove this device').click();
  await page.getByText(/Globex and all its data are erased/).waitFor();
  await page.getByTestId('menu-Remove this device').click();
  await page.getByTestId('start-company').waitFor();
  const gone = await tool('bento').catch(() => null); // 401: the company and the connector are gone.
  assert.equal(gone, null);
  assert.deepEqual(tunnels, []);
}));
