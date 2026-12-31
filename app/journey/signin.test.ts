import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, request as send, type Server } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fromBase32, toBase64Url, toHex } from '../lib/tunnel';
import { client, connected } from './connector';
import { site, startScratch, stopScratch } from './scratch';
import { sells, store } from './store';

// People sign in at the server with GitHub (docs/company.md): the account finds their company, or they name its address. A
// GitHub Enterprise Server that this test plays says who the person is and which organizations they are in. The same
// server plays the store of the plan.
const GITHUB = 'http://127.0.0.1:8796';
interface Account { id: number; login: string; name: string | null; orgs: string[] }
const ORGS = ['acme', 'globex', 'initech', 'umbra', 'hooli', 'vandelay', 'wayne'];
let account: Account;
let seen: { redirect_uri?: string; scope?: string; secret?: string } = {};
let installed = ''; // The organization that installed the GitHub App.
let github: Server, service: ChildProcess, browser: Browser;
const unsold = process.env.SCRATCH_SERVICE === 'node' && 'A company on your own computer has no plan.';

before(async () => {
  github = createServer(async (request, response) => {
    const url = new URL(request.url!, GITHUB), bearer = request.headers.authorization;
    const answer = (status: number, body: object) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/login/oauth/authorize') {
      seen = { redirect_uri: url.searchParams.get('redirect_uri')!, scope: url.searchParams.get('scope')! };
      const back = new URL(seen.redirect_uri!);
      back.search = String(new URLSearchParams({ code: 'code-of-' + account.login, state: url.searchParams.get('state')! }));
      return void response.writeHead(302, { Location: back.href }).end();
    }
    if (url.pathname === '/login/oauth/access_token') {
      let text = '';
      for await (const part of request) text += part;
      const body = JSON.parse(text);
      seen.secret = body.client_secret;
      return answer(200, body.code === 'code-of-' + account.login && body.client_id.startsWith('scratch') ? { access_token: 'token-of-' + account.login } : { error: 'bad_verification_code' });
    }
    if (url.pathname === '/apps/coconuts/installations/new/permissions') {
      const at = Number(url.searchParams.get('suggested_target_id')) - 100, state = url.searchParams.get('state')!, back = (more: object) => `${site}/connect/github/callback?${new URLSearchParams({ state, code: 'code-of-' + account.login, ...more })}`.replace(/&/g, '&amp;');
      return void response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<p>Install Coconuts on ${ORGS[at]}</p><a href="${back({ setup_action: 'request' })}">Request</a> <a href="${back({ installation_id: '900', setup_action: 'install' })}">Install</a>`);
    }
    // Two services of the sources, each at the path of its own host: Google with a client of this server, and Linear without one.
    const [, host, at] = /^\/((?:[a-z0-9]+\.)+(?:com|app))(\/.*)$/.exec(url.pathname) ?? [];
    if (host) {
      let text = '';
      for await (const part of request) text += part;
      const linear = host === 'mcp.linear.app', own = linear ? 'https://mcp.linear.app' : 'https://accounts.google.com', source = linear ? own + '/mcp' : 'https://gmailmcp.googleapis.com/mcp/v1';
      if (at.startsWith('/.well-known/oauth-protected-resource')) return answer(200, { resource: source, authorization_servers: [own] });
      if (at.startsWith('/.well-known/')) return answer(200, { issuer: own, authorization_endpoint: own + '/authorize', token_endpoint: linear ? own + '/token' : 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['S256'],
        ...(linear ? { registration_endpoint: own + '/register', token_endpoint_auth_methods_supported: ['none'] } : { token_endpoint_auth_methods_supported: ['client_secret_post'], authorization_response_iss_parameter_supported: true }) });
      if (at === '/register') return answer(201, { client_id: 'linear-1' });
      if (at === '/authorize') {
        const given = url.searchParams, back = (more: object) => `${given.get('redirect_uri')}?${new URLSearchParams({ state: given.get('state')!, iss: own, ...more })}`.replace(/&/g, '&amp;');
        const code = (scope: string | null) => '4/0A.' + Buffer.from(JSON.stringify({ challenge: given.get('code_challenge'), scope })).toString('base64url');
        return void response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<p>Coconuts wants access</p><a href="${back({ error: 'access_denied' })}">Cancel</a> <a href="${back({ code: code('openid') })}">Without the box</a> <a href="${back({ code: code(given.get('scope')) })}">Allow</a>`);
      }
      if (at === '/token') {
        const form = new URLSearchParams(text), { challenge, scope } = JSON.parse(Buffer.from(form.get('code')!.slice(5), 'base64url').toString());
        if (form.get('client_secret') !== (linear ? null : 'scratch') || challenge !== createHash('sha256').update(form.get('code_verifier')!).digest('base64url')) return answer(400, { error: 'invalid_grant' });
        return answer(200, { access_token: 'key-of-' + host, refresh_token: 'later', expires_in: 3600, ...(scope && { scope }) });
      }
      if (!bearer) return answer(401, {});
      const { id, method } = JSON.parse(text), mail = (subject: string, sender: string, date: string) => ({ id: date, messageCount: 1, viewUrl: 'https://mail.google.com/mail/#all/1', messages: [{ subject, sender, date }] });
      const threads = [mail('Where is my order?', 'ana@juno.example', '2026-12-30T14:05:00Z'), mail('I need an invoice', 'bo@juno.example', '2026-12-30T09:40:00Z'), mail('The download stops at half', 'cleo@juno.example', '2026-12-29T18:12:00Z'), mail('Change my address', 'dev@juno.example', '2026-12-29T11:02:00Z'), mail('Refund for a double payment', 'eli@juno.example', '2026-12-28T16:30:00Z')];
      return answer(200, { jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: linear ? 'list_issues' : 'search_threads', annotations: { readOnlyHint: true } }] }
        : method === 'tools/call' ? { structuredContent: linear ? { issues: [{}, {}, {}] } : { threads } } : {} });
    }
    if (url.pathname.endsWith('/installation')) return answer(installed ? 200 : 404, {});
    if (request.method === 'DELETE') return answer(204, {});
    if (url.pathname === '/api/v3/app/installations/900/access_tokens') return answer(201, { token: 'key-900' });
    if (url.pathname === '/mcp/') {
      let text = '';
      for await (const part of request) text += part;
      const { id, method } = JSON.parse(text);
      if (bearer !== 'Bearer key-900') return answer(401, {});
      return answer(200, { jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'search_issues', annotations: { readOnlyHint: true } }] } : { structuredContent: { total_count: 12 } } });
    }
    if (await sells(request, response)) return;
    if (bearer !== 'Bearer token-of-' + account?.login) return answer(401, {}); // The company checks an account only after an hour.
    if (url.pathname === '/api/v3/user/installations') return answer(200, { installations: [{ id: 900, account: { id: 100 + ORGS.indexOf(installed), login: installed } }] });
    if (url.pathname === '/api/v3/user/installations/900/repositories') return answer(200, { repositories: [{ id: 1 }, { id: 2 }] });
    if (url.pathname === '/api/v3/user') return answer(200, { id: account.id, login: account.login, name: account.name });
    if (url.pathname === '/api/v3/user/memberships/orgs') return answer(200, account.orgs.map((login) => ({ state: 'active', organization: { id: 100 + ORGS.indexOf(login), login } })));
    if (url.pathname.startsWith('/api/v3/orgs/')) return ORGS.includes(url.pathname.slice(13)) ? answer(200, {}) : answer(404, {});
    answer(404, {});
  }).listen(8796, '127.0.0.1');
  process.env.DEMO_PASSWORD_HASH = createHash('sha256').update('sample data').digest('hex');
  service = await startScratch(['--sign-in', GITHUB, '--checkout', GITHUB]);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
}, { timeout: 420_000 });

