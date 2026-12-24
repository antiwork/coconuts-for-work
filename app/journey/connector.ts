import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from 'playwright-core';

const version = '2026-07-28';
const accept = 'application/json, text/event-stream';
const post = (url: string, data: unknown, extra = {}) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, ...extra }, body: JSON.stringify(data),
});
const token = () => randomBytes(32).toString('base64url');
const expect = async (request: Promise<Response>, status: number) => {
  const response = await request;
  if (response.status !== status) {
    const body = (await response.text()).slice(0, 2000);
    assert.fail(`${new URL(response.url).pathname} returned ${response.status}, expected ${status}: ${body}`);
  }
  return response;
};

export async function client(site: string, app = 'claude', method = 'none', scope = 'widgets') {
  const resource = site + '/mcp';
  const unauthenticated = await expect(post(resource, {}), 401);
  const metadata = unauthenticated.headers.get('www-authenticate')!.match(/resource_metadata="([^"]+)"/)![1];
  assert.equal(metadata, site + '/.well-known/oauth-protected-resource/mcp');
  const found = await (await expect(fetch(metadata), 200)).json();
  assert.equal(found.resource, resource);
  assert.deepEqual(found.authorization_servers, [site]);
  assert.deepEqual(found.scopes_supported, ['widgets']);
  assert.doesNotMatch(unauthenticated.headers.get('www-authenticate')!, /offline_access/);
  const auth = await (await expect(fetch(site + '/.well-known/oauth-authorization-server'), 200)).json();
  assert.equal(auth.issuer, site);
  assert.equal(auth.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(auth.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(auth.scopes_supported, ['widgets', 'offline_access']);
  const callbacks = JSON.parse(readFileSync(resolve(process.cwd(), '../company.example.json'), 'utf8')).app_updates.connector;
  const redirect_uri = callbacks[app];
  const registration = { client_name: 'Untrusted label', token_endpoint_auth_method: method, scope,
    redirect_uris: [redirect_uri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
  await expect(post(auth.registration_endpoint, { ...registration, redirect_uris: [redirect_uri + '/unregistered'] }), 400);
  await expect(post(auth.registration_endpoint, { ...registration, response_types: ['token'] }), 400);
  await expect(post(auth.registration_endpoint, { ...registration, scope: 'admin' }), 400);
  const { client_id, client_secret } = await (await expect(post(auth.registration_endpoint, registration), 201)).json();
  assert.equal(Boolean(client_secret), method !== 'none');
  const state = token();
  const verifier = token();
  const authorization = (change = {}) => auth.authorization_endpoint + '?' + new URLSearchParams({
    client_id, redirect_uri, state, response_type: 'code', scope, resource,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'), ...change,
  });
  const exchange = (values: object, expected = 200) => {
    const basic = method === 'client_secret_basic';
    const headers = new Headers();
    if (basic) headers.set('Authorization', 'Basic ' + Buffer.from(client_id + ':' + client_secret).toString('base64'));
    return expect(fetch(auth.token_endpoint, { method: 'POST', headers, body: new URLSearchParams({
      client_id, resource, ...(!basic && client_secret ? { client_secret } : {}), ...values,
    }) }), expected);
  };
  const grant = async (url: string) => {
    const result = new URL(url);
    assert.equal(result.origin + result.pathname, redirect_uri);
    assert.equal(result.searchParams.get('state'), state);
    assert.equal(result.searchParams.get('iss'), site);
    const code = result.searchParams.get('code');
    assert.ok(code);
    const form = { grant_type: 'authorization_code', code, redirect_uri, code_verifier: verifier };
    await exchange({ ...form, code_verifier: token() }, 400);
    await exchange({ ...form, resource: site + '/other' }, 400);
    await exchange({ ...form, redirect_uri: redirect_uri + '/wrong' }, 400);
    if (scope === 'widgets') await exchange({ ...form, scope: 'widgets offline_access' }, 400);
    const resultTokens = await (await exchange({ ...form, scope })).json();
    await exchange(form, 400);
    assert.equal(resultTokens.token_type, 'Bearer');
    assert.deepEqual(resultTokens.scope.split(' ').sort(), scope.split(' ').sort());
    return resultTokens;
  };
  let number = 0;
  const rpc = async (access: string, method: string, params: Record<string, unknown> = {}, status = 200,
                     extra = {}, modern = true) => {
    const id = ++number;
    const auth = { Authorization: 'Bearer ' + access };
    const _meta = { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' } };
    const headers = modern ? { 'MCP-Protocol-Version': version, 'Mcp-Method': method, ...(params.name ? { 'Mcp-Name': params.name } : {}) } : {};
    const response = await expect(post(resource, { jsonrpc: '2.0', id, method, params: modern ? { ...params, _meta } : params },
      { ...auth, ...headers, ...extra }), status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const answer = await response.json();
    if (answer.result) {
      assert.equal(answer.id, id);
      if (modern) assert.equal(answer.result.resultType, 'complete');
    }
    return answer;
  };
  const begin = async (browser?: Page) => {
    let request: string, cookie: string;
    if (browser) {
      await browser.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === site) return route.continue();
        if (url.origin + url.pathname === redirect_uri) return route.fulfill({ contentType: 'text/html', body: 'Connected' });
        return route.abort();
      });
      const prompt = browser.waitForResponse(site + '/oauth/prompt');
      await browser.goto(authorization());
      request = (await prompt).request().postDataJSON().request;
      const proof = (await browser.context().cookies(site + '/oauth/decide')).find((item) => item.name.endsWith(request));
      assert.ok(proof?.httpOnly);
      cookie = proof.name + '=' + proof.value;
      assert.equal(new URL(browser.url()).hash, '');
    } else {
      const start = await expect(fetch(authorization(), { redirect: 'manual' }), 303);
      request = start.headers.get('location')!.split('#approve/')[1];
      cookie = start.headers.get('set-cookie')!.split(';')[0];
    }
    const action = (op: string, data = {}, headers: object = { cookie }) => post(site + '/oauth/' + op, { request, ...data }, headers);
    await expect(action('prompt', {}, {}), 403);
    const prompt = await (await expect(action('prompt'), 200)).json();
    return { action, prompt };
  };
  return { resource, authorization, grant, rpc, exchange, begin, redirect_uri };
}

async function handoff(page: Page, site: string) {
  const basic = await client(site, 'chatgpt', 'client_secret_basic', 'offline_access widgets');
  const origin = await page.context().browser()!.newPage();
  const { action, prompt } = await basic.begin(origin);
  await origin.getByTestId('phone-qr').waitFor();
  assert.equal(await origin.getByRole('button', { name: 'Allow' }).count(), 0);
  assert.equal(await origin.getByTestId('approval-code').innerText(), prompt.match);
  assert.equal(prompt.name, 'ChatGPT');
  const phone = (op: string, data = {}) => action(op, { request: prompt.phone, ...data }, {});
  await expect(phone('prompt', { request: prompt.phone + 'x' }), 403);
  const asking = await (await expect(phone('prompt'), 200)).json();
  assert.equal(asking.match, prompt.match);
  await expect(phone('finish'), 403);
  await expect(action('finish'), 202);
  const receiver = await page.context().newPage();
  await receiver.goto(site + '/#approve/' + prompt.phone);
  await receiver.getByText('Let ChatGPT make widgets for you in Acme?').waitFor();
  assert.equal(await receiver.getByTestId('approval-code').innerText(), prompt.match);
  await receiver.getByRole('button', { name: 'Allow' }).click();
  await receiver.getByText('Approved', { exact: true }).waitFor();
  assert.equal(receiver.url(), site + '/');
  await receiver.close();
  await expect(phone('decide', { approve: false }), 410);
  await origin.waitForURL(basic.redirect_uri + '?*');
  await expect(action('finish'), 410);
  const credentials = await basic.grant(origin.url());
  await origin.close();
  const refresh = { grant_type: 'refresh_token', refresh_token: credentials.refresh_token };
  const next = await (await basic.exchange({ ...refresh, scope: 'widgets offline_access' })).json();
  assert.equal(next.scope, 'widgets offline_access');
  await basic.rpc(next.access_token, 'tools/list');
  await basic.exchange(refresh, 400);
  await basic.rpc(next.access_token, 'tools/list', {}, 401);

  const other = await client(site, 'claude', 'client_secret_post');
  const denied = await other.begin();
  const answer = await (await expect(denied.action('decide', { approve: false }), 200)).json();
  const result = new URL(answer.redirect);
  assert.equal(result.searchParams.get('error'), 'access_denied');
  assert.equal(result.searchParams.get('iss'), site);
  assert.ok(!result.searchParams.has('code'));
  await expect(denied.action('prompt'), 410);
  await other.exchange({ grant_type: 'refresh_token', refresh_token: next.refresh_token, client_secret: token() }, 401);
  await other.exchange({ grant_type: 'refresh_token', refresh_token: next.refresh_token }, 400);
}

export async function hosted(page: Page, site: string, control: string) {
  const { authorization, resource, grant, rpc, exchange, begin, redirect_uri } = await client(site);
  await expect(fetch(authorization({ code_challenge_method: 'plain' }), { redirect: 'manual' }), 400);
  await expect(fetch(authorization({ resource: site + '/other' }), { redirect: 'manual' }), 400);
  await expect(fetch(authorization({ scope: 'widgets admin' }), { redirect: 'manual' }), 400);
  await expect(fetch(authorization({ redirect_uri: site + '/other' }), { redirect: 'manual' }), 400);
  const approval = await page.context().newPage();
  const { action, prompt } = await begin(approval);
  assert.equal(prompt.name, 'Claude');
  await expect(action('decide', { approve: true, link: 'unpaired' }), 400);
  await approval.getByText('Let Claude make widgets for you in Acme?').waitFor();
  await approval.getByText(/connecting as Rey\. Claude can read/).waitFor();
  await approval.getByText(/The hosted connector can read/).waitFor();
  await approval.getByRole('button', { name: 'Allow' }).click();
  await approval.waitForURL(redirect_uri + '?*');
  await expect(action('decide', { approve: false }), 410);
  const credentials = await grant(approval.url());
  await approval.close();
  const access = credentials.access_token;
  const members = async () => (await (await expect(fetch(control + '/members'), 200)).json()).members;
  const devices = async () => (await members()).find((m: { name: string }) => m.name === 'Rey').phones;
  const device = (await devices()).find((d: { name: string }) => d.name === 'Claude connector');
  assert.ok(device);
  await expect(fetch(resource), 405);
  await expect(post(resource, {}, { origin: 'https://other.example' }), 403);
  await expect(post(resource, {}, { Authorization: 'Bearer ' + access, Accept: 'application/json' }), 406);
  const init = await rpc(access, 'initialize', { protocolVersion: '2025-11-25', capabilities: {} }, 200, {}, false);
  assert.equal(init.result.protocolVersion, '2025-11-25');
  await expect(post(resource, { jsonrpc: '2.0', method: 'notifications/initialized' }, { Authorization: 'Bearer ' + access }), 202);
  assert.equal((await rpc(access, 'server/discover')).result.supportedVersions[0], version);
  assert.equal((await rpc(access, 'tools/call', { name: 'bento' }, 400, { 'Mcp-Name': 'save_widget' })).error.code, -32020);
  assert.equal((await rpc(access, 'tools/call', { name: 'bento' }, 200, { 'Mcp-Name': '=?base64?YmVudG8=?=' })).result.isError, false);
  assert.equal((await rpc(access, 'tools/list', {}, 400, { 'Mcp-Method': 'tools/call' })).error.code, -32020);
  assert.equal((await rpc(access, 'unknown', {}, 404)).error.code, -32601);
  const tools = (await rpc(access, 'tools/list')).result.tools;
  assert.deepEqual(tools.map((t: { name: string }) => t.name),
    ['save_widget', 'set_data', 'webhook', 'bento', 'add_widget', 'remove_widget', 'order', 'resize_widget', 'spend']);
  assert.ok(tools.every((t: { description: string }) => t.description.startsWith('For Rey.')));
  const call = async (name: string, args = {}) => {
    const { result } = await rpc(access, 'tools/call', { name, arguments: args });
    assert.equal(result.isError, false);
    return JSON.parse(result.content[0].text);
  };
  const startTime = performance.now();
  const { key } = await call('save_widget', { title: 'Pull requests to review', content: { tiles: [{ label: 'To review', value: '{{open}}' }] }, data: { open: 37 } });
  const image = await page.getByTestId(`widget-${key}`).getByText('37', { exact: true }).screenshot({ timeout: 5000 });
  const elapsed = Math.round(performance.now() - startTime);
  console.log(`Hosted save_widget to bento pixels: ${elapsed} ms`);
  assert.ok(image.length > 100 && elapsed < 2000);
  assert.equal((await rpc(access, 'tools/call', { name: 'save_widget', arguments: { member: 'Ann', key, title: 'No' } })).result.isError, true);
  assert.equal((await call('set_data', { key, data: { open: 35 } })).cost_usd, 0);
  const { url } = await call('webhook', { key });
  assert.ok(url.startsWith(site + '/webhook/'));
  assert.equal((await call('webhook', { key, off: true })).url, null);
  assert.equal((await post(url, { open: 34 })).status, 404);
  await page.getByTestId(`widget-${key}`).getByText('35', { exact: true }).waitFor();
  await call('resize_widget', { key, size: 'large' });
  await call('order', { order: [key] });
  const bento = await call('bento');
  assert.equal(bento.me.name, 'Rey');
  assert.equal(bento.widgets[0].size, 'large');
  assert.equal(bento.widgets[0].id, key);
  const refresh = { grant_type: 'refresh_token', refresh_token: credentials.refresh_token };
  await exchange({ ...refresh, scope: 'widgets offline_access' }, 400);
  const next = await (await exchange(refresh)).json();
  assert.equal(next.scope, 'widgets');
  assert.ok(next.refresh_token !== credentials.refresh_token);
  await rpc(access, 'tools/list', {}, 401);
  await rpc(next.access_token, 'tools/list');
  await expect(post(control + '/remove', { device: device.id }), 204);
  assert.equal((await devices()).length, 1);
  await rpc(next.access_token, 'tools/call', { name: 'save_widget', arguments: { key, title: 'Revoked' } }, 401);
  await exchange({ grant_type: 'refresh_token', refresh_token: next.refresh_token }, 400);
  await handoff(page, site);
  await page.reload();
  await page.getByTestId(`widget-${key}`).getByText('Pull requests to review').waitFor();
}
