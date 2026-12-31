// The sign-in of an MCP server (modelcontextprotocol.io, "Authorization"): the way in is the same for each service. A person
// allows Coconuts on a page of the service and never sees a token. The server learns the way from the address of the source.
// Most services take a new app by themselves. One that does not, like Google, needs a client of this server
// (`app_updates.connector.sources`, docs/company.md).
import { random } from '../lib/crypto';
import { toBase64Url } from '../lib/tunnel';
import { digest, Refused } from './access';
import { address, Busy, limited, message } from './sources';

type Fields = Record<string, unknown>;
// `scopes`: what this client asks for at each address. `ask`: what the service wants to hear besides.
interface Client { client_id: string; scopes: Record<string, string>; ask?: Record<string, string> }
declare const SOURCES: { clients?: Record<string, Client>; server?: string } | null;
export interface Keys { SOURCE_CLIENT_SECRETS?: string }

// The way into one service. `named`: it says its own name in each answer.
export interface Door { issuer: string; authorize: string; tokens: string; register?: string; resource: string; scope?: string; way: string; named?: true }
// A client at that service. One of this server has no `secret` here: that is in `SOURCE_CLIENT_SECRETS`.
export interface Entry { client_id: string; secret?: string; way: string }
// What lets the server in after the person has left. `until`: the end of the token of the source, when the service gives an end.
export interface Grant extends Entry { issuer: string; tokens: string; resource: string; refresh?: string; until?: number }
export interface Access { token: string; refresh?: string; until?: number }

const known = () => typeof SOURCES === 'undefined' ? null : SOURCES;
// Only a test server changes an address.
export const via = (url: string) => { const { server } = known() ?? {}; return server ? url.replace('https:/', server) : url; };
// A sign-in is on the host of the source, or beside it when the source is `mcp.` of a domain: auth.linear.app for mcp.linear.app.
// `SHARED`: domains where each name has another owner. On one that is missing here, only the owner of the name `mcp` could borrow a sign-in.
const SHARED = /^\.([^.]+|(com?|net|org|gov|ac|edu|or|ne)\.[a-z]{2}|(workers|pages|deno|fly|replit)\.dev|(web|vercel|netlify|replit|ngrok|ngrok-free|lovable|up\.railway)\.app|(firebaseapp|herokuapp|onrender)\.com|(azurewebsites|cloudfront)\.net|(github|ngrok)\.io)$/;
const beside = (url: string, source: string) => {
  const { hostname } = new URL(url), own = new URL(source).hostname, domain = own.slice(3);
  return hostname === own || (own.startsWith('mcp.') && !SHARED.test(domain) && `.${hostname}`.endsWith(domain));
};
const same = (one: string, other: string) => one.replace(/\/$/, '') === other.replace(/\/$/, '');
const own = (issuer: string) => Object.entries(known()?.clients ?? {}).find(([one]) => same(one, issuer))?.[1];
const GOOGLE = 'https://accounts.google.com';
// Google takes only a client of this server, and gives a person no token that lasts. So without the client, a link leads nowhere.
export const closed = (url: string) => new URL(url).hostname.endsWith('.googleapis.com') && !own(GOOGLE)?.scopes[url];
const safe = (value: unknown) => { try { return address(value); } catch { return undefined; } };
const visible = (value: unknown, most = 8192): value is string => typeof value === 'string' && value.length <= most && /^[\x21-\x7e]+$/.test(value);
const texts = (value: unknown) => Array.isArray(value) ? value.filter((one): one is string => visible(one, 200)) : [];

async function read(url: string | undefined, signal: AbortSignal): Promise<Fields> {
  if (!url) return {};
  const answer = await fetch(via(url), { redirect: 'manual', signal, headers: { Accept: 'application/json', 'User-Agent': 'coconuts' } });
  if (answer.status === 429 || answer.status >= 500) throw new Error(`The service answered ${answer.status}`); // It says nothing about the way in.
  const found = answer.ok ? await message(answer, 0).catch(() => null) : void await answer.body?.cancel();
  return found && typeof found === 'object' ? found as Fields : {};
}
const first = async (places: (string | undefined)[], good: (found: Fields) => unknown, signal: AbortSignal) => {
  for (const place of places) { const found = await read(place, signal); if (good(found)) return found; }
  return undefined;
};