after(async () => {
  await browser?.close();
  if (service) await stopScratch(service);
  github?.close();
});

// An open page goes on asking for updates, and the server limits the requests of one address.
afterEach(() => { store.silent = store.ended = false; return Promise.all(browser.contexts().map((context) => context.close())); });

const hal: Account = { id: 7, login: 'hal', name: 'Hal Jordan', orgs: ['acme'] };
const ada: Account = { id: 8, login: 'ada', name: null, orgs: ['acme', 'globex'] };

const open = async (): Promise<Page> => {
  const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await page.goto(site);
  await page.getByTestId('sign-in').waitFor({ timeout: 60_000 });
  return page;
};
// The second choice: the address of the company, then the account.
const signIn = async (who: Account, company: string, page?: Page): Promise<Page> => {
  account = who;
  page ??= await open();
  await page.getByTestId('sign-in-others').click();
  await page.getByTestId('sign-in-company').fill(company);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByText(`${company}.companies.example`).waitFor();
  await page.getByRole('button', { name: 'Continue with GitHub' }).click();
  return page;
};
const people = async (page: Page, ...names: string[]) => {
  await page.reload();
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-Invite People').click();
  for (const name of names) await page.getByTestId('people-' + name).waitFor();
  return page.locator('[data-testid^="people-"]:not(input)').count();
};

test('a person takes an address for their organization, and its members sign in to one company', { timeout: 300_000 }, async () => {
  account = hal;
  const first = await open();
  if (process.env.JOURNEY_SHOTS) {
    mkdirSync(process.env.JOURNEY_SHOTS, { recursive: true });
    await first.getByTestId('sign-in-others').click();
    await first.screenshot({ path: `${process.env.JOURNEY_SHOTS}/address-light.png` });
    await first.getByTestId('sign-in-company').fill('acme');
    await first.getByRole('button', { name: 'Continue', exact: true }).click();
    for (const colorScheme of ['light', 'dark'] as const) {
      await first.emulateMedia({ colorScheme });
      await first.screenshot({ path: `${process.env.JOURNEY_SHOTS}/sign-in-${colorScheme}.png` });
    }
    await first.emulateMedia({ colorScheme: 'light' });
    await first.getByTestId('sign-in-any').click();
  }
  await signIn(hal, 'acme', first);
  await first.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.deepEqual(seen, { redirect_uri: site + '/signin/github/callback', scope: 'read:org', secret: 'scratch' });
  assert.equal(new URL(first.url()).hash, '', 'the code that paired this browser stays in the address');

  // A second member comes into the same company, with the name of the account when it has no display name.
  const second = await signIn(ada, 'acme');
  await second.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await people(first, 'ada', 'Hal Jordan'), 2);
  // Members need no invite, so the sheet gives the address of the company and asks for no name.
  await first.getByTestId('join-address').getByText('https://acme.companies.example').waitFor();
  assert.equal(await first.getByTestId('people-name').count(), 0);

  // The same account on another browser is the same person, not a third one.
  await (await signIn(hal, 'acme')).getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await people(first, 'ada', 'Hal Jordan'), 2);

  // A swipe to the left goes from your own list to the list of the next person. A widget of that list can go in yours.
  const { call } = await connected(second, site, 'acme');
  const { key } = await call('save_widget', { title: 'Open orders', content: { tiles: [{ kind: 'hero', label: 'Orders', value: 37 }] } });
  await first.reload();
  const mine = first.locator('[data-testid^="list-"]').first(), theirs = first.locator('[data-testid^="list-"]').nth(1);
  await theirs.getByTestId(`widget-${key}`).waitFor({ state: 'attached', timeout: 60_000 });
  assert.equal(await mine.getByTestId(`widget-${key}`).count(), 0);
  const orders = first.getByRole('button', { name: /^Open orders/ }); // By its role: a list out of view has none.
  assert.equal(await orders.count(), 0);
  await first.getByTestId('lists').hover();
  await first.mouse.wheel(430, 0);
  await orders.waitFor();
  // The same list stays in view when the window gets wider and narrower.
  const { width, height } = first.viewportSize()!;
  for (const wide of [1200, width]) {
    await first.setViewportSize({ width: wide, height });
    await first.waitForFunction(([page, wide]) => { const { x, width } = (page as Element).getBoundingClientRect(); return Math.abs(x) < 1 && width === wide; },
      [await theirs.elementHandle(), wide] as const);
  }
  await orders.click();
  await first.getByRole('button', { name: 'Add to My Widgets' }).click();
  await first.getByRole('button', { name: 'Add to Home Screen', exact: true }).waitFor();
  await first.getByTestId('session-close').click();
  await mine.getByTestId(`widget-${key}`).waitFor({ state: 'attached' });
});

