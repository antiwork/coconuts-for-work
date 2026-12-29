// GitHub as a source, through a GitHub App (`app_updates.connector.github_app`, docs/company.md). One App serves every
// company of the server. A company keeps which installation and which repositories its person chose, and no token: each
// read gets a new one from GitHub, which ends after an hour and reads the issues and pull requests of only these.
import { Refused } from './access';
import { answer, slow } from './signin';

declare const GITHUB_APP: { slug: string; client_id: string } | null;
export interface Secrets { GITHUB_APP_CLIENT_SECRET?: string; GITHUB_APP_PRIVATE_KEY?: string }
export interface Installation { id: number; account: string; repositories: number[] }
interface Found { id: number; account: { id: number; login: string } }

const WEB = 'https://github.com', API = 'https://api.github.com';
export const MOST = 500; // GitHub limits a token to so many repositories.
export const HOST = 'api.githubcopilot.com'; // GitHub's own MCP server. The tokens of the App go nowhere else.
const headers = (token: string) => ({ Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts' });

// The key of a GitHub App is in PKCS #1, and Web Crypto takes only PKCS #8: the same key after a fixed header.
async function signer(pem: string) {
  const key = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\\n|\s/g, '')), (one) => one.charCodeAt(0));
  const part = (tag: number, body: number[]) => [tag, 0x82, body.length >> 8, body.length & 255, ...body];
  const whole = pem.includes('BEGIN RSA') ? new Uint8Array(part(0x30, [2, 1, 0, 0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0, ...part(4, [...key])])) : key;
  return crypto.subtle.importKey('pkcs8', whole, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}
const url64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function proof(client_id: string, pem: string) {
  const now = Math.floor(Date.now() / 1000), json = (value: object) => url64(new TextEncoder().encode(JSON.stringify(value)));
  const body = `${json({ alg: 'RS256', typ: 'JWT' })}.${json({ iat: now - 60, exp: now + 300, iss: client_id })}`;
  return `${body}.${url64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signer(pem), new TextEncoder().encode(body))))}`;
}

// Null without the App or one of its secrets. A person then gives GitHub a token, as with each other server.
export function app({ GITHUB_APP_CLIENT_SECRET: client_secret, GITHUB_APP_PRIVATE_KEY: pem }: Secrets) {
  if (!GITHUB_APP || !client_secret || !pem) return null;
  const { slug, client_id } = GITHUB_APP;
  // Every page of a list that GitHub gives to this person.
  const all = async <T>(token: string, path: string, name: string, most: number) => {
    const list: T[] = [];
    for (let page = 1; list.length <= most; page++) {
      const some = (await answer(await fetch(`${API}${path}?per_page=100&page=${page}`, { headers: headers(token), signal: slow() })))[name];
      if (!Array.isArray(some)) throw new Error(`GitHub named no ${name}`);
      list.push(...some);
      if (some.length < 100) break;
    }
    return list;
  };
  return {
    authorize: (state: string, redirect: string) => `${WEB}/login/oauth/authorize?${new URLSearchParams({ client_id, redirect_uri: redirect, state })}`,
    // The page where a person installs the App, or changes its repositories. GitHub then sends them to the callback.
    install: (state: string) => `${WEB}/apps/${slug}/installations/new?${new URLSearchParams({ state })}`,
    // What this person can see, while `work` runs. Their token ends with it.
    async person<T>(code: string, redirect: string, work: (sees: { installations: () => Promise<Found[]>; repositories: (id: number) => Promise<number[]> }) => Promise<T>) {
      const { access_token, error } = await answer(await fetch(`${WEB}/login/oauth/access_token`, { method: 'POST', signal: slow(),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_id, client_secret, code, redirect_uri: redirect }) }));
      if (typeof access_token !== 'string') throw new Error(typeof error === 'string' ? `GitHub gave no token (${error})` : 'GitHub gave no token');
      try {
        return await work({
          installations: async () => (await all<Found & { suspended_at?: string | null }>(access_token, '/user/installations', 'installations', 1000)).filter((one) => !one.suspended_at),
          repositories: async (id) => (await all<{ id: number }>(access_token, `/user/installations/${id}/repositories`, 'repositories', MOST)).map((one) => one.id),
        });
      } finally {
        await fetch(`${API}/applications/${client_id}/token`, { method: 'DELETE', signal: slow(), body: JSON.stringify({ access_token }),
          headers: { ...headers(''), Authorization: 'Basic ' + btoa(`${client_id}:${client_secret}`) } }).catch(() => undefined);
      }
    },
    async token({ id, account, repositories }: Installation) {
      const made = await fetch(`${API}/app/installations/${id}/access_tokens`, { method: 'POST', signal: slow(), headers: headers(await proof(client_id, pem)),
        body: JSON.stringify({ repository_ids: repositories, permissions: { issues: 'read', pull_requests: 'read' } }) });
      // The App is not there any more, it is suspended, or it lost one of the repositories.
      if ([403, 404, 422].includes(made.status)) throw new Refused(`GitHub no longer lets Coconuts read all of these repositories of ${account}. Connect it again.`, 409);
      const { token } = await answer(made);
      if (typeof token !== 'string') throw new Error('GitHub gave no token');
      return token;
    },
  };
}