// The access that only reads, where the service names one: `x:read`, `read:x` or `x.readonly`. Otherwise the service chooses.
// `named`: what the source names. Some name only `x:write` there, and `x:read` in `all`, at the sign-in. A source can also
// need what it names for MCP itself, like `juno:mcp`. Other names can hide a change: a bank has `transfers:request`.
const changes = /(^|[.:/_-])(write|admin|manage|delete)(?=$|[.:/_-])/i, itself = /(^|[.:/_-])mcp(?=$|[.:/_-])/i, looks = /(^|[.:/_-])read(only)?(?=$|[.:/_-])/i;
const reads = (named: string[], all: string[]) => {
  const has = new Set([...named, ...all]), from = named.length ? named : all, some = [...new Set(from.flatMap((one) => [one, one.replace(changes, '$1read')]))].filter((one) => has.has(one) && looks.test(one) && !changes.test(one));
  // Without one of these, some give access that nobody can renew.
  const later = ['offline_access', 'offline'].filter((one) => has.has(one)), asks = some.length ? [...some, ...named.filter((one) => itself.test(one) && !changes.test(one))] : later.length && !from.some((one) => changes.test(one)) ? from : [];
  return asks.length ? [...new Set([...asks, ...later])].join(' ') : undefined;
};

// Undefined: this server has no sign-in that lets Coconuts in, so it takes a token of the person.
export async function door(url: string, signal: AbortSignal): Promise<Door | undefined> {
  const { origin, pathname } = new URL(url), hello = await fetch(via(url), { method: 'POST', redirect: 'manual', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'coconuts' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'coconuts', version: '1' } } }) });
  await hello.body?.cancel();
  const told = /resource_metadata="?([^",\s]+)/.exec(hello.headers.get('www-authenticate') ?? '')?.[1], about = '/.well-known/oauth-protected-resource', path = pathname.replace(/\/$/, '');
  // What another server says of itself is no word for this one.
  const source = await first([safe(told), origin + about + path, origin + about], ({ resource }) => safe(resource) && new URL(String(resource)).origin === origin, signal) ?? {};
  const issuer = safe(texts(source.authorization_servers)[0] ?? origin);
  if (!issuer) return undefined;
  const at = new URL(issuer), base = at.origin, end = at.pathname.replace(/\/$/, '');
  const found = await first(['oauth-authorization-server', 'openid-configuration'].map((name) => `${base}/.well-known/${name}${end}`).concat(end ? [`${base}${end}/.well-known/openid-configuration`] : []),
    (one) => typeof one.issuer === 'string' && same(one.issuer, issuer), signal);
  const authorize = safe(found?.authorization_endpoint), tokens = safe(found?.token_endpoint), register = safe(found?.registration_endpoint), client = own(issuer);
  if (!found || !authorize || !tokens || !(client ? client.scopes[url] : register) || !texts(found.code_challenge_methods_supported).includes('S256')) return undefined;
  // A source can name the sign-in of another service. The person would then give that source what opens the other one.
  if (!client && [authorize, tokens, register!].some((one) => !beside(one, url))) return undefined;
  const ways = texts(found.token_endpoint_auth_methods_supported), named = texts(source.scopes_supported), all = texts(found.scopes_supported);
  return { issuer: String(found.issuer), authorize, tokens, resource: typeof source.resource === 'string' ? source.resource : url, ...(!client && { register }),
    scope: client ? client.scopes[url] : reads(named, all),
    way: ['none', 'client_secret_post', 'client_secret_basic'].find((way) => ways.includes(way) && !(client && way === 'none')) ?? 'client_secret_basic',
    ...(found.authorization_response_iss_parameter_supported === true && { named: true }) };
}

// A client for this source. Undefined: the service does not take Coconuts.
export async function enter({ register, issuer, way }: Door, back: string, signal: AbortSignal): Promise<Entry | undefined> {
  const client = own(issuer);
  if (client) return { client_id: client.client_id, way };
  if (!register) return undefined;
  const answer = await fetch(via(register), { method: 'POST', redirect: 'manual', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'coconuts' },
    body: JSON.stringify({ client_name: 'Coconuts', redirect_uris: [back], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: way }) });
  if (answer.status === 429 || answer.status >= 500) throw new Error(`The service answered ${answer.status}`);
  const { client_id, client_secret: secret, token_endpoint_auth_method: said } = answer.ok ? await message(answer, 0) as Fields : (await answer.body?.cancel(), {} as Fields);
  return visible(client_id, 1024) ? { client_id: String(client_id), way: typeof said === 'string' ? said : way, ...(visible(secret, 1024) && { secret: String(secret) }) } : undefined;
}