test('the first person of a company pays for its people without leaving the app', { timeout: 300_000, skip: unsold }, async () => {
  const page = await open();
  await page.getByText('A company pays $4 a month for each person.').waitFor();
  await signIn(hal, 'acme', page);
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  const plan = page.getByTestId('plan'), checkout = page.frameLocator('[title="Checkout"]');
  // On a slow line too, the panel opens with the plan in it. A plan that comes later moves "Copy link" from under the pointer.
  await page.route(site + '/**', async (route) => { await new Promise((done) => setTimeout(done, 200)); await route.continue(); });
  assert.equal(await people(page, 'ada', 'Hal Jordan'), 2);
  assert.equal(await plan.count(), 1);
  await page.unroute(site + '/**');
  const sheet = page.getByRole('dialog').getByTestId('checkout'); // A sheet is the dialog, and takes the keys, after it has faded in.
  await plan.getByText('2 people now: $8 a month, plus tax where it applies.').waitFor();
  const pay = plan.getByRole('button', { name: 'Pay for 2 People' });
  await pay.click();
  await sheet.getByText('127.0.0.1:8796 takes the payment').waitFor();
  assert.equal(await checkout.getByLabel('Seats').inputValue(), '2');
  // Escape closes the checkout, and the panel under it stays.
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.ok(await pay.evaluate((button) => button === document.activeElement));

  // The payer takes one seat. The form has the look of the app, and what is filled in stays when that look changes. The
  // payment closes the sheet.
  await pay.click();
  await checkout.locator('.stripe').getByLabel('Seats').fill('1');
  await page.emulateMedia({ colorScheme: 'dark' });
  await checkout.locator('.night').getByRole('button', { name: 'Pay' }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.emulateMedia({ colorScheme: 'light' });
  await plan.getByText('Paid for 1 of 2 people').waitFor();
  assert.equal(store.seats, 1);

  // The payer adds a seat, also without leaving the app. The button that opened the sheet is gone then, so the words of the
  // plan have the focus.
  const subscription = page.frameLocator('[title="Subscription"]'), press = (name: string) => subscription.getByRole('button', { name }).click();
  await plan.getByText('1 person has no seat yet.').waitFor();
  await plan.getByRole('button', { name: 'Add 1 Seat' }).click();
  await sheet.getByText('127.0.0.1:8796 takes the payments').waitFor();
  assert.equal(await subscription.locator('.stripe').getByLabel('Seats').inputValue(), '2');
  // It costs more, so the store asks by email first. The sheet closes when the payer comes back from there.
  await Promise.all([page.waitForResponse((answer) => answer.url().includes('press=Save')), press('Save')]);
  assert.deepEqual([store.seats, store.asked, await sheet.isVisible()], [1, 2, true]);
  store.seats = store.asked;
  await page.waitForFunction(() => window.dispatchEvent(new Event('focus')) && !document.querySelector('[title="Subscription"]'));
  await sheet.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.textContent === 'Paid for 2 people');
  assert.equal(store.seats, 2);

  // A new card changes no plan: the app asks the server again, and the sheet stays with the answer of the store.
  const asked = () => page.waitForResponse((answer) => answer.request().method() === 'POST' && answer.url().endsWith('/v1/plan'));
  const manage = plan.getByRole('button', { name: 'Manage Subscription' });
  await manage.click();
  await Promise.all([asked().then(asked), press('New card')]);
  // The page is open for a short time only. Then the sheet waits for a new one, and has nothing of the old one.
  store.session = '';
  await page.route('**/v1/plan/manage', async (route) => { await sheet.getByTestId('juggle').waitFor(); await route.continue(); });
  await press('Cancel subscription');
  await press('Cancel subscription');
  await plan.getByText(/^Paid for 2 people until /).waitFor();
  await plan.getByRole('button', { name: 'Restart' }).click();
  await press('Restart subscription');
  await plan.getByText('Paid for 2 people', { exact: true }).waitFor();
  // A page that is expired from the start does not come again by itself.
  const late = page.getByText('The page did not open here. A new tab emails you a link first.'), old = GITHUB + '/subscriptions/membership/manage?manage_session=old';
  await page.route('**/v1/plan/manage', (route) => route.fulfill({ json: { manage: old } }), { times: 1 });
  await manage.click();
  await late.waitFor();
  await page.getByTestId('checkout-close').click();
  // The store does not open the page for the app now.
  store.silent = true;
  await manage.click();
  await late.waitFor();
  const [membership] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Open in New Tab' }).click()]);
  await membership.waitForURL(GITHUB + '/subscriptions/membership/manage');
  // The subscription is over while its page is open: the sheet closes, and the company can pay again.
  store.silent = false;
  await manage.click();
  await subscription.getByRole('button', { name: 'Save' }).waitFor();
  store.ended = true;
  await press('Save');
  await sheet.waitFor({ state: 'detached' });
  await plan.getByRole('button', { name: 'Pay for 2 People' }).waitFor();

  // Nobody else sees it.
  const other = await signIn(ada, 'acme');
  await other.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await people(other, 'ada', 'Hal Jordan'), 2);
  assert.equal(await other.getByTestId('plan').count(), 0);
});

test('a checkout that does not open in the app opens in a tab, and the last device says who still pays', { timeout: 300_000, skip: unsold }, async () => {
  const page = await signIn({ id: 12, login: 'lee', name: 'Lee', orgs: ['initech'] }, 'initech');
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  await people(page, 'Lee');
  store.silent = true;
  await page.getByRole('button', { name: 'Pay for 1 Person' }).click();
  const tab = page.context().waitForEvent('page');
  await page.getByRole('button', { name: 'Open in New Tab' }).click();
  await (await tab).getByRole('button', { name: 'Pay' }).click();
  await page.getByText('Paid for 1 person').waitFor();
  await page.getByRole('button', { name: 'Done' }).click();

  const leave = async () => {
    await page.getByTestId('company-menu').click();
    await page.getByTestId('sign-out').click();
    await page.getByText('all its data are erased for good. The subscription goes on until the person who paid cancels it. If that was you, cancel it first.', { exact: false }).waitFor();
  };
  await leave();
  const membership = page.context().waitForEvent('page');
  await page.getByTestId('menu-Cancel Subscription').click();
  await (await membership).waitForURL(GITHUB + '/subscriptions/membership/manage');
  await page.getByTestId('company-menu').click();
  await page.getByTestId('delete-account').click();
  await page.getByText('This does not cancel the subscription. If you pay for it, cancel it first.', { exact: false }).waitFor();
  assert.equal(await page.getByTestId('menu-Cancel Subscription').count(), 1);
  await page.getByTestId('menu-Keep Account').click();
  await leave();
  await page.getByTestId('menu-Sign Out').click();
  await page.getByTestId('sign-in').waitFor();
});

