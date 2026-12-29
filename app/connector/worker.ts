import { Mac, pairDevice, RELAY, setupOfLink, socketLink, Unpaired, type Pairing, type Site, type Socket } from '../lib/mac';
import { respond } from '../lib/member';
import { sha256 } from '../lib/crypto';
import { connect, fromBase64Url, hosted, newKeys, text, toHex, utf8 } from '../lib/tunnel';
import { authenticate, client, clientName, cookie, digest, drain, fields, id, issuer, json, matches, metadata,
  methods, read, refused, Refused, register, reply, resource, scope, scopes, unauthorized, valid, Vault } from './access';
import { active, DEMO, failed, homeRoute, newRoute, ours } from './company';
import * as hub from './github';
import { price } from './plan';
import * as enters from './signin';

export { Company } from './company';

interface Env extends hub.Secrets {
  MCP_KEY: string;
  MCP_LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> };
  RELAY: { fetch(request: Request): Promise<Response & { webSocket?: WebSocket & { accept(): void } }> };
  WIDGETS: Env['RELAY'];
  START_LIMIT?: Env['MCP_LIMIT'];
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GRANTS: { idFromName(name: string): unknown; get(key: unknown): { fetch(request: Request): Promise<Response> } };
  COMPANIES: Env['GRANTS'];
  COUNT_KEY?: string;
  DEMO_PASSWORD_HASH?: string;
  CHECKOUT_TOKEN?: string;
  OPENAI_APPS_CHALLENGE?: string;
}
interface Context {
  id: { toString(): string };
  storage: {
    get(key: string): Promise<string | undefined>; put(key: string, value: string): Promise<void>;
    setAlarm(until: number): Promise<void>; deleteAll(): Promise<void>;
  };
}
interface Grant { client: string; redirect: string; scope: string; until: number }
interface Consent extends Grant {
  phase: 'consent'; challenge: string; state?: string; decision?: 'allow' | 'deny'; link?: string;
}
interface Exchange extends Grant { phase: 'code'; challenge: string; link: string }
interface Session extends Grant { phase: 'session'; pairing: Pairing; serial: number; accessUntil: number }
type RecordOfGrant = Consent | Exchange | Session;
type Action =
  | { op: 'begin'; grant: Consent }
  | { op: 'prompt' | 'decide' | 'finish'; phone: boolean; approve?: boolean; link?: string }
  | { op: 'exchange'; client: string; verifier: string; redirect?: string; scope?: string }
  | { op: 'refresh'; client: string; serial: number; scope?: string };

const minute = 60_000;
const lifetime = 30 * 24 * 60 * minute;
const access = 60 * minute;
const grantError = () => new Refused('invalid_grant');
const challenge = { resource, authorization_servers: [issuer], bearer_methods_supported: ['header'], scopes_supported: [scope] };
const server = {
  issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token',
  registration_endpoint: issuer + '/oauth/register', response_types_supported: ['code'], scopes_supported: [scope, 'offline_access'],
  grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: methods, authorization_response_iss_parameter_supported: true,
};

const proofOf = (vault: Vault, kind: string, key: string, serial?: number) => {
  const prefix = serial === undefined ? key : key + '.' + serial;
  return prefix + '.' + vault.proof(kind, prefix);
};

const parse = (vault: Vault, kind: string, token = '') => {
  const [key, serial] = token.split('.');
  const n = kind === 'code' ? undefined : Number(serial);
  if (!valid(key) || (kind !== 'code' && !Number.isSafeInteger(n)) || !matches(proofOf(vault, kind, key, n), token)) return null;
  return { key, serial: n ?? 0 };
};

const object = (env: Env, key: string) => env.GRANTS.get(env.GRANTS.idFromName(digest(key)));
const run = (env: Env, key: string, action: Action) => object(env, key).fetch(new Request(issuer + '/grant', {
  method: 'POST', redirect: 'manual', body: JSON.stringify({ key, action }),
}));

async function authorize(url: URL, env: Env, vault: Vault) {
  if (url.search.length > 16384) throw new Refused('invalid_request');
  const form = fields(url.searchParams);
  const { redirects } = await client(vault, form.client_id);
  if (!redirects.includes(form.redirect_uri)) throw new Refused('invalid_redirect_uri');
  clientName(form.redirect_uri);
  if (form.response_type !== 'code' || form.code_challenge_method !== 'S256' || !valid(form.code_challenge) ||
    form.state?.length > 4096) throw new Refused('invalid_request');
  // This server has one resource, so a request that names none means it (RFC 8707). The ChatGPT directory
  // portal names none.
  if (form.resource !== undefined && form.resource !== resource) throw new Refused('invalid_target');
  return run(env, id(), { op: 'begin', grant: { phase: 'consent', scope: scopes(form.scope), until: Date.now() + 10 * minute,
    client: form.client_id, redirect: form.redirect_uri, challenge: form.code_challenge, state: form.state } });
}

