import { concat, derive, hmac, open, random, seal, sha256 } from '../lib/crypto';
import { fromBase64Url, fromHex, text, toBase64Url, utf8 } from '../lib/tunnel';

export const issuer = process.env.EXPO_PUBLIC_COCONUTS_WEB!;
export const resource = issuer + '/mcp';
export const metadata = issuer + '/.well-known/oauth-protected-resource/mcp';
export const scope = 'widgets';
export const id = () => toBase64Url(random(32));
export const digest = (value: string) => toBase64Url(sha256(utf8(value)));
export const matches = (left: string, right: string) => digest(left) === digest(right);
export const valid = (value: string) => /^[\w-]{43}$/.test(value);
export const cookie = (key: string) => 'coconut-' + key;

export class Refused extends Error {
  constructor(readonly error: string, readonly status = 400) { super(error); }
}

export function scopes(value: unknown) {
  if (value === undefined || value === scope) return scope;
  if (value === scope + ' offline_access' || value === 'offline_access ' + scope) return scope + ' offline_access';
  throw new Refused('invalid_scope');
}

export const reply = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(data === null ? null : JSON.stringify(data), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Pragma': 'no-cache',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', ...headers,
  } });

export const unauthorized = (invalid = true) => reply({ error: invalid ? 'invalid_token' : 'unauthorized' }, 401, {
  'WWW-Authenticate': `Bearer resource_metadata="${metadata}", scope="${scope}"${invalid ? ', error="invalid_token"' : ''}`,
});

export const refused = (error: unknown) => error instanceof Refused
  ? reply({ error: error.error }, error.status, error.status === 401 ? { 'WWW-Authenticate': 'Basic realm="Coconuts"' } : {})
  : reply({ error: 'temporarily_unavailable' }, 503);

export async function read(request: Request, type: string, limit = 16384) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== type) throw new Refused('invalid_request', 415);
  if (Number(request.headers.get('content-length')) > limit) throw new Refused('invalid_request', 413);
  const reader = request.body?.getReader();
  if (!reader) throw new Refused('invalid_request');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    limit -= value?.length ?? 0;
    if (limit < 0) { await reader.cancel(); throw new Refused('invalid_request', 413); }
    try {
      body += decoder.decode(value, { stream: !done });
    } catch { throw new Refused('invalid_request'); }
    if (done) return body;
  }
}

// An answer before the body is read can break the connection, and the next request on it gets a 500.
// Cancelling the body does the same, so read it to its end.
export const drain = async (request: Request) => { if (!request.bodyUsed) await request.body?.pipeTo(new WritableStream()); };

export async function json(request: Request, limit?: number) {
  const body = await read(request, 'application/json', limit);
  try {
    const value: unknown = JSON.parse(body);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {}
  throw new Refused('invalid_request');
}

export const fields = (values: URLSearchParams) => {
  const data: Record<string, string> = Object.create(null);
  values.forEach((value, key) => {
    if (key in data) throw new Refused('invalid_request');
    data[key] = value;
  });
  return data;
};

export class Vault {
  private key: Uint8Array;
  private signing: Uint8Array;
  constructor(secret: string) {
    const raw = secret && fromHex(secret);
    if (!raw || raw.length !== 32) throw new Refused('temporarily_unavailable', 503);
    this.key = derive(raw, resource + '/storage');
    this.signing = derive(raw, resource + '/credentials');
  }
  proof(kind: string, key: string) {
    return toBase64Url(hmac(this.signing, utf8(kind + '\n' + key)));
  }
  async lock(name: string, data: object) {
    const nonce = random(12);
    return toBase64Url(concat(nonce, await seal(this.key, nonce, utf8(JSON.stringify(data)), utf8(name))));
  }
  async unlock<T>(name: string, value: string): Promise<T | null> {
    const bytes = fromBase64Url(value);
    if (!bytes || bytes.length < 28) return null;
    const clear = await open(this.key, bytes.slice(0, 12), bytes.slice(12), utf8(name));
    return clear ? JSON.parse(text(clear)) : null;
  }
}

declare const CALLBACKS: Record<string, string>;
export const clientName = (redirect: string) => {
  const found = Object.entries(CALLBACKS).find(([, url]) => url && url === redirect);
  if (found && redirect.startsWith('https://')) return found[0];
  // ChatGPT also gives a connection its own return address. Only ChatGPT reads what arrives there.
  if (CALLBACKS.ChatGPT && /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/.test(redirect)) return 'ChatGPT';
  if (/^http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost):[1-9][0-9]{0,4}\/callback$/.test(redirect)) {
    try { if (Number(new URL(redirect).port) >= 1024) return 'a local app'; } catch {}
  }
  throw new Refused('invalid_redirect_uri');
};

export const methods = ['none', 'client_secret_basic', 'client_secret_post'];
interface Client { redirects: string[]; method: string }

export async function register(request: Request, vault: Vault) {
  const data = await json(request);
  const { redirect_uris, token_endpoint_auth_method: method = 'client_secret_basic' } = data;
  if (!Array.isArray(redirect_uris) || redirect_uris.length < 1 || redirect_uris.length > 5 ||
    !redirect_uris.every((uri) => typeof uri === 'string' && uri.length < 512 && clientName(uri))) throw new Refused('invalid_redirect_uri');
  const { response_types = ['code'], grant_types = ['authorization_code'] } = data;
  if (typeof method !== 'string' || !methods.includes(method) ||
    !Array.isArray(response_types) || response_types.length !== 1 || response_types[0] !== 'code' ||
    !Array.isArray(grant_types) || !grant_types.includes('authorization_code') ||
    grant_types.some((type) => type !== 'authorization_code' && type !== 'refresh_token'))
    throw new Refused('invalid_client_metadata');
  const client_id = await vault.lock('client', { redirects: redirect_uris, method });
  const auth = method === 'none' ? {} : { client_secret: vault.proof('client', client_id), client_secret_expires_at: 0 };
  return reply({ client_id, ...auth, redirect_uris, token_endpoint_auth_method: method, client_id_issued_at: Math.floor(Date.now() / 1000),
    response_types: ['code'], grant_types: ['authorization_code', 'refresh_token'], scope: scopes(data.scope) }, 201);
}

export async function client(vault: Vault, name: string) {
  const details = name && name.length < 4096 && await vault.unlock<Client>('client', name);
  if (!details) throw new Refused('invalid_client');
  return details;
}

export async function authenticate(request: Request, vault: Vault, form: Record<string, string>) {
  let { client_id: name, client_secret: secret } = form;
  const header = request.headers.get('authorization');
  if (header) {
    if (!/^Basic [a-z0-9+/]+=*$/i.test(header) || secret !== undefined) throw new Refused('invalid_client', 401);
    try {
      const parts = atob(header.slice(6)).split(':');
      if (parts.length !== 2 || name && name !== parts[0]) throw new Error();
      [name, secret] = parts;
    } catch { throw new Refused('invalid_client', 401); }
  }
  const { method } = await client(vault, name);
  if (method !== (header ? 'client_secret_basic' : secret !== undefined ? 'client_secret_post' : 'none')
    || (method !== 'none' && !matches(vault.proof('client', name), secret))) throw new Refused('invalid_client', 401);
  return name;
}