test('the person who pays keeps the plan when the first person comes back, and cancels it before they leave', { timeout: 300_000, skip: unsold }, async () => {
  const enter = async (id: number, name: string, before?: Page) => {
    const page = await signIn({ id, login: name.toLowerCase(), name, orgs: ['wayne'] }, 'wayne', before);
    await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
    return page;
  };
  const leave = async (page: Page) => {
    await page.getByTestId('company-menu').click();
    await page.getByTestId('sign-out').click();
  };
  const out = async (page: Page) => {
    await page.getByTestId('menu-Sign Out').click();
    await page.getByTestId('sign-in').waitFor();
  };
  const first = await enter(13, 'Ida'), page = await enter(14, 'Max');
  await leave(first);
  await out(first);
  await people(page, 'Max');
  await page.getByRole('button', { name: 'Pay for 1 Person' }).click();
  await page.frameLocator('iframe[title="Checkout"]').getByRole('button', { name: 'Pay' }).click();
  await page.getByText('Paid for 1 person').waitFor();
  await enter(13, 'Ida', first);
  await people(page, 'Ida', 'Max');
  await page.getByText('Paid for 1 of 2 people').waitFor();
  await page.getByRole('button', { name: 'Add 1 Seat' }).waitFor();
  await page.getByRole('button', { name: 'Done' }).click();

  // The first person did not pay, so for them the page opens in a tab, and first asks who they are.
  await people(first, 'Ida', 'Max');
  await first.getByText('A new tab opens and emails a link to the person who paid. They set the seats to 2 there.').waitFor();
  const [membership] = await Promise.all([first.context().waitForEvent('page'), first.getByRole('button', { name: 'Add 1 Seat' }).click()]);
  await membership.waitForURL(GITHUB + '/subscriptions/membership/manage');
  await first.getByRole('button', { name: 'Done' }).click();
  await leave(first);
  await out(first);

  // After the cancel the app asks again, and says that there is nothing left to pay for.
  await leave(page);
  await page.getByText('You still pay for the subscription until you cancel it. Cancel it first.', { exact: false }).waitFor();
  await page.getByTestId('menu-Cancel Subscription').click();
  const subscription = page.frameLocator('[title="Subscription"]'), question = subscription.getByRole('heading', { name: 'Cancel your subscription?' });
  await question.waitFor();
  await subscription.getByRole('button', { name: 'Keep subscription' }).click();
  await subscription.getByRole('button', { name: 'Save' }).waitFor();
  await page.getByTestId('checkout-close').click();
  await page.getByTestId('menu-Cancel Subscription').click();
  await question.waitFor();
  await subscription.getByRole('button', { name: 'Cancel subscription' }).click();
  await page.getByText(/all its data are erased for good\. The subscription is already cancelled\.$/).waitFor();
  assert.equal(await page.getByTestId('menu-Cancel Subscription').count(), 0);
  await page.getByTestId('menu-Stay Signed In').click();
  await page.getByTestId('company-menu').click();
  await page.getByTestId('delete-account').click();
  await page.getByText('The subscription is already cancelled.', { exact: false }).waitFor();
  await page.getByTestId('menu-Keep Account').click();
  await leave(page);
  await out(page);
});

test('a new address asks a person of two organizations which one it is, and then takes only its members', { timeout: 300_000 }, async () => {
  const page = await signIn(ada, 'newco');
  await page.getByText('Which organization is newco?').waitFor();
  if (process.env.JOURNEY_SHOTS) await page.screenshot({ path: `${process.env.JOURNEY_SHOTS}/which-light.png` });
  await page.getByRole('link', { name: 'globex' }).click();
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await people(page, 'ada'), 1);

  const other = await signIn(hal, 'newco');
  await other.getByText('Hal Jordan is not in the organization of newco.').waitFor();
});

test('nobody takes the address of an organization of other people, and an account with no organization has no company', { timeout: 120_000 }, async () => {
  const outside: Account = { id: 9, login: 'eve', name: 'Eve', orgs: ['initech'] }, eve = await signIn(outside, 'globex');
  await eve.getByText('The address globex is kept for the organization globex on GitHub. Coconuts does not see eve in it.', { exact: false }).waitFor();
  if (process.env.JOURNEY_SHOTS) await eve.screenshot({ path: `${process.env.JOURNEY_SHOTS}/kept-light.png` });
  // An owner let the app in, or the person was asked to join. The same sign-in goes on, with the same address.
  account = { ...outside, orgs: ['initech', 'globex'] };
  await eve.getByRole('link', { name: 'Try Again' }).click();
  await eve.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  const alone = await signIn({ id: 10, login: 'sol', name: 'Sol', orgs: [] }, 'solo');
  await alone.getByText('sol is in no organization on GitHub that Coconuts can see.', { exact: false }).waitFor();
  await alone.getByRole('link', { name: 'Back to Coconuts' }).click();
  await alone.getByTestId('sign-in').waitFor();
});

test('a sign-in with no address opens the one company of a person, asks which of several, and helps to start one', { timeout: 120_000 }, async () => {
  const find = async (who: Account) => {
    account = who;
    const page = await open();
    await page.getByRole('button', { name: 'Continue with GitHub' }).click();
    return page;
  };
  const names = (page: Page) => page.getByRole('listitem').allInnerTexts();
  const page = await find(ada);
  await page.getByText('Your companies').waitFor();
  if (process.env.JOURNEY_SHOTS) await page.screenshot({ path: `${process.env.JOURNEY_SHOTS}/companies-light.png` });
  assert.deepEqual((await names(page)).sort(), ['acme.companies.example', 'globex.companies.example', 'newco.companies.example']);
  await page.getByRole('link', { name: 'newco.companies.example' }).click();
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await people(page, 'ada'), 1); // The person who started it, not a second one.

  const one = await find(hal);
  await one.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  await one.getByTestId('company-menu').click(); // The menu names the company.
  await one.getByText('Sign Out of acme', { exact: true }).waitFor();

  // The address of a new company comes after the sign-in, and each rule of an address holds there too.
  const kim = await find({ id: 11, login: 'kim', name: 'Kim', orgs: ['umbra'] }), name = kim.getByLabel('Name before .companies.example');
  assert.equal(await name.inputValue(), 'umbra');
  await name.fill('initech');
  await kim.getByRole('button', { name: 'Continue' }).click();
  await kim.getByText('Coconuts does not see kim in it.', { exact: false }).waitFor();
  await kim.getByRole('link', { name: 'Use Another Address' }).click();
  await name.fill('Umbra');
  await kim.getByRole('button', { name: 'Continue' }).click();
  await kim.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
});

