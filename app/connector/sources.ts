// The values that the server reads itself, with no agent and no AI. GitHub first, through one GitHub App of the server
// (`app_updates.connector.sign_in.github.app`, docs/company.md): the owner of an organization installs it and chooses the
// repositories. A company reads only the installation of its own organization.
import { fromHex, utf8 } from '../lib/tunnel';
import { Refused } from './access';
import { githubApp } from './signin';
import { signed } from './stores';

// `github`: a search for issues or pull requests. The value is how many there are, or with `list` the first of them as rows.
export interface Source { github: string; list?: number }
export type Sources = Record<string, Source>;
export interface SourceKeys { GITHUB_APP_KEY?: string; GITHUB_APP_WEBHOOK_SECRET?: string }
// The installation of the organization, and its name now.
interface Installation { id: number; account?: { id?: number; login?: string }; suspended_at?: string | null }

export const SEARCHES = 20; // Different ones in one company. GitHub answers 30 in a minute.
const WORDS = 256; // GitHub takes no longer search.
const slow = () => AbortSignal.timeout(8000);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const same = (one: Source) => JSON.stringify([one.github, one.list ?? 0]);

export const reads = (env: SourceKeys) => !!githubApp() && !!env.GITHUB_APP_KEY;

export function sourced(given: unknown): Sources {
  if (!object(given) || !Object.keys(given).length) throw new Refused('Give sources as {"open": {"github": "is:issue is:open"}}, with a source for each named value.');
  return Object.fromEntries(Object.entries(given).map(([name, one]) => {
    if (!object(one) || Object.keys(one).some((key) => key !== 'github' && key !== 'list') || typeof one.github !== 'string')
      throw new Refused(`Give the source of ${name} as {"github": "<search>"}, and list for the first of them.`);
    const github = one.github.trim().replace(/\s+/g, ' '), { list } = one;
    if (!github || github.length > WORDS || !github.isWellFormed()) throw new Refused(`The search of ${name} must contain between 1 and ${WORDS} characters.`);
    // GitHub answers an app only for one of the two kinds.
    if (!/(^|\s)(is|type):(issue|pr|pull-request)(\s|$)/i.test(github)) throw new Refused(`Add is:issue or is:pr to the search of ${name}.`);
    if (/@me\b/i.test(github)) throw new Refused(`The company reads GitHub, and no person does. Write the login in place of @me in the search of ${name}.`);
    if (list !== undefined && (!Number.isInteger(list) || Number(list) < 1 || Number(list) > 20)) throw new Refused(`Give list of ${name} from 1 to 20.`);
    return [name, { github, ...(list !== undefined && { list: Number(list) }) }];
  }));
}

// What each search gives now, by `same`. A refusal says what a person can change. Any other error passes with time.
export async function found(home: string, searches: Source[], env: SourceKeys): Promise<Map<string, unknown>> {
  const { id, slug, web, api } = githubApp()!, organization = Number(/^github:(\d+)$/.exec(home)?.[1]);
  if (!organization) throw new Refused('Only a company of a GitHub organization can read GitHub.');
  const ask = async (path: string, token: string, body?: object) => fetch(api + path, { method: body ? 'POST' : 'GET', signal: slow(), ...(body && { body: JSON.stringify(body) }),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts', ...(body && { 'Content-Type': 'application/json' }) } });
  const read = async <T>(answer: Response) => {
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    return await answer.json() as T;
  };
  const app = await signed('RS256', undefined, env.GITHUB_APP_KEY!, { iss: id });
  let mine: Installation | undefined;
  for (let page = 1; !mine; page++) {
    const some = await read<Installation[]>(await ask(`/app/installations?per_page=100&page=${page}`, app));
    mine = some.find(({ account }) => account?.id === organization);
    if (some.length < 100) break;
  }
  if (!mine?.account?.login || mine.suspended_at) throw new Refused(`An owner of the GitHub organization must first install the app and choose the repositories that everyone in the company may read: ${web}/apps/${slug}/installations/new`, 409);
  const { login } = mine.account;
  const { token } = await read<{ token: string }>(await ask(`/app/installations/${mine.id}/access_tokens`, app, { permissions: { issues: 'read', pull_requests: 'read' } }));
  const all = new Map(searches.map((one) => [same(one), one]));
  return new Map(await Promise.all([...all].map(async ([key, { github, list }]) => {
    // Without the organization, GitHub would also count what is public anywhere.
    const answer = await ask('/search/issues?' + new URLSearchParams({ q: `${github} org:${login}`, per_page: String(list ?? 1) }), token);
    if (answer.status === 422) throw new Refused(`GitHub does not understand this search, or cannot read a repository in it: ${github}`);
    const { total_count, incomplete_results, items } = await read<{ total_count: number; incomplete_results: boolean; items: { title: string; number: number; html_url: string }[] }>(answer);
    if (incomplete_results || !Number.isInteger(total_count)) throw new Error('GitHub did not finish the search');
    return [key, list ? items.slice(0, list).map(({ title, number, html_url }) => ({ title, detail: '#' + number, url: html_url })) : total_count] as const;
  })));
}

// Did GitHub sign this message with the secret of the app?
export async function told(body: string, signature: string | null, secret: string) {
  const given = fromHex(/^sha256=([a-f0-9]{64})$/.exec(signature ?? '')?.[1] ?? '');
  if (!given?.length) return false;
  const key = await crypto.subtle.importKey('raw', utf8(secret) as Uint8Array<ArrayBuffer>, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, given as Uint8Array<ArrayBuffer>, utf8(body) as Uint8Array<ArrayBuffer>);
}