async function exchange(request: Request, env: Env, vault: Vault) {
  const form = fields(new URLSearchParams(await read(request, 'application/x-www-form-urlencoded')));
  const name = await authenticate(request, vault, form);
  const requested = form.scope === undefined ? undefined : scopes(form.scope);
  if (form.resource !== undefined && form.resource !== resource) throw new Refused('invalid_target');
  if (form.grant_type === 'refresh_token') {
    const token = parse(vault, 'refresh', form.refresh_token);
    if (!token) throw grantError();
    return run(env, token.key, { op: 'refresh', client: name, serial: token.serial, scope: requested });
  }
  if (form.grant_type !== 'authorization_code') throw new Refused('unsupported_grant_type');
  const token = parse(vault, 'code', form.code);
  if (!token || !/^[A-Za-z0-9._~-]{43,128}$/.test(form.code_verifier)) throw grantError();
  return run(env, token.key, { op: 'exchange', client: name, redirect: form.redirect_uri, verifier: form.code_verifier, scope: requested });
}

async function approval(request: Request, env: Env, vault: Vault, op: 'prompt' | 'decide' | 'finish') {
  const data = await json(request);
  if (typeof data.request !== 'string') throw new Refused('invalid_request');
  const key = data.request.split('.')[0];
  const phone = data.request !== key;
  const expected = cookie(key) + '=' + vault.proof('browser', key);
  if (!valid(key) || (phone ? op === 'finish' || !matches(proofOf(vault, 'phone', key), data.request)
    : !request.headers.get('cookie')?.split(/;\s*/).includes(expected))) throw new Refused('access_denied', 403);
  if (op !== 'decide') return run(env, key, { op, phone });
  if (typeof data.approve !== 'boolean' || (data.approve && typeof data.link !== 'string')) throw new Refused('invalid_request');
  return run(env, key, { op, phone, approve: data.approve, link: data.approve ? String(data.link) : undefined });
}

async function webhook(request: Request, env: Env, url: URL) {
  const found = /^\/webhook\/([a-f0-9]{64})\/([\w-]{43})\/([a-f0-9]{64})$/.exec(url.pathname);
  if (!found || url.origin !== issuer || url.search) return reply(null, 404);
  if (request.method !== 'POST') return reply(null, 405, { Allow: 'POST' });
  const [, route, key, secret] = found;
  for (const name of ['ip:' + (request.headers.get('cf-connecting-ip') ?? 'unknown'), 'url:' + digest(secret)]) {
    if (!(await env.MCP_LIMIT.limit({ key: 'webhook:' + name })).success) return reply({ error: 'slow_down' }, 429, { 'Retry-After': '60' });
  }
  const body = await read(request, 'application/json');
  try {
    const values = JSON.parse(body);
    if (!values || Array.isArray(values) || typeof values !== 'object') throw new Refused('invalid_request');
  } catch { return reply({ error: 'Send a JSON object with the named values.' }, 400); }
  if (hosted(key)) return company(env, new Request(`${issuer}/company/${route}/v1/widget-data`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Webhook ' + secret }, body }));
  const result = await env.WIDGETS.fetch(new Request(RELAY + '/' + route, { headers: { Upgrade: 'websocket' } }));
  if (result.status === 429) return reply({ error: 'slow_down' }, 429, { 'Retry-After': '60' });
  const ws = result.webSocket;
  if (!ws) return reply({ error: 'Mac unavailable. Try again later.' }, 503);
  ws.binaryType = 'arraybuffer';
  const { link, close } = socketLink(ws);
  ws.accept();
  try {
    const tunnel = await connect(link, await newKeys(), fromBase64Url(key)!, null);
    const response = await tunnel.request('POST', '/v1/widget-data', { Authorization: 'Webhook ' + secret }, utf8(body), 5000);
    return reply(JSON.parse(text(response.body)), response.status);
  } finally { close(); }
}

// The store says that it sold something. Anybody can send this, so it proves nothing: the company named in it asks the
// store. The store sends it again after a 503, and never after a 200.
async function sold(request: Request, env: Env) {
  if (request.method !== 'POST') return reply(null, 405, { Allow: 'POST' });
  const form = new URLSearchParams(await read(request, 'application/x-www-form-urlencoded', 65536));
  const sale = form.get('sale_id'), [route] = (form.get('url_params[company]') ?? '').split('.');
  if (!sale || !ours(new Vault(env.MCP_KEY), route)) return reply({}); // A sale of something else.
  const { success } = await env.MCP_LIMIT.limit({ key: 'sale:' + route });
  const answer = success && await env.COMPANIES.get(env.COMPANIES.idFromName(route)).fetch(new Request(issuer + '/paid', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ route, sale }) }));
  if (!answer || answer.status >= 500) throw new Refused('temporarily_unavailable', 503);
  return reply({});
}