test('a signed-out person who connects an agent signs in, chooses Allow, and is done', { timeout: 120_000 }, async () => {
  const { begin, grant, redirect_uri } = await client(site), allow = (page: Page) => page.getByRole('button', { name: 'Allow' });
  const ask = async () => {
    const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
    return { page, ...await begin(page) };
  };
  account = hal;
  const { page, action } = await ask();
  await page.getByRole('button', { name: 'Continue with GitHub' }).click();
  await page.getByText('Let Claude make widgets for you in acme?').waitFor({ timeout: 60_000 });
  assert.equal((await action('finish')).status, 202, 'the sign-in alone allowed the agent');
  await allow(page).click();
  await page.waitForURL(redirect_uri + '?*');
  await grant(page.url());
  const kept = async () => { await page.goto(site); return page.evaluate(() => sessionStorage.length); };
  assert.equal(await kept(), 0, 'the request stays in the tab after Allow');
  await begin(page);
  await page.getByRole('button', { name: 'Decline' }).click();
  await page.waitForURL(redirect_uri + '?*');
  assert.equal(await kept(), 0, 'the request stays in the tab after Decline');

  // A person of several companies chooses one first, and a request that ran out says what to do.
  account = ada;
  const { page: other } = await ask();
  await other.getByRole('button', { name: 'Continue with GitHub' }).click();
  await other.getByRole('link', { name: 'newco.companies.example' }).click();
  await other.getByText('Let Claude make widgets for you in globex?').waitFor({ timeout: 60_000 });
  await other.context().clearCookies(); // The browser drops the cookie of a request with the request.
  await other.reload();
  await other.getByText('This request expired').waitFor();
  assert.equal(await allow(other).count(), 0);
  await other.getByText('claude mcp login coconuts').waitFor();
});

test('the other ways to sign in are one step behind the accounts, on the first screen and for an agent', { timeout: 60_000 }, async () => {
  const page = await open(), others = page.getByTestId('sign-in-others'), invite = page.getByPlaceholder('Or paste a pairing link'), github = page.getByRole('button', { name: 'Continue with GitHub' });
  const there = async () => {
    assert.equal(await invite.count(), 0);
    await others.press('Enter');
    await invite.waitFor();
    await page.getByTestId('pair-mac').waitFor();
    assert.equal(await github.count(), 0);
  };
  await there();
  await others.press('Enter');
  await github.waitFor();
  await (await client(site)).begin(page);
  await page.getByRole('button', { name: 'Decline' }).waitFor();
  await there();
  await page.getByTestId('phone-qr').waitFor();
  const wrong = page.getByText('This pairing link is wrong or incomplete.');
  await invite.fill(`${site}/setup#invite/abc`);
  await wrong.waitFor();
  await invite.fill('');
  await wrong.waitFor({ state: 'detached' });
  await others.click();
  await github.waitFor();
});

