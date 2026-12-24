import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright-core';
import { site, startScratch, stopScratch } from './scratch';

// People sign in at the server with an account of the company (docs/company.md). A GitHub Enterprise Server that this
// test plays says who the person is and whether they are in the organization.
const GITHUB = 'http://127.0.0.1:8796';
interface Account { id: number; login: string; name: string | null; member: boolean }
let account: Account;
let seen: { redirect_uri?: string; scope?: string; secret?: string } = {};
let github: Server, service: ChildProcess, browser: Browser;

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
      return answer(200, body.code === 'code-of-' + account.login && body.client_id === 'scratch' ? { access_token: 'token-of-' + account.login } : { error: 'bad_verification_code' });
    }
    if (bearer !== 'Bearer token-of-' + account.login) return answer(401, {});
    if (url.pathname === '/api/v3/user') return answer(200, { id: account.id, login: account.login, name: account.name });
    if (url.pathname === '/api/v3/user/memberships/orgs/acme') return account.member ? answer(200, { state: 'active' }) : answer(404, {});
    answer(404, {});
  }).listen(8796, '127.0.0.1');
  service = await startScratch(false, ['--sign-in', GITHUB]);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
}, { timeout: 420_000 });

after(async () => {
  await browser?.close();
  if (service) await stopScratch(service);
  github?.close();
});

const open = async (): Promise<Page> => {
  const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
  await page.goto(site);
  await page.getByTestId('sign-in').waitFor({ timeout: 60_000 });
  return page;
};

test('the members of the organization sign in with GitHub and are in one company', { timeout: 300_000 }, async () => {
  account = { id: 7, login: 'hal', name: 'Hal Jordan', member: true };
  const hal = await open();
  if (process.env.JOURNEY_SHOTS) {
    mkdirSync(process.env.JOURNEY_SHOTS, { recursive: true });
    for (const colorScheme of ['light', 'dark'] as const) {
      await hal.emulateMedia({ colorScheme });
      await hal.screenshot({ path: `${process.env.JOURNEY_SHOTS}/sign-in-${colorScheme}.png` });
    }
    await hal.emulateMedia({ colorScheme: 'light' });
  }
  await hal.getByRole('button', { name: 'Continue with GitHub' }).click();
  await hal.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  assert.deepEqual(seen, { redirect_uri: site + '/signin/github/callback', scope: 'read:org', secret: 'scratch' });
  assert.equal(new URL(hal.url()).hash, '', 'the code that paired this browser stays in the address');

  // A second member comes into the same company, with the name of the account when it has no display name.
  account = { id: 8, login: 'ada', name: null, member: true };
  const ada = await open();
  await ada.getByRole('button', { name: 'Continue with GitHub' }).click();
  await ada.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  await hal.reload();
  await hal.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  await hal.getByTestId('company-menu').click();
  await hal.getByTestId('menu-People').click();
  await hal.getByTestId('people-ada').waitFor();
  await hal.getByTestId('people-Hal Jordan').waitFor();

  // The same account on another browser is the same person, not a third one.
  account = { id: 7, login: 'hal', name: 'Hal Jordan', member: true };
  const again = await open();
  await again.getByRole('button', { name: 'Continue with GitHub' }).click();
  await again.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  await hal.reload();
  await hal.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  await hal.getByTestId('company-menu').click();
  await hal.getByTestId('menu-People').click();
  await hal.getByTestId('people-ada').waitFor();
  assert.equal(await hal.getByTestId('people-Hal Jordan').count(), 1);
});

test('an account outside the organization does not come in, and a made-up answer is refused', { timeout: 120_000 }, async () => {
  account = { id: 9, login: 'eve', name: 'Eve', member: false };
  const eve = await open();
  await eve.getByRole('button', { name: 'Continue with GitHub' }).click();
  await eve.getByText('eve is not a member of acme on GitHub.').waitFor();
  await eve.getByRole('link', { name: 'Back to Coconuts' }).click();
  await eve.getByTestId('sign-in').waitFor();

  // Without the cookie of this browser, or with another state, the callback gives nothing.
  account = { id: 7, login: 'hal', name: 'Hal Jordan', member: true };
  for (const cookie of ['', 'coconut-signin-github=' + 'a'.repeat(43)]) {
    const answer = await fetch(`${site}/signin/github/callback?code=code-of-hal&state=${'b'.repeat(43)}`, { redirect: 'manual', headers: { cookie } });
    assert.equal(answer.status, 400);
    assert.equal(answer.headers.get('location'), null);
  }
  for (const name of ['google', 'constructor', '__proto__']) assert.equal((await fetch(`${site}/signin/${name}`, { redirect: 'manual' })).status, 404, name);
});
