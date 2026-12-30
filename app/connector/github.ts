// The GitHub App of this server (`app_updates.connector.github_app`, docs/company.md). One app serves every company: a
// company installs it on its account of GitHub, and the server makes a key for only the repositories that the person who
// connected it can open there. A key reads issues and pull requests, ends after an hour and is kept nowhere.
import { Refused } from './access';
import { Busy, few, limited } from './sources';
import { signed } from './stores';

declare const GITHUB_APP: { client_id: string; slug: string; server?: string } | null;
declare const SIGNIN: { github?: { server?: string } } | null;
// The MCP server of GitHub, which takes a key of the app. Any other server takes a token of a person.
export const GITHUB = 'https://api.githubcopilot.com/mcp/';
export interface Keys { GITHUB_APP_PRIVATE_KEY?: string; GITHUB_APP_CLIENT_SECRET?: string }
// The person who connected an installation, and the repositories in it that they could open `at` that time.
export interface Proof { user: number; repositories: number[]; at: number }
export interface Installation { id: number; name: string; proof: Proof }
interface Listed { id: number; account: { id: number; login: string }; suspended_at?: string | null }
type Fields = Record<string, unknown>;

const READS = { issues: 'read', pull_requests: 'read', metadata: 'read' };
export const REPOSITORIES = 500; // GitHub limits a key to so many.
export function githubApp({ GITHUB_APP_PRIVATE_KEY: pem, GITHUB_APP_CLIENT_SECRET: client_secret }: Keys) {
  // A company of another GitHub has an ID that means something else here.
  if (!GITHUB_APP || !pem || !client_secret || (SIGNIN?.github && SIGNIN.github.server !== GITHUB_APP.server)) return undefined;
  const { client_id, slug, server } = GITHUB_APP, web = server ?? 'https://github.com', api = server ? server + '/api/v3' : 'https://api.github.com';
  // The app proves itself with its private key, for a few minutes. The clock of GitHub can be behind.
  const proof = () => signed('RS256', undefined, pem, { iat: Math.floor(Date.now() / 1000) - 60, iss: client_id });
  // Null: GitHub has no such thing for this token.
  const ask = async (token: string, path: string, signal: AbortSignal, body?: Fields): Promise<Fields | null> => {
    const answer = await fetch(api + path, { method: body ? 'POST' : 'GET', redirect: 'manual', signal, ...(body && { body: JSON.stringify(body) }),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts', ...(body && { 'Content-Type': 'application/json' }) } });
    if (limited(answer)) throw new Busy('GitHub is busy', answer.headers);
    if ([404, 422, ...(body ? [403] : [])].includes(answer.status)) return null; // A limit of GitHub is a 403 too, so a question has no answer then.
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    const found = await answer.json();
    if (!found) throw new Error('GitHub gave an empty answer');
    return found;
  };
  // Every page of a list. A person has one installation in each account, and GitHub gives 100 on a page.
  const every = async <T>(token: string, path: string, name: string, signal: AbortSignal, most = 3000) => {
    const list: T[] = [];
    for (let page = 1; list.length < most; page++) {
      const answer = await ask(token, `${path}?per_page=100&page=${page}`, signal), some = (answer ? answer[name] : []) as T[];
      if (!Array.isArray(some)) throw new Error('GitHub gave no list'); // This is not an empty one.
      list.push(...some);
      if (some.length < 100) break;
    }
    return list;
  };
  const mint = async (id: number, signal: AbortSignal, repository_ids?: number[]) =>
    (await ask(await proof(), `/app/installations/${id}/access_tokens`, signal, { permissions: READS, ...(repository_ids && { repository_ids }) }))?.token as string | undefined;
  const key = async (id: number, repositories: number[], signal: AbortSignal) => {
    let token = await mint(id, signal, repositories);
    if (!token) { // One of them is deleted or left the installation. The others still count.
      const all = await mint(id, signal), now = all ? (await every<{ id: number }>(all, '/installation/repositories', 'repositories', signal)).map((one) => one.id) : [];
      const left = repositories.filter((one) => now.includes(one));
      if (left.length) token = await mint(id, signal, left);
    }
    if (!token) throw new Refused('GitHub is not connected any more. Connect it again with connect_source.', 409);
    return token;
  };
  return {
    key,
    url: server ? server + '/mcp/' : GITHUB,
    // The page of GitHub where a person chooses the repositories. `account` is chosen there already.
    install: (state: string, account?: number) => `${web}/apps/${slug}/installations/new${account ? '/permissions' : ''}?` + new URLSearchParams({ ...(account && { suggested_target_id: String(account) }), state }),
    authorize: (state: string, redirect_uri: string) => `${web}/login/oauth/authorize?` + new URLSearchParams({ client_id, redirect_uri, state }),
    has: async (organization: string, signal: AbortSignal) => !!await ask(await proof(), `/orgs/${encodeURIComponent(organization)}/installation`, signal),
    // The installations with a repository that this person can open, and only those repositories. So nobody shows a company
    // what they cannot see on GitHub. `account` and `only` name one of them. Null: the code is not good any more.
    async seen(code: string, redirect_uri: string, signal: AbortSignal, { account, only }: { account?: number; only?: unknown }): Promise<Installation[] | null> {
      const { access_token: token } = await (await fetch(`${web}/login/oauth/access_token`, { method: 'POST', redirect: 'manual', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ client_id, client_secret, code, redirect_uri }) })).json() as Fields;
      if (typeof token !== 'string') return null;
      try {
        const [person, list] = await Promise.all([ask(token, '/user', signal), every<Listed>(token, '/user/installations', 'installations', signal)]);
        if (!Number.isSafeInteger(person?.id)) throw new Error('GitHub named no person');
        const some = list.filter((one) => !one.suspended_at && (account ? one.account.id === account : only === undefined || one.id === only)).slice(0, 20);
        // GitHub can refuse one installation. The others still count.
        const all = await Promise.allSettled(some.map(async ({ id, account: { login } }) => {
          const repositories = (await every<{ id: number }>(token, `/user/installations/${id}/repositories`, 'repositories', signal, REPOSITORIES + 1)).map((one) => one.id);
          return { id, name: login, proof: { user: person!.id as number, repositories: repositories.slice(0, REPOSITORIES + 1), at: Date.now() } };
        }));
        const given = all.flatMap((one) => one.status === 'fulfilled' ? [one.value] : []), failed = all.find((one) => one.status === 'rejected');
        if (failed && !given.length) throw failed.reason;
        return given.filter(({ proof }) => proof.repositories.length);
      } finally { // The server needs this token no more.
        await fetch(`${api}/applications/${client_id}/token`, { method: 'DELETE', redirect: 'manual', signal, body: JSON.stringify({ access_token: token }),
          headers: { Authorization: 'Basic ' + btoa(`${client_id}:${client_secret}`), Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts', 'Content-Type': 'application/json' } }).catch(() => undefined);
      }
    },
    // The repositories that this person can still open, with no token of them. Everyone can open a public one.
    async still(id: number, { user, repositories }: Proof, signal: AbortSignal) {
      const token = await key(id, repositories, signal);
      const [person, found] = await Promise.all([ask(token, `/user/${user}`, signal), every<{ id: number; full_name: string; private: boolean }>(token, '/installation/repositories', 'repositories', signal)]); // A person can have a new login.
      if (person && typeof person.login !== 'string') throw new Error('GitHub named no person');
      const open = new Set(found.filter((one) => !one.private));
      if (person) await few(found.filter((one) => one.private), async (one) => {
        const answer = await ask(token, `/repos/${one.full_name}/collaborators/${encodeURIComponent(person.login as string)}/permission`, signal);
        if (answer && typeof answer.permission !== 'string') throw new Error('GitHub did not say what this person can open');
        if (answer && answer.permission !== 'none') open.add(one);
      }, 10); // GitHub refuses 100 at one time.
      return found.filter((one) => open.has(one)).map((one) => one.id);
    },
  };
}