test('a link to a request of another device says so, and shows its code before the sign-in and on Allow', { timeout: 120_000 }, async () => {
  account = hal;
  const { action, prompt } = await (await client(site)).begin();
  const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  const warned = async () => {
    await page.getByText('Another device or browser asks for this. Allow only if you started it there and it shows this code.').waitFor({ timeout: 60_000 });
    assert.equal(await page.getByTestId('approval-code').innerText(), prompt.match);
  };
  await page.goto(`${site}/#approve/${prompt.phone}`);
  await warned();
  await page.getByRole('button', { name: 'Continue with GitHub' }).click();
  await page.getByText('Let Claude make widgets for you in acme?').waitFor({ timeout: 60_000 });
  await warned();
  assert.equal(await page.getByText('takes you back', { exact: false }).count(), 0);
  await page.getByRole('button', { name: 'Allow' }).click();
  await page.getByText('Approved', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  assert.equal((await action('finish')).status, 200);
});

test('each path of a company address opens the app with that company', { timeout: 60_000 }, async () => {
  const { hostname, port } = new URL(site);
  for (const path of ['/', '/people', '/a/b?c=1']) {
    const location = await new Promise((done, fail) => send({ hostname, port, path, headers: { host: 'acme.companies.example' } },
      (answer) => { answer.resume(); done(answer.headers.location); }).on('error', fail).end());
    assert.match(String(location), /\/#company\/acme$/, path);
  }
});

test('the phone app signs in in the browser of the phone, and only its secret pairs with the link', { timeout: 120_000 }, async () => {
  account = hal;
  const secret = 's'.repeat(43), challenge = createHash('sha256').update(secret).digest('base64url');
  const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await page.goto(`${site}/signin/github?company=acme&app=${challenge}`).catch(() => undefined);
  await page.getByText('You are signed in').waitFor();
  const link = await page.getByRole('link', { name: 'Open Coconuts' }).getAttribute('href') ?? '';
  assert.match(link, /^coconut:\/\/pair\/[a-z2-7]+$/);
  // The link holds the route of the company and the secret that pairs (lib/tunnel parseSetup).
  const data = fromBase32(link.slice('coconut://pair/'.length))!, setup = { route: toHex(data.slice(1, 33)), code: toBase64Url(data.slice(65, 97)) };
  const pair = (body: object) => fetch(`${site}/company/${setup.route}/v1/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: setup.code, device_name: 'Phone', ...body }) });
  // Another app that took the link has no secret.
  assert.equal((await pair({})).status, 401);
  assert.equal((await pair({ verifier: 'x'.repeat(43) })).status, 401);
  assert.equal((await pair({ verifier: secret })).status, 200);
  assert.equal((await pair({ verifier: secret })).status, 401, 'the link works once');

  // The same through "Start your company": the end still goes back to the app that began.
  account = { id: 12, login: 'lee', name: 'Lee', orgs: ['hooli'] };
  const fresh = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await fresh.goto(`${site}/signin/github?app=${challenge}`);
  await fresh.getByRole('button', { name: 'Continue' }).click();
  await fresh.getByText('You are signed in').waitFor();
});

test('the public link signs a person in, says what goes, and deletes the account after one question', { timeout: 120_000 }, async () => {
  account = { id: 21, login: 'uma', name: 'Uma', orgs: ['vandelay'] };
  const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage(), signs = async () => {
    await page.getByRole('button', { name: 'Continue with GitHub' }).click();
    const start = page.getByRole('button', { name: 'Continue', exact: true }), list = page.getByTestId('widget-finance').first();
    await start.or(list).first().waitFor({ timeout: 60_000 });
    if (await start.isVisible()) await start.click();
    await list.waitFor({ timeout: 60_000 });
  };
  await page.goto(site + '/delete-account');
  await page.getByText('Delete your account', { exact: true }).waitFor();
  await signs();
  await page.getByText('Delete your account and vandelay?').waitFor();
  await page.getByTestId('menu-Cancel').click();
  await page.reload(); // It asks once.
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await page.getByTestId('delete-confirm').count(), 0);
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);

  // The menu asks the same. A second person keeps the company.
  account = { id: 22, login: 'vic', name: 'Vic', orgs: ['vandelay'] };
  const other = await open();
  await other.getByRole('button', { name: 'Continue with GitHub' }).click();
  await other.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  await page.getByTestId('company-menu').click();
  await page.getByTestId('delete-account').click();
  await page.getByText('Delete your account in vandelay?').waitFor();
  await page.getByText(/^This deletes your name and your list\. It also signs out all your devices and agents\.\s+You cannot undo this\.$/).waitFor();
  await page.getByTestId('delete-confirm').click();
  await page.getByText('Your account is deleted').waitFor();
  assert.equal(await people(other, 'Vic'), 1);
  await page.reload();
  await page.getByTestId('sign-in').waitFor();
  assert.equal(await page.getByText('Your account is deleted').count(), 0);
});

test('the link for the token of a source signs a person in, and says who asked and where the token goes', { timeout: 120_000 }, async () => {
  account = { id: 31, login: 'wes', name: 'Wes', orgs: ['vandelay'] };
  const page = await open();
  const asks = page.waitForRequest((one) => /\/company\/[^/]+\/v1\//.test(one.url()) && !!one.headers().authorization);
  const enter = async (one: Page) => {
    await one.getByRole('button', { name: 'Continue with GitHub' }).click();
    const start = one.getByRole('button', { name: 'Continue', exact: true }), next = one.getByTestId('widget-finance').first().or(one.getByTestId('source')).or(one.getByText('The source is not connected'));
    await start.or(next).first().waitFor({ timeout: 60_000 });
    if (await start.isVisible()) await start.click();
    await next.first().waitFor({ timeout: 60_000 });
  };
  await enter(page);
  const asked = await asks, at = asked.url().replace(/\/v1\/.*/, '/v1/sessions/connect_source');
  const { link } = await (await fetch(at, { method: 'POST', headers: { Authorization: asked.headers().authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'hub', url: 'https://mcp.example.com/mcp' }) })).json() as { link: string };
  account = { id: 32, login: 'xia', name: 'Xia', orgs: ['vandelay'] };
  const other = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await other.goto(link);
  await other.getByText('Sign in to connect a source').waitFor();
  await enter(other);
  await other.getByText('Connect hub to vandelay').waitFor();
  assert.equal(await other.getByTestId('source-url').innerText(), 'https://mcp.example.com/mcp');
  await other.getByText('Wes asked for this. Continue only if you expected it.', { exact: false }).waitFor();
  await other.getByTestId('source-token').fill('two words');
  await other.getByRole('button', { name: 'Connect', exact: true }).click();
  await other.getByText('This is not a token. Copy it again.').waitFor();
  await other.getByRole('button', { name: 'Cancel' }).click();
  await other.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.equal(await other.evaluate(() => sessionStorage.length), 0);

  // In another company the link says so, and tells nothing about the first one.
  account = { id: 33, login: 'yan', name: 'Yan', orgs: ['umbra'] };
  const outside = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await outside.goto(link);
  await enter(outside);
  await outside.getByText(/^This link does not work in umbra\./).waitFor({ timeout: 60_000 });
});

// A person who is signed in, and what their agent asks of the company.
const entered = async (who: Account) => {
  account = who;
  const page = await open();
  const asks = page.waitForRequest((one) => /\/company\/[^/]+\/v1\//.test(one.url()) && !!one.headers().authorization);
  await page.getByRole('button', { name: 'Continue with GitHub' }).click();
  const start = page.getByRole('button', { name: 'Continue', exact: true }), first = page.getByTestId('widget-finance').first();
  await start.or(first).first().waitFor({ timeout: 60_000 });
  if (await start.isVisible()) await start.click();
  await first.waitFor({ timeout: 60_000 });
  const asked = await asks, call = async (path: string, body: object, method = 'POST') => (await fetch(asked.url().replace(/\/v1\/.*/, path), { method, headers: { Authorization: asked.headers().authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  return { page, call };
};

test('a person lets the company read GitHub on a page of GitHub, and sees no token', { timeout: 120_000 }, async () => {
  installed = '';
  const { page, call } = await entered({ id: 41, login: 'zoe', name: 'Zoe', orgs: ['hooli'] });
  const { link } = await call('/v1/sessions/connect_source', { name: 'github', url: 'https://api.githubcopilot.com/mcp/' });
  const next = async () => {
    await page.goto(link);
    await page.reload(); // The address changed only after the #.
    await page.getByText('Let hooli read GitHub').waitFor();
    assert.equal(await page.getByText(/token/i).count() + await page.getByTestId('source-token').count(), 0);
    await page.getByRole('button', { name: 'Continue to GitHub' }).click();
  };
  await next();
  await page.getByText('Install Coconuts on hooli').waitFor();
  await page.getByRole('link', { name: 'Request' }).click();
  await page.getByText('An owner must allow it').waitFor({ timeout: 60_000 });
  await next();
  await page.getByText('Install Coconuts on hooli').waitFor();
  installed = 'umbra'; // GitHub sends the person back with another organization.
  await page.getByRole('link', { name: 'Install' }).click();
  await page.getByText(/^You cannot open a repository of hooli/).waitFor({ timeout: 60_000 });
  installed = 'hooli';
  await page.goBack();
  await page.getByRole('link', { name: 'Install' }).click();
  await page.getByText('GitHub is connected').waitFor({ timeout: 60_000 });
  await page.getByText('Coconuts can read the issues and pull requests of 2 repositories.').waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  await call('/v1/sessions/display', { title: 'Open issues', content: { tiles: [{ label: 'Open', value: '{{open}}' }] }, sources: { open: { from: 'github', tool: 'search_issues', value: 'total_count' } } });
  await page.getByRole('button', { name: 'Open Coconuts' }).click();
  await page.getByText('Open issues').first().or(page.getByText('12', { exact: true }).first()).first().waitFor({ timeout: 60_000 });
  // The code of GitHub stays in no address and in no storage.
  assert.doesNotMatch(page.url(), /code-of-zoe/);

  for (const [given, at] of [['?state=x&code=1', '/'], [`?state=${'a'.repeat(64)}&installation_id=0x1&code=%0d%0a`, `/#source/${'a'.repeat(64)}//`]])
    assert.equal((await fetch(site + '/connect/github/callback' + given, { redirect: 'manual' })).headers.get('location'), site + at);
});

test('a person lets the company read their support mail on a page of Google, and sees no token', { timeout: 120_000 }, async () => {
  const { page, call } = await entered({ id: 42, login: 'uma', name: 'Uma', orgs: ['wayne'] });
  const shot = async (name: string) => {
    if (process.env.JOURNEY_SHOTS) for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(1500); // A widget opens, and changes its colors, with a motion.
      await page.screenshot({ path: `${process.env.JOURNEY_SHOTS}/${name}-${colorScheme}.png` });
    }
  };
  const asks = async (name: string, url: string) => {
    await page.goto((await call('/v1/sessions/connect_source', { name, url })).link);
    await page.reload(); // The address changed only after the #.
  };
  const next = async (name: string, choice: string) => {
    await page.getByText(`Let wayne read ${name}`).waitFor({ timeout: 60_000 });
    assert.equal(await page.getByText(/token/i).count() + await page.getByTestId('source-token').count(), 0);
    await page.getByRole('button', { name: `Continue to ${name}` }).click();
    await page.getByRole('link', { name: choice, exact: true }).click();
  };
  await asks('gmail', 'https://gmailmcp.googleapis.com/mcp/v1');
  await page.getByText('Coconuts reads from gmailmcp.googleapis.com and changes nothing there.', { exact: false }).waitFor({ timeout: 60_000 });
  await shot('gmail');
  await next('Gmail', 'Cancel');
  await page.getByText('Nothing is connected. To try again, continue to Gmail.').waitFor({ timeout: 60_000 });
  await shot('gmail-cancelled');
  await next('Gmail', 'Without the box');
  await page.getByText('Coconuts cannot read it yet.', { exact: false }).waitFor({ timeout: 60_000 });
  await shot('gmail-wrong');
  await next('Gmail', 'Allow');
  await page.getByText('Gmail is connected').waitFor({ timeout: 60_000 });
  await shot('gmail-connected');
  assert.doesNotMatch(page.url(), /4\/0A/);
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  // Any other service goes the same way, with no setup of this server.
  await asks('linear', 'https://mcp.linear.app/mcp');
  await shot('linear');
  await next('Linear', 'Allow');
  await page.getByText('Linear is connected').waitFor({ timeout: 60_000 });

  // The widget is the example of docs/mcp.md.
  const example = JSON.parse(/The emails that wait, and how many\.[^`]*```json\n([^]*?)\n```/.exec(readFileSync('../docs/mcp.md', 'utf8'))![1]);
  const { key } = await call('/v1/sessions/display', example);
  await call(`/v1/bento/${key}`, { size: 'large' }, 'PUT');
  await page.getByRole('button', { name: 'Open Coconuts' }).click();
  await page.getByText('Where is my order?').first().waitFor({ timeout: 60_000 });
  await shot('support-list');
  await page.getByText('Where is my order?').first().click();
  await page.getByText('eli@juno.example · Dec 28').first().waitFor({ timeout: 60_000 });
  await shot('support');
  assert.equal((await call('/v1/sessions/connect_source', { name: 'gmail', off: true })).sources.length, 1);

  const state = 'a'.repeat(64);
  for (const [given, at] of [['?state=x&code=1', '/'], [`?state=${state}&code=4%2F0A&scope=x&iss=https%3A%2F%2Faccounts.google.com`, `/#source/${state}/https%3A%2F%2Faccounts.google.com/4%2F0A`], [`?state=${state}&code=%0d%0a`, `/#source/${state}//`], [`?state=${state}&error=invalid_scope`, `/#source/${state}/refused/`], [`?state=${state}&error=access_denied&iss=https%3A%2F%2Faccounts.google.com`, `/#source/${state}//`]])
    assert.equal((await fetch(site + '/connect/source/callback' + given, { redirect: 'manual' })).headers.get('location'), site + at);
});

test('a made-up answer, an unknown account kind and a bad address are refused', { timeout: 120_000 }, async () => {
  account = hal;
  for (const cookie of ['', `coconut-signin-github=${'a'.repeat(43)}.acme.`]) {
    const answer = await fetch(`${site}/signin/github/callback?code=code-of-hal&state=${'b'.repeat(43)}`, { redirect: 'manual', headers: { cookie } });
    assert.equal(answer.status, 400);
    assert.equal(answer.headers.get('location'), null);
  }
  // The answer for one address does not open another.
  const begun = await fetch(`${site}/signin/github?company=acme`, { redirect: 'manual' });
  const state = new URL(begun.headers.get('location')!).searchParams.get('state')!, cookie = begun.headers.get('set-cookie')!.split(';')[0];
  const moved = await fetch(`${site}/signin/github/callback?code=code-of-hal&state=${state}`, { redirect: 'manual', headers: { cookie: cookie.replace('.acme.', '.newco.') } });
  assert.equal(moved.status, 400);
  for (const name of ['google', 'constructor', '__proto__']) assert.equal((await fetch(`${site}/signin/${name}`, { redirect: 'manual' })).status, 404, name);
  for (const path of ['/signin/github?company=', '/signin/github?company=www', '/signin/github?company=A_b']) assert.equal((await fetch(site + path, { redirect: 'manual' })).status, 400, path);
  assert.equal((await fetch(site + '/signin/github?company=acme', { redirect: 'manual', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await fetch(site + '/signin/github?company=acme&app=1', { redirect: 'manual' })).status, 400);
  // Chrome on Android says `cross-site` for the address that the phone app opens.
  assert.equal((await fetch(`${site}/signin/github?company=acme&app=${'a'.repeat(43)}`, { redirect: 'manual', headers: { 'sec-fetch-site': 'cross-site' } })).status, 302);
});

test('a reviewer opens the demo company with a login and a password', { timeout: 300_000 }, async () => {
  const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await page.goto(site + '/signin/demo');
  await page.getByLabel('Login').fill('demo');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByText('The login or the password is wrong.').waitFor();
  await page.getByLabel('Login').fill('demo');
  await page.getByLabel('Password').fill('sample data');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(await people(page, 'Sam'), 1);
});

// Every way to the last step of a sign-in, with the address of its end in the hands of somebody else.
const wide = async () => (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
const review = async (page: Page) => {
  await page.goto(site + '/signin/demo');
  await page.getByLabel('Login').fill('demo');
  await page.getByLabel('Password').fill('sample data');
  await page.getByRole('button', { name: 'Sign In' }).click();
};
const paired = (page: Page) => page.evaluate(() => localStorage.getItem('coconuts.pairing'));
const shot = (page: Page, name: string) => process.env.JOURNEY_SHOTS ? page.screenshot({ path: `${process.env.JOURNEY_SHOTS}/${name}.png` }) : undefined;

test('the address at the end of a sign-in signs in nobody in another browser, and neither does a code in it', { timeout: 120_000 }, async () => {
  const page = await open(), ends: string[] = [];
  page.on('response', (response) => { if (response.headers().location?.includes('#signed/')) ends.push(response.headers().location); });
  await signIn(hal, 'acme', page);
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  await review(page); // A browser that is signed in already stays so.
  await page.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
  assert.deepEqual(ends, [`${site}/#signed/github`, `${site}/#signed/demo`]);
  assert.equal(JSON.parse((await paired(page))!).macName, 'acme');
  const link: string = await page.evaluate(async () => {
    const { route, token } = JSON.parse(localStorage.getItem('coconuts.pairing')!);
    return (await (await fetch(`/company/${route}/v1/device/invite`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}' })).json()).link;
  });
  for (const end of [...ends, `${site}/#signed/${link.slice('coconut://pair/'.length)}`]) {
    const other = await wide();
    await other.goto(end);
    await other.getByTestId('sign-in').waitFor({ timeout: 60_000 });
    if (ends.includes(end)) await other.getByText('The last sign-in didn’t finish.').waitFor().then(() => shot(other, 'over-first-light'));
    else await other.waitForTimeout(1000);
    assert.equal(await other.getByRole('button', { name: 'Try Again' }).count(), 0);
    assert.equal(await paired(other), null, end);
    assert.equal(new URL(other.url()).hash, '');
  }
});

test('a sign-in whose last step fails goes on with Try Again, on the first screen and for an agent', { timeout: 180_000 }, async () => {
  account = hal;
  const { begin } = await client(site);
  for (const [name, end, done] of [
    ['first', review, (page: Page) => page.getByTestId('widget-finance').first()],
    ['agent', (page: Page) => page.getByRole('button', { name: 'Continue with GitHub' }).click(), (page: Page) => page.getByText('Let Claude make widgets for you in acme?')],
  ] as const) {
    const page = await wide();
    let tries = 0;
    if (name === 'agent') await begin(page);
    await page.route('**/signin/*/pair', (route) => ++tries < 3 ? route.abort() : route.continue());
    await end(page);
    const card = page.getByTestId('ending'), again = card.getByRole('button', { name: 'Try Again' });
    await card.getByText('Coconuts is not reachable. Check your connection.').waitFor({ timeout: 30_000 });
    await shot(page, `again-${name}-light`);
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, `again-${name}-dark`);
    const second = page.waitForEvent('requestfailed');
    await again.click();
    await second;
    await again.click();
    await done(page).waitFor({ timeout: 60_000 });
    assert.equal(tries, 3);
  }
  // An end that this browser does not have goes back to the sign-in of the page that connects an agent.
  const agent = await wide();
  await begin(agent);
  await agent.goto('about:blank');
  await agent.goto(site + '/#signed/github');
  await agent.getByText('The last sign-in didn’t finish. Sign in again, then choose Allow.').waitFor();
  await agent.getByRole('button', { name: 'Continue with GitHub' }).waitFor();
  await shot(agent, 'over-agent-light');
  // Start Over goes back to the first screen, and the browser forgets that sign-in.
  const page = await wide();
  await page.route('**/signin/*/pair', (route) => route.request().method() === 'POST' ? route.abort() : route.continue());
  await review(page);
  const forgets = page.waitForResponse((response) => response.request().method() === 'DELETE');
  await page.getByRole('button', { name: 'Start Over' }).click();
  await page.getByTestId('sign-in').waitFor();
  assert.equal((await forgets).status(), 204);
  assert.deepEqual((await page.context().cookies()).filter(({ name }) => name.includes('signed')), []);
});

test('two tabs of one browser that end a sign-in at the same time are both signed in', { timeout: 120_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 430, height: 932 } }), tabs = [await context.newPage(), await context.newPage()];
  const held: (() => void)[] = [];
  for (const tab of tabs) await tab.route('**/signin/demo/pair', async (route) => { await new Promise<void>((go) => { held.push(go); }); await route.continue(); });
  for (const tab of tabs) await review(tab);
  while (held.length < 2) await tabs[0].waitForTimeout(100);
  for (const go of held) go();
  for (const tab of tabs) await tab.getByTestId('widget-finance').first().waitFor({ timeout: 60_000 });
});