export const proof = () => toBase64Url(random(32));
// The page of the service. `domain`: of the Google Workspace that the company is, so that Google offers only its accounts.
export function page({ authorize, resource, scope, issuer }: Door, { client_id }: Entry, back: string, state: string, verifier: string, domain?: string) {
  return via(authorize) + '?' + new URLSearchParams({ response_type: 'code', client_id, redirect_uri: back, state, resource, code_challenge: digest(verifier), code_challenge_method: 'S256',
    ...(scope && { scope }), ...own(issuer)?.ask, ...(domain && same(issuer, GOOGLE) && { hd: domain }) });
}

export function secretOf({ SOURCE_CLIENT_SECRETS: all }: Keys, { issuer, client_id, secret }: Pick<Grant, 'issuer' | 'client_id' | 'secret'>) {
  const client = own(issuer);
  if (client?.client_id !== client_id) return secret;
  const found = (JSON.parse(all || '{}') as Record<string, string>)[client_id];
  if (!found) throw new Error('This server has no secret for its client');
  return found;
}

// The service refuses Coconuts, so to try again does not help.
export class Shut extends Error {}

// Null: the service ended this access, so only the person can go on.
async function tokens({ tokens, client_id, way, resource }: Grant, secret: string | undefined, fields: Record<string, string>, signal: AbortSignal): Promise<Access & { scope?: string } | null> {
  const basic = secret && way === 'client_secret_basic';
  const answer = await fetch(via(tokens), { method: 'POST', redirect: 'manual', signal, body: new URLSearchParams({ ...fields, resource, ...(!basic && { client_id }), ...(secret && !basic && { client_secret: secret }) }),
    headers: { Accept: 'application/json', 'User-Agent': 'coconuts', ...(basic && { Authorization: 'Basic ' + btoa(`${encodeURIComponent(client_id)}:${encodeURIComponent(secret)}`) }) } });
  if (limited(answer) || answer.status === 429) throw new Busy('The service is busy', answer.headers);
  const said = await message(answer, 0).catch(() => null) as Fields | null;
  if (answer.status >= 400 && answer.status < 500 && ['invalid_grant', 'invalid_client', 'unauthorized_client', 'admin_policy_enforced'].includes(String(said?.error))) return null;
  if (answer.status >= 400 && answer.status < 500 && answer.status !== 408) throw new Shut(`The service refuses (${answer.status})`);
  if (!answer.ok || !visible(said?.access_token)) throw new Error(`The service gave no token (${answer.status})`);
  const { access_token: token, refresh_token: refresh, expires_in, scope } = said!, lasts = Number(expires_in);
  // With no end in the answer, a token that can be renewed is renewed each hour.
  const seconds = lasts > 0 ? lasts : refresh ? 3600 : undefined;
  return { token: String(token), ...(visible(refresh) && { refresh }), ...(seconds && { until: Date.now() + seconds * 1000 }), ...(typeof scope === 'string' && { scope }) };
}

// What the person allowed. A string says why the company takes nothing.
export async function given(keys: Keys, grant: Grant, scope: string | undefined, code: string, verifier: string, back: string, signal: AbortSignal): Promise<Access | string> {
  const found = await tokens(grant, secretOf(keys, grant), { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: back }, signal);
  if (!found) return 'This try is over. Try again.';
  const { scope: got, ...access } = found, asked = (scope ?? '').split(' ');
  // Google has a box for each access, and a person can go on without it.
  if (own(grant.issuer) && got !== undefined && !asked.some((one) => got.split(/[ ,]/).includes(one))) return 'Coconuts cannot read it yet. Continue again, and tick each box.';
  return access;
}

export async function renewed(keys: Keys, grant: Grant, signal: AbortSignal): Promise<Access> {
  const found = grant.refresh ? await tokens(grant, secretOf(keys, grant), { grant_type: 'refresh_token', refresh_token: grant.refresh }, signal) : null;
  if (!found) throw new Refused('The access ended', 409);
  const { token, refresh = grant.refresh, until } = found; // Some services give a new one each time, and the old one ends.
  return { token, refresh, until };
}