// The page where a person connects a source (`connect_source`): GitHub with the GitHub App of this server, and each other
// one with a token. The address is a secret, and it works once.
async function source(request: Request, env: Env, url: URL): Promise<Response> {
  const back = url.pathname === '/connect/github/callback', [, route, secret] = /^\/connect\/([a-f0-9]{64})\/([a-f0-9]{64})$/.exec(url.pathname) ?? [];
  const vault = new Vault(env.MCP_KEY), github = hub.app(env);
  if (url.origin !== issuer || !(back ? github : route && ours(vault, route))) return reply(null, 404);
  if (!(back ? ['GET'] : ['GET', 'POST']).includes(request.method)) return reply(null, 405, { Allow: back ? 'GET' : 'GET, POST' });
  if (request.method === 'POST' && request.headers.get('origin') !== issuer) throw new Refused('access_denied', 403);
  if (!(await env.MCP_LIMIT.limit({ key: 'connect:' + (request.headers.get('cf-connecting-ip') ?? 'unknown') })).success)
    return enters.page('Too many tries. Wait a minute and try again.', 429);
  // The browser that goes to GitHub is the one that comes back. The cookie names the link, and the account that the person chose.
  const safe = issuer.startsWith('https:'), jar = `${safe ? '__Host-' : ''}coconut-connect`, redirect = `${issuer}/connect/github/callback`;
  const kept = (value: string, age: number) => ({ 'Set-Cookie': `${jar}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${safe ? '; Secure' : ''}` });
  if (back) return installed(request, env, url, github!, jar, redirect, kept('', 0));
  const form = request.method === 'POST' && fields(new URLSearchParams(await read(request, 'application/x-www-form-urlencoded')));
  const told = await connects(env, route, { secret, ...(form && 'token' in form && { token: form.token }) });
  if (told instanceof Response) return told;
  const app = !!github && told.host === hub.HOST;
  if (!form || 'token' in form || !app) return enters.connecting(told, app);
  const nonce = id(), chosen = /^[1-9]\d{0,15}$/.test(form.installation ?? '') ? form.installation : '';
  return reply(null, 302, { Location: github.authorize(vault.proof(`connect:${route}:${secret}`, nonce), redirect), ...kept([nonce, route, secret, chosen].join('.'), 3600) });
}

// What the company says of a link, or the page that says why it has no answer.
async function connects(env: Env, route: string, body: object): Promise<enters.Told | Response> {
  const answer = await env.COMPANIES.get(env.COMPANIES.idFromName(route)).fetch(new Request(issuer + '/connect', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const told = await answer.json() as enters.Told & { error?: string };
  return answer.ok ? told : enters.page(told.error ?? 'The company did not answer.', answer.status);
}

// GitHub sends the person here after they signed in, or after they installed the App. Every company uses the same App, so
// the company gets an installation only when this person sees it on GitHub. The address of this page proves nothing.
async function installed(request: Request, env: Env, url: URL, github: NonNullable<ReturnType<typeof hub.app>>, jar: string, redirect: string, gone: Record<string, string>) {
  const [nonce = '', route = '', secret = '', chosen = ''] = (request.headers.get('cookie')?.split(/;\s*/).find((one) => one.startsWith(jar + '='))?.slice(jar.length + 1) ?? '').split('.');
  const vault = new Vault(env.MCP_KEY), state = url.searchParams.get('state') ?? '', setup = url.searchParams.get('setup_action'), code = url.searchParams.get('code');
  if (!valid(nonce) || !ours(vault, route) || !matches(vault.proof(`connect:${route}:${secret}`, nonce), state))
    return setup ? enters.page('GitHub saved your choice. To use it in Coconuts, ask your agent for a new link.', 200) : enters.page('This page ran out. Open the link from your agent again.', 400);
  const told = await connects(env, route, { secret }), again = `/connect/${route}/${secret}`;
  if (told instanceof Response) return told;
  if (setup === 'request') return enters.page('GitHub asked an owner of the organization to approve Coconuts. After they approve, ask your agent for a new link.', 200, gone);
  if (!code) return enters.page('GitHub was not connected.', 400, gone, { again });
  // The people of a company that signs in with GitHub connect their own organization, and no other one.
  const own = enters.organization(told.home);
  try {
    const found = await github.person(code, redirect, async (sees) => {
      const list = (await sees.installations()).filter(({ account }) => !own || account.id === own);
      const one = own ? list[0] : list.find((each) => String(each.id) === chosen);
      return { list, one, repositories: one ? await sees.repositories(one.id) : [] };
    });
    const { list, one, repositories } = found, install = github.install(state);
    if (!one && list.length) return enters.accounts(told, again, list.map((each) => ({ id: each.id, name: each.account.login })), install);
    if (!one && !setup) return reply(null, 302, { Location: install });
    if (!one) return enters.page(own ? `Coconuts is not installed in the GitHub organization of ${told.company}. Choose that organization on GitHub.` : 'Coconuts is not installed on GitHub yet.', 403, {}, { install });
    if (!repositories.length || repositories.length > hub.MOST)
      return enters.page(repositories.length ? `Coconuts can read ${hub.MOST} repositories at most. Choose fewer of them on GitHub.` : 'You cannot open any of the repositories chosen for Coconuts. Choose others on GitHub.', 400, {}, { install });
    const done = await connects(env, route, { secret, installation: { id: one.id, account: one.account.login, repositories } });
    if (done instanceof Response) return done;
    return done.wrong ? enters.page(done.wrong, 502, gone, { again }) : enters.connecting(done, true, { account: one.account.login, repositories: repositories.length }, gone);
  } catch (error) {
    const reason = signinReason(error);
    console.error(`GitHub was not connected: ${reason}`);
    return enters.page(`GitHub was not connected: ${reason}.`, 502, gone, { again });
  }
}

// Passes a request to the company with no Mac that its path names.
const company = async (env: Env, request: Request): Promise<Response> => {
  const url = new URL(request.url), [, route, path] = /^\/company\/([^/]+)(\/v1\/.+)$/.exec(url.pathname) ?? [];
  if (!route || !ours(new Vault(env.MCP_KEY), route)) return reply({ error: 'There is no such company.' }, 404);
  return env.COMPANIES.get(env.COMPANIES.idFromName(route)).fetch(new Request(url.origin + path + url.search, request));
};

async function companies(request: Request, env: Env, url: URL) {
  const origin = request.headers.get('origin'), ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (url.origin !== issuer || (origin !== null && origin !== issuer)) throw new Refused('access_denied', 403);
  const slow = () => reply({ error: 'Too many requests. Try again in a minute.' }, 429, { 'Retry-After': '60' });
  if (url.pathname !== '/company') {
    if (!(await env.MCP_LIMIT.limit({ key: 'company:' + ip })).success) return slow();
    if (url.pathname === '/company/active' && env.COUNT_KEY) { // Only for the operator, and only the total.
      if (!matches('Bearer ' + env.COUNT_KEY, request.headers.get('authorization') ?? '')) throw new Refused('access_denied', 401);
      return request.method === 'GET' ? reply(await active(env.COMPANIES)) : reply(null, 405, { Allow: 'GET' });
    }
    return company(env, request);
  }
  if (!env.START_LIMIT) return reply({ error: 'This server starts no companies.' }, 404);
  if (request.method !== 'POST') return reply(null, 405, { Allow: 'POST' });
  if (!(await env.START_LIMIT.limit({ key: ip })).success) return slow();
  const { name, member, device_name } = await json(request), route = newRoute(new Vault(env.MCP_KEY));
  const made = await env.COMPANIES.get(env.COMPANIES.idFromName(route)).fetch(new Request(issuer + '/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, member, device_name, route }) }));
  return made.ok ? reply({ ...await made.json() as object, route, name: String(name).trim() }) : made;
}

const FIND = '*'; // In place of an address: the sign-in finds the companies of the person.

// Only what this server and `answer` wrote themselves. Another message can quote a reply, and a reply can hold a token.
function signinReason(error: unknown) {
  if (!(error instanceof Error)) return 'an unknown error';
  if (error.name === 'TimeoutError') return 'the provider took too long';
  return /^((GitHub|Google) (gave|named|refused) [a-z ]+( \([a-z_]{1,40}\))?|[a-z0-9.-]+(:\d+)? answered \d{3}|GitHub answered \d{3} for the organization)$/i.test(error.message)
    ? error.message : 'an unknown error';
}

// Sign-in with an account of the company: `/signin/<provider>` goes to the provider, and `/signin/<provider>/callback`
// checks the account and passes this browser a link that pairs it, once.
async function signin(request: Request, env: Env, url: URL): Promise<Response> {
  const [, , name, step, more] = url.pathname.split('/'), list = enters.providers(), provider = Object.hasOwn(list, name) ? list[name] : undefined;
  if (!provider || more !== undefined || (step !== undefined && step !== 'callback' && step !== 'choose')) return reply({ error: 'This server has no such sign-in.' }, 404);
  if (request.method !== 'GET') return reply(null, 405, { Allow: 'GET' });
  if (url.origin !== issuer) throw new Refused('access_denied', 403);
  if (!(await env.MCP_LIMIT.limit({ key: 'signin:' + (request.headers.get('cf-connecting-ip') ?? 'unknown') })).success)
    return enters.page('Too many tries. Wait a minute and sign in again.', 429);
  const vault = new Vault(env.MCP_KEY), redirect = `${issuer}/signin/${name}/callback`;
  const secret = name === 'github' ? env.GITHUB_CLIENT_SECRET : env.GOOGLE_CLIENT_SECRET;
  if (!secret) return enters.page('This sign-in is not set up yet.', 503);
  // `__Host-`: no other address of the same domain can set this cookie for us.
  const safe = issuer.startsWith('https:'), jar = `${safe ? '__Host-' : ''}coconut-signin-${name}`, kept = (value: string, age: number) =>
    `${jar}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${safe ? '; Secure' : ''}`;
  if (!step) {
    const nonce = id(), asked = url.searchParams.get('company')?.trim().toLowerCase() ?? (enters.zone() && FIND);
    // `app`: the phone app began this in the browser of the phone, and the end goes back to the app. It gives the
    // hash of a secret that it keeps, and only the secret pairs: another app that takes the link gets nothing.
    const app = url.searchParams.get('app') ?? '';
    if (app !== '' && !valid(app)) return enters.page('Start the sign-in again from the app.', 400);
    if (enters.zone() ? asked !== FIND && !enters.named(asked) : asked)
      return enters.page('This address cannot be used. Try again with another one.', 400, {}, { again: `/signin/${name}${app && '?app=' + app}` });
    // Another site does not begin a sign-in for a person. Chrome on Android says `cross-site` for an address that an
    // app opens too, so a sign-in with `app` passes: its link pairs only the app that keeps the secret.
    if (app === '' && request.headers.get('sec-fetch-site') === 'cross-site') throw new Refused('access_denied', 403);
    return reply(null, 302, { Location: provider.authorize(vault.proof(`signin:${name}:${asked}`, nonce), redirect), 'Set-Cookie': kept(`${nonce}.${asked}.${app}`, 600) });
  }
  const [nonce, address = '', app = ''] = (request.headers.get('cookie')?.split(/;\s*/).find((one) => one.startsWith(jar + '='))?.slice(jar.length + 1) ?? '').split('.');
  const companyOf = (key: string) => env.COMPANIES.get(env.COMPANIES.idFromName(homeRoute(vault, key)));
  const ask = async <T>(key: string, path: string, body: object = {}) => {
    const answer = await companyOf(key).fetch(new Request(issuer + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    if (!answer.ok) throw new Error(`The company answered ${answer.status}`);
    return await answer.json() as T;
  };
  const state = url.searchParams.get('state') ?? '', code = url.searchParams.get('code') ?? '', gone = { 'Set-Cookie': kept('', 0) };
  const over = enters.page('This sign-in ran out. Start again.', 400, gone);
  if (!valid(nonce) || (address !== '' && address !== FIND && !enters.named(address)) || (app !== '' && !valid(app))) return over;
  // The same sign-in once more, for the same company and the same phone.
  const again = `/signin/${name}?${new URLSearchParams({ ...(address && address !== FIND && { company: address }), ...(app && { app }) })}`;
  let me: enters.Person, home: enters.Home | undefined;
  if (step === 'choose') {
    // The answer of the person to "Which company?". The ticket holds what the provider said, locked to this browser.
    const ticket = await vault.unlock<enters.Person & { until: number }>(`signin:${name}:${address}:${nonce}`, url.searchParams.get('ticket') ?? '');
    home = ticket?.homes[Number(url.searchParams.get('company'))];
    if (!ticket || ticket.until <= Date.now() || !home) return over;
    me = ticket;
  } else {
    if (!matches(vault.proof(`signin:${name}:${address}`, nonce), state)) return over;
    if (!code) return enters.page('The sign-in was cancelled.', 400, gone, { again });
    try {
      me = await provider.who(code, redirect, secret, address === FIND ? undefined : address || undefined);
    } catch (error) {
      if (error instanceof enters.Denied) return enters.page(error.message, 403, gone, { again, approval: provider.approval?.(error.organization) });
      // The server keeps no logs, so the page says what failed: a picture of it is enough to find the cause.
      const reason = signinReason(error);
      console.error(`The ${name} sign-in failed: ${reason}`);
      return enters.page(`The sign-in did not finish: ${reason}.`, 502, gone, { again });
    }
    const help = { again, approval: provider.approval?.(me.organization) }, { homes, ...person } = me;
    const choose = async (some: enters.Home[], title?: string) => {
      const ticket = await vault.lock(`signin:${name}:${address}:${nonce}`, { ...person, homes: some, until: Date.now() + 10 * minute });
      return enters.choice(some, (index) => `/signin/${name}/choose?company=${index}&ticket=${ticket}`, title, help);
    };
    if (address === FIND) {
      // The company with the name of the organization, and those that its people signed in to. Each organization gets its part of 60.
      const some = homes.slice(0, enters.HOMES), part = Math.max(2, Math.floor(2 * enters.HOMES / some.length));
      let found: enters.Home[], taken: string | undefined;
      try {
        const known = (await Promise.all(some.map(async (one) => {
          const own = one.name.toLowerCase().split('.')[0], { addresses } = await ask<{ addresses: string[] }>(one.key, '/addresses');
          return [...new Set([...(enters.named(own) ? [own] : []), ...addresses])].slice(0, part).map((address) => ({ ...one, address }));
        }))).flat();
        // An address can be free again, or be of another organization now.
        const real = await Promise.all(known.map(async (one) => (await ask<{ home: string | null }>('address:' + one.address, '/home')).home === one.key));
        found = known.filter((_, index) => real[index]).slice(0, enters.HOMES);
        const own = some[0].name.toLowerCase().split('.')[0];
        if (!found.length && enters.named(own)) taken = (await ask<{ home: string | null }>('address:' + own, '/home')).home?.split(':')[0];
      } catch {
        return enters.page('The companies did not answer.', 502, gone, { again });
      }
      if (!found.length) return enters.starting(some, name, app, taken, gone, help);
      if (found.length > 1) return choose(found, 'Your companies');
      home = found[0];
    } else {
      // An address that has its company takes only the people of its organization. A new one goes to the first person
      // who asks, with one of their organizations, unless its name is the name of an organization of other people.
      const taken = address ? await ask<{ home: string | null }>('address:' + address, '/home').catch(() => undefined) : { home: null };
      if (!taken) return enters.page('The company did not answer.', 502, gone, { again });
      const bound = taken.home, other = `/signin/${name}${app && '?app=' + app}`;
      home = bound ? me.homes.find((one) => one.key === bound) : me.homes.find((one) => one.name.toLowerCase() === address) ?? (me.homes.length === 1 ? me.homes[0] : undefined);
      if (bound && !home) return enters.page(`${me.name} is not in the organization of ${address}.`, 403, gone, { ...help, other });
      if (!bound && me.kept) return enters.page(me.kept, 403, gone, { ...help, other });
      if (!home) return choose(homes.slice(0, enters.HOMES), address ? `Which organization is ${address}?` : undefined);
    }
  }
  const at = home.address ?? address, place = at && 'address:' + at;
  const route = homeRoute(vault, place || home.key);
  const made = await env.COMPANIES.get(env.COMPANIES.idFromName(route)).fetch(new Request(issuer + '/enter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ route, name: home.name, home: home.key, ...(at && { address: at }), identity: me.identity, ...(me.account && { account: me.account }), member: me.name, token: me.token, ...(app && { challenge: app }) }) }));
  const { link, error } = await made.json() as { link?: string; error?: string };
  if (!made.ok || !link) return enters.page(error ?? 'The company did not answer.', made.ok ? 502 : made.status, gone, { again });
  // For a sign-in with no address. It does not fail for it.
  if (at) await ask(home.key, '/addresses', { address: at }).catch(() => undefined);
  if (app) return enters.opened(link, gone);
  return reply(null, 302, { Location: `${issuer}/#signed/${link.slice('coconut://pair/'.length)}`, ...gone, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
}

// The one demo company, for a person who reviews Coconuts and has no organization here. It is off without the secret
// `DEMO_PASSWORD_HASH`, the SHA-256 of a long random password. A new password signs out everyone who used the old one.
async function demo(request: Request, env: Env, url: URL): Promise<Response> {
  const hash = env.DEMO_PASSWORD_HASH ?? '';
  if (!/^[a-f0-9]{64}$/.test(hash)) return reply({ error: 'This server has no such sign-in.' }, 404);
  if (url.origin !== issuer) throw new Refused('access_denied', 403);
  if (request.method === 'GET') return enters.demo();
  if (request.method !== 'POST') return reply(null, 405, { Allow: 'GET, POST' });
  if (request.headers.get('origin') !== issuer) throw new Refused('access_denied', 403);
  if (!(await env.MCP_LIMIT.limit({ key: 'signin:' + (request.headers.get('cf-connecting-ip') ?? 'unknown') })).success)
    return enters.page('Too many tries. Wait a minute and sign in again.', 429);
  const { login = '', password = '' } = fields(new URLSearchParams(await read(request, 'application/x-www-form-urlencoded', 1024)));
  if (login.trim().toLowerCase() !== 'demo' || !matches(toHex(sha256(utf8(password.trim()))), hash)) return enters.demo(true);
  const route = homeRoute(new Vault(env.MCP_KEY), DEMO);
  const made = await env.COMPANIES.get(env.COMPANIES.idFromName(route)).fetch(new Request(issuer + '/enter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ route, name: 'Demo company', home: DEMO, identity: 'demo:reviewer', member: 'Sam', token: digest(hash) }) }));
  const { link, error } = await made.json() as { link?: string; error?: string };
  if (!made.ok || !link) return enters.page(error ?? 'The company did not answer.', made.ok ? 502 : made.status, {}, { again: '/signin/demo' });
  return reply(null, 302, { Location: `${issuer}/#signed/${link.slice('coconut://pair/'.length)}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
}

export async function connector(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url), path = url.pathname;
  // The address of a company is its way in: it opens the app with the company chosen.
  const company = enters.entry(url.hostname, new URL(issuer).hostname);
  // A name that is no company's (www, docs) goes on to whatever else the zone has there.
  if (company !== undefined) return company ? reply(null, 302, { Location: `${issuer}/#company/${company}` }) : fetch(request);
  // The directory of ChatGPT reads this token to see that whoever lists this server also runs it.
  if (path === '/.well-known/openai-apps-challenge' && env.OPENAI_APPS_CHALLENGE && url.origin === issuer)
    return new Response(env.OPENAI_APPS_CHALLENGE, { headers: { 'Content-Type': 'text/plain' } });
  if (path === '/delete-account') return reply(null, 302, { Location: `${issuer}/#delete-account` });
  if (path === '/signin/demo') return demo(request, env, url).catch(refused);
  if (path.startsWith('/signin/')) return signin(request, env, url).catch(refused);
  if (path === '/webhook/sale' && price() && env.CHECKOUT_TOKEN) return sold(request, env).catch(refused);
  if (path.startsWith('/connect/')) return source(request, env, url).catch(refused);
  if (path.startsWith('/webhook/')) return webhook(request, env, url).catch(refused);
  if (path === '/company' || path.startsWith('/company/')) return companies(request, env, url).catch(failed);
  if (path !== '/mcp' && !path.startsWith('/.well-known/oauth-') && !path.startsWith('/oauth/')) return null;
  try {
    const origin = request.headers.get('origin');
    if (url.origin !== issuer || (origin !== null && origin !== issuer)) throw new Refused('access_denied', 403);
    if (!env.MCP_LIMIT) throw new Refused('temporarily_unavailable', 503);
    const vault = new Vault(env.MCP_KEY);
    if (request.method === 'GET') {
      if (path === '/.well-known/oauth-protected-resource/mcp' || path === '/.well-known/oauth-protected-resource') return reply(challenge);
      if (path === '/.well-known/oauth-authorization-server') return reply(server);
    }
    if (path === '/mcp') {
      if (request.method !== 'POST') return reply(null, 405, { Allow: 'POST' });
      const bearer = /^Bearer ([\w.-]+)$/i.exec(request.headers.get('authorization') ?? '');
      const token = bearer && parse(vault, 'access', bearer[1]);
      if (!token || url.searchParams.has('access_token')) return unauthorized(!!bearer);
      return await object(env, token.key).fetch(request);
    }
    if (!(await env.MCP_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })).success)
      return reply({ error: 'slow_down' }, 429, { 'Retry-After': '60' });
    if (request.method === 'GET' && path === '/oauth/authorize') return await authorize(url, env, vault);
    if (request.method !== 'POST') return reply(null, 405, { Allow: 'POST' });
    if (path === '/oauth/register') return await register(request, vault);
    if (path === '/oauth/token') return await exchange(request, env, vault);
    for (const op of ['prompt', 'decide', 'finish'] as const) {
      if (path === '/oauth/' + op) return await approval(request, env, vault, op);
    }
    return reply(null, 404);
  } catch (error) { return refused(error); }
}

const socket = (env: Env): Socket => async (route, authorization) => {
  const result = await env.RELAY.fetch(new Request(`${RELAY}/v1/tunnels/${route}/client`, {
    headers: { Upgrade: 'websocket', Authorization: authorization }, redirect: 'manual',
  }));
  if (result.status === 401 || result.status === 404) throw new Unpaired();
  const ws = result.webSocket;
  if (!ws) throw new Refused('temporarily_unavailable', 503);
  ws.binaryType = 'arraybuffer';
  const connection = socketLink(ws);
  ws.accept();
  return connection;
};

export class ConnectorGrant {
  private vault: Vault;
  private pending = Promise.resolve();
  private mac?: Mac;
  private timer?: ReturnType<typeof setTimeout>;
  private site: Site = (request) => company(this.env, request);

  constructor(private ctx: Context, private env: Env) {
    this.vault = new Vault(env.MCP_KEY);
  }

  private async save(value: RecordOfGrant) {
    const encrypted = await this.vault.lock(this.ctx.id.toString(), value);
    await this.ctx.storage.setAlarm(value.until);
    await this.ctx.storage.put('grant', encrypted);
  }

  private async grant() {
    const encrypted = await this.ctx.storage.get('grant');
    if (!encrypted) return null;
    const value = await this.vault.unlock<RecordOfGrant>(this.ctx.id.toString(), encrypted);
    if (!value) throw new Refused('temporarily_unavailable', 503);
    if (value.until > Date.now()) return value;
    await this.clear(value);
    return null;
  }

  private close() {
    clearTimeout(this.timer);
    this.mac?.close();
    this.mac = undefined;
  }

  // A company with no Mac also drops the device of a connection that ended, so its token stops too.
  private async clear(ended?: RecordOfGrant) {
    this.close();
    await this.ctx.storage.deleteAll();
    const mac = ended?.phase === 'session' ? new Mac(ended.pairing, socket(this.env), this.site) : null;
    if (mac?.hosted) await mac.send('DELETE', '/v1/device', {}).catch(() => undefined);
  }

  async alarm() {
    await this.pending;
    const value = await this.grant();
    if (value) await this.ctx.storage.setAlarm(value.until);
  }

  fetch(request: Request) {
    const result = this.pending.then(async () => {
      clearTimeout(this.timer);
      try {
        const saved = await this.grant();
        if (new URL(request.url).pathname === '/mcp') {
          try {
            return await this.rpc(request, saved);
          } finally { await drain(request); }
        }
        const { key, action } = await request.json() as { key: string; action: Action };
        if (action.op === 'begin' && !saved) {
          await this.save(action.grant);
          return reply(null, 303, { Location: issuer + '/#approve/' + key, 'Set-Cookie':
            `${cookie(key)}=${this.vault.proof('browser', key)}; HttpOnly; SameSite=Lax; Path=/oauth; Max-Age=600${issuer.startsWith('https:') ? '; Secure' : ''}` });
        }
        if (action.op === 'exchange' || action.op === 'refresh') return await this.tokens(key, action, saved);
        if (!saved || saved.phase !== 'consent' || action.op === 'begin') throw new Refused('expired_request', 410);
        return await this.consent(key, action, saved);
      } catch (error) {
        if (error instanceof Unpaired) {
          await this.clear();
          return new URL(request.url).pathname === '/mcp' ? unauthorized() : refused(grantError());
        }
        return refused(error);
      } finally {
        if (this.mac) this.timer = setTimeout(() => this.close(), 15_000);
      }
    });
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  private async consent(key: string, action: Extract<Action, { phone: boolean }>, grant: Consent) {
    const name = clientName(grant.redirect);
    const redirect = new URL(grant.redirect);
    if (action.op === 'prompt' && !grant.decision) {
      return reply({ name, host: redirect.host, match: this.vault.proof('match', key).slice(0, 6).toUpperCase(),
        until: grant.until, ...(action.phone ? {} : { phone: proofOf(this.vault, 'phone', key) }) });
    }
    if (action.op === 'decide' && !grant.decision) {
      const setup = action.link && setupOfLink(action.link);
      if (action.approve && (!setup || setup.relay !== RELAY || setup.expires * 1000 < Date.now()))
        throw new Refused('invalid_pairing');
      grant.decision = action.approve ? 'allow' : 'deny';
      grant.link = action.link;
      if (action.phone) {
        grant.until = Math.min(grant.until, Date.now() + 2 * minute);
        await this.save(grant);
        return reply({ done: true });
      }
    } else if (action.op !== 'finish') throw new Refused('expired_request', 410);
    if (!grant.decision) return reply({ waiting: true }, 202);
    if (grant.state !== undefined) redirect.searchParams.set('state', grant.state);
    redirect.searchParams.set('iss', issuer);
    if (grant.decision === 'allow' && grant.link) {
      await this.save({ phase: 'code', challenge: grant.challenge, redirect: grant.redirect, client: grant.client,
        link: grant.link, scope: grant.scope, until: Date.now() + minute });
      redirect.searchParams.set('code', proofOf(this.vault, 'code', key));
    } else {
      await this.clear();
      redirect.searchParams.set('error', 'access_denied');
    }
    return reply({ redirect: redirect.href }, 200, { 'Set-Cookie': cookie(key) + '=; Path=/oauth; Max-Age=0; HttpOnly; SameSite=Lax' });
  }

  private async connected(pairing: Pairing) {
    const mac = this.mac ??= new Mac(pairing, socket(this.env), this.site);
    await mac.get('/v1/state');
    return mac;
  }

  private async tokens(key: string, action: Extract<Action, { client: string }>, grant: RecordOfGrant | null) {
    if (!grant || !matches(grant.client, action.client)) throw grantError();
    if (action.scope && action.scope !== scope && action.scope !== grant.scope) throw new Refused('invalid_scope');
    const name = clientName(grant.redirect);
    let pairing: Pairing, serial: number;
    if (action.op === 'exchange') {
      if (grant.phase !== 'code' || (action.redirect !== undefined && grant.redirect !== action.redirect)
        || !matches(grant.challenge, digest(action.verifier))) throw grantError();
      const setup = setupOfLink(grant.link);
      if (!setup || setup.expires * 1000 <= Date.now()) throw grantError();
      await this.clear();
      pairing = await pairDevice(setup, name === 'a local app' ? 'Local MCP connector' : name + ' connector', socket(this.env), this.site);
      serial = 1;
    } else {
      if (grant.phase !== 'session') throw grantError();
      if (action.serial !== grant.serial) {
        if (action.serial < grant.serial) await this.clear(grant);
        throw grantError();
      }
      await this.connected(grant.pairing);
      pairing = grant.pairing;
      serial = grant.serial + 1;
    }
    await this.save({ client: grant.client, redirect: grant.redirect, phase: 'session', until: Date.now() + lifetime,
      accessUntil: Date.now() + access, scope: grant.scope, pairing, serial });
    return reply({ access_token: proofOf(this.vault, 'access', key, serial), token_type: 'Bearer',
      expires_in: access / 1000, refresh_token: proofOf(this.vault, 'refresh', key, serial), scope: action.scope ?? grant.scope });
  }

  private async rpc(request: Request, grant: RecordOfGrant | null) {
    const token = parse(this.vault, 'access', request.headers.get('authorization')?.slice(7));
    if (!token || grant?.phase !== 'session' || token.serial !== grant.serial || grant.accessUntil <= Date.now()) return unauthorized();
    clientName(grant.redirect);
    const accepts = request.headers.get('accept')?.toLowerCase().split(',').map((type) => type.split(';')[0].trim());
    if (!accepts?.includes('application/json') || !accepts.includes('text/event-stream')) return reply(null, 406);
    const body = await read(request, 'application/json', 6 * 1024 ** 2 + 65536);
    let message;
    try { message = JSON.parse(body); } catch {
      return reply({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } }, 400);
    }
    const result = await respond(await this.connected(grant.pairing), message, request.headers);
    return reply(result.body, result.status);
  }
}
