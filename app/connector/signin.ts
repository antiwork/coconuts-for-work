// Sign-in at the server with GitHub or Google (`app_updates.connector.sign_in`, docs/company.md). One OAuth app of the
// server serves every company: the company of a person is their GitHub organization or their Google Workspace domain.
// A personal Google account is in no domain, so it has a company of its own (`personal`).
import { named } from '../lib/address';
import { fromBase64Url, text } from '../lib/tunnel';

export { named };

// `organization` and `domain` are for a server of one company: nobody else comes in.
interface GitHub { client_id: string; organization?: string; server?: string }
interface Google { client_id: string; domain?: string }
// `addresses`: a zone. Each company has an address in it, `<name>.<zone>`, which the person who starts it chooses.
declare const SIGNIN: { addresses?: string; github?: GitHub; google?: Google } | null;

export const zone = () => SIGNIN?.addresses ?? '';
// The company that the address of a request names: `acme` for `acme.<zone>`. `null` for an address that is no company's.
export function entry(host: string, home: string): string | null | undefined {
  const all = zone();
  if (!all || host === home || !host.endsWith('.' + all)) return undefined;
  const name = host.slice(0, -all.length - 1);
  return named(name) ? name : null;
}

// `key` never changes for an organization or a domain. `name` is what people read.
// `address`: the company that a sign-in with no address found.
export interface Home { key: string; name: string; address?: string }
// The company of a personal Google account has the ID of that account as its key, so no two people share one. A domain has no
// colon, so its key is never one of these. `personal`: the one identity that comes in, or nothing for the company of an organization.
const OWN = 'google:person:';
export const personal = (home = '') => home.startsWith(OWN) ? 'google:' + home.slice(OWN.length) : undefined;
// `kept`: why the person cannot take the address that they asked for, when it has no company yet.
// `organization`: that address is the name of an organization in which the server does not see the person.
// `token`: asks the provider later whether the person still belongs (`still`). Only the provider reads it.
// `email`: of a personal account, for the page that its person reads (`alone`). Nothing keeps it.
export interface Person { identity: string; account?: string; name: string; homes: Home[]; token: string; kept?: string; organization?: string; email?: string }
export interface Provider {
  authorize(state: string, redirect: string): string;
  who(code: string, redirect: string, secret: string, address?: string): Promise<Person>;
  // Is this account still in the organization or the domain? In a company of its own it is, for as long as its token works.
  // It throws when the provider gives no clear answer.
  // Null: the sign-in ended, and that says nothing of the organization. `renewed` keeps the token that takes the place of this one.
  still(token: string, identity: string, home: string, secret: string, renewed: (token: string) => Promise<void>): Promise<boolean | null>;
  // The pages where an owner approves the app, and where a member asks for it. For an organization that limits apps.
  approval?(organization?: string): Approval;
}
export interface Approval { owner: string; member: string; organization?: string }
// The account is real, and it has no company here.
export class Denied extends Error {
  constructor(message: string, readonly organization?: string) { super(message); }
}
export const HOMES = 30;

const slow = () => AbortSignal.timeout(5000); // A person waits for a check.
const answer = async (reply: Response): Promise<Record<string, unknown>> => {
  if (!reply.ok) throw new Error(`${new URL(reply.url).host} answered ${reply.status}`);
  return await reply.json() as Record<string, unknown>;
};
// At most 80 characters, and never half of a pair.
const short = (value: unknown, fallback: string, most = 80) =>
  (typeof value === 'string' && value.trim() ? value.trim() : fallback).slice(0, most).replace(/[\uD800-\uDBFF]$/, '').toWellFormed();

const github = ({ client_id, organization, server }: GitHub): Provider => {
  const web = server ?? 'https://github.com', api = server ? server + '/api/v3' : 'https://api.github.com';
  // A token of GitHub is its access token. Where that ends after 8 hours ("Token expiration" of the OAuth app), a space and the refresh token follow it.
  const headers = (token: string) => ({ Authorization: 'Bearer ' + token.split(' ')[0], Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts' });
  const grant = async (fields: Record<string, string>, signal?: AbortSignal) => answer(await fetch(`${web}/login/oauth/access_token`, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_id, ...fields }) }));
  const given = ({ access_token, refresh_token, error }: Record<string, unknown>) => {
    if (typeof access_token !== 'string') throw new Error(typeof error === 'string' ? `GitHub gave no token (${error})` : 'GitHub gave no token');
    return typeof refresh_token === 'string' ? `${access_token} ${refresh_token}` : access_token;
  };
  // The organizations in which the person is an active member. One that limits OAuth apps is not in the list
  // until an owner of it approves this app.
  const homesOf = async (token: string): Promise<Home[] | null> => {
    const all: { state?: string; organization?: { id?: unknown; login?: unknown } }[] = [];
    for (let page = 1; page <= 10; page++) {
      const reply = await fetch(`${api}/user/memberships/orgs?state=active&per_page=100&page=${page}`, { headers: headers(token), signal: slow() });
      if (reply.status === 401) return null; // The token ended, or the person or GitHub took it back.
      const some = await answer(reply) as unknown;
      if (!Array.isArray(some)) throw new Error('GitHub named no organizations');
      all.push(...some);
      if (some.length < 100) break;
    }
    return all.filter((one) => one.state === 'active' && Number.isSafeInteger(one.organization?.id) && typeof one.organization?.login === 'string')
      .map((one) => ({ key: 'github:' + one.organization!.id, name: short(one.organization!.login, '') }));
  };
  return {
    // An Enterprise Server has no such limit.
    approval: server ? undefined : (name) => ({ organization: name, member: `${web}/settings/connections/applications/${encodeURIComponent(client_id)}`,
      owner: name ? `${web}/organizations/${name}/settings/oauth_application_policy` : `${web}/settings/organizations` }),
    // The token is the person, so `identity` needs no check.
    async still(token, _identity, home, client_secret, renewed) {
      let homes = await homesOf(token);
      const refresh_token = token.split(' ')[1];
      if (!homes && refresh_token) {
        // It works once, and an answer that comes too late loses the next one. So this waits longer than a check.
        const next = await grant({ client_secret, refresh_token, grant_type: 'refresh_token' }, AbortSignal.timeout(20_000));
        if (next.error === 'bad_refresh_token') return null; // The person or GitHub took it back, or nobody used it for 6 months.
        await renewed(token = given(next));
        homes = await homesOf(token);
        if (!homes) throw new Error('GitHub refused its new token');
      }
      // An organization that blocks this app is not in the list either, so GitHub then says the same as for a person who left.
      return homes && homes.some((one) => one.key === home);
    },
    authorize: (state, redirect_uri) => `${web}/login/oauth/authorize?` + new URLSearchParams({ client_id, redirect_uri, scope: 'read:org', state, allow_signup: 'false' }),
    async who(code, redirect_uri, client_secret, address) {
      const token = given(await grant({ client_secret, code, redirect_uri }));
      const user = await answer(await fetch(api + '/user', { headers: headers(token) }));
      if (!Number.isSafeInteger(user.id) || typeof user.login !== 'string') throw new Error('GitHub named no account');
      const homes = (await homesOf(token) ?? []).filter((one) => !organization || one.name.toLowerCase() === organization.toLowerCase());
      // Nobody takes the address with the name of an organization of other people.
      let kept: string | undefined, other = organization;
      if (address && !homes.some((one) => one.name.toLowerCase() === address)) {
        const found = (await fetch(`${api}/orgs/${address}`, { headers: headers(token) })).status;
        if (found !== 404 && found !== 200) throw new Error(`GitHub answered ${found} for the organization`);
        if (found === 200) {
          kept = `The address ${address} is kept for the organization ${address} on GitHub. Coconuts does not see ${user.login} in it.`;
          other ??= address;
        }
      }
      if (!homes.length) throw new Denied(organization ? `${user.login} is not a member of ${organization} on GitHub that Coconuts can see.`
        : `${user.login} is in no organization on GitHub that Coconuts can see.`, other);
      return { identity: 'github:' + user.id, account: user.login, name: short(user.name, user.login), homes, token, kept, organization: other };
    },
  };
};

// What Google says of the person, checked. The token came from Google over TLS, in answer to our secret, so its
// signature is not checked again (OpenID Connect Core, 3.1.3.7).
export function googleMember(claims: Record<string, unknown>, client_id: string, domain: string | undefined, now = Date.now(), address?: string): Omit<Person, 'token'> {
  const { iss, aud, exp, sub, email, email_verified, hd, name } = claims;
  if ((iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') || aud !== client_id || typeof exp !== 'number' || exp * 1000 <= now
    || typeof sub !== 'string' || !/^\d{1,255}$/.test(sub)) throw new Error('Google named no account');
  const who = typeof email === 'string' ? email : 'This account';
  // Google gives `hd` for each account of a Workspace, also when the sign-in asked for none. The email address of any other
  // account proves nothing here: a person can keep one of a company that they left. So it opens no company but their own, and
  // takes no address.
  if (hd === undefined && !domain) return { identity: 'google:' + sub, name: short(name, 'Owner'), email: who,
    homes: [{ key: OWN + sub, name: `${short(name, 'Owner', 70)}’s company` }] };
  if (typeof hd !== 'string' || !/^[a-z0-9.-]{1,80}$/.test(hd)) throw new Denied(`${who} is not an account of a Google Workspace.`);
  if ((domain && hd !== domain) || email_verified !== true || typeof email !== 'string' || !email.toLowerCase().endsWith('@' + hd))
    throw new Denied(`${who} is not an account of ${domain ?? hd}.`);
  // A Workspace takes only the address with the name of its domain, so it takes the name of nobody else.
  const own = hd.split('.')[0];
  const kept = address && address !== own ? `With Google, the address of ${hd} is ${own}. Sign in there, or take ${address} with GitHub.` : undefined;
  return { identity: 'google:' + sub, name: short(name, email.split('@')[0]), homes: [{ key: 'google:' + hd, name: hd }], kept };
}

const TOKEN = 'https://oauth2.googleapis.com/token';
const token = async (reply: Response) => {
  const { id_token, refresh_token } = await answer(reply), part = typeof id_token === 'string' ? fromBase64Url(id_token.split('.')[1] ?? '') : null;
  if (!part) throw new Error('Google gave no token');
  return { claims: JSON.parse(text(part)) as Record<string, unknown>, refresh_token };
};

const google = ({ client_id, domain }: Google): Provider => ({
  authorize: (state, redirect_uri) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id, redirect_uri, response_type: 'code', scope: 'openid email profile', state, ...(domain && { hd: domain }),
    access_type: 'offline', prompt: 'select_account consent' }), // Google gives a token for later only with the consent.
  async who(code, redirect_uri, client_secret, address) {
    const { claims, refresh_token } = await token(await fetch(TOKEN, { method: 'POST',
      body: new URLSearchParams({ code, client_id, client_secret, redirect_uri, grant_type: 'authorization_code' }) }));
    const person = googleMember(claims, client_id, domain, Date.now(), address);
    if (typeof refresh_token !== 'string') throw new Error('Google gave no token for later');
    return { ...person, token: refresh_token };
  },
  async still(refresh_token, identity, home, client_secret) {
    const reply = await fetch(TOKEN, { method: 'POST', signal: slow(),
      body: new URLSearchParams({ refresh_token, client_id, client_secret, grant_type: 'refresh_token' }) });
    // The account is gone or suspended, or the person took the token back.
    if (reply.status === 400 && (await reply.clone().json().catch(() => null) as { error?: string } | null)?.error === 'invalid_grant') return null;
    const { iss, aud, sub, hd } = (await token(reply)).claims;
    if ((iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') || aud !== client_id || 'google:' + sub !== identity) throw new Error('Google named another account');
    // The company stays with its person, also when a Workspace takes over the account. A server of one domain keeps none.
    if (personal(home)) return !domain && personal(home) === identity;
    if (typeof hd !== 'string') throw new Error('Google named no domain');
    return 'google:' + hd === home;
  },
});

export const providers = (): Record<string, Provider | undefined> =>
  ({ github: SIGNIN?.github && github(SIGNIN.github), google: SIGNIN?.google && google(SIGNIN.google) });

const escaped = (value: string) => value.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

// The look of the app (lib/theme.ts, and Sheet, Title and Button of lib/invite.tsx), light and dark. The policy lets a page style itself and load nothing.
const STYLE = `<style>:root { color-scheme: light dark; --ground: #F2F2F5; --card: #FFF; --faint: #E4E4E9; --ink: #111113; --soft: #62626A; --on: #FFF }
@media (prefers-color-scheme: dark) { :root { --ground: #000; --card: #1C1C1F; --faint: #2C2C31; --ink: #F5F5F7; --soft: #A6A6AF; --on: #111113 } }
body { font: 17px/24px system-ui, sans-serif; max-width: 400px; margin: 0 auto; padding: 12vh 16px 24px; background: var(--ground); color: var(--soft) }
header { display: flex; align-items: center; gap: 12px; margin-bottom: 32px } h1, b, header, [role=alert] { color: var(--ink); font-weight: 600 }
h1 { font-size: 28px; line-height: 32px; letter-spacing: -.7px; font-weight: 700 } h1, p, ul, form { margin: 16px 0 0; padding: 0; list-style: none } main > :first-child { margin-top: 0 } h1 + p:not(:has(.b)) { margin-top: 8px } li + li { margin-top: 8px }
a { color: inherit; text-underline-offset: 3px } body > a { display: block; margin-top: 16px; padding: 10px; color: var(--ink); font-weight: 600; text-align: center; text-decoration: none }
.b { display: block; padding: 14px 16px; border-radius: 26px; background: var(--faint); color: var(--ink); font-weight: 600; text-decoration: none }
li .b::after { content: "›" / ""; float: right; color: var(--soft) } .t { text-align: center } .m { background: var(--ink); color: var(--on) }
label { display: block; margin-top: 16px } input, button { box-sizing: border-box; width: 100%; font: inherit; border: 0 } button { margin-top: 16px; cursor: pointer }
input { display: block; margin-top: 8px; padding: 16px; border-radius: 16px; background: var(--faint); color: var(--ink) } aside { margin-top: 32px } main { overflow-wrap: anywhere }</style>`;
const BRAND = `<header><svg width="40" height="40" viewBox="0 0 38 38" aria-hidden="true"><rect width="38" height="38" rx="9.5" fill="var(--card)"/><g fill="var(--ink)"><circle cx="13" cy="14" r="4"/><circle cx="25" cy="14" r="4"/><circle cx="20" cy="25" r="4"/></g></svg>Coconuts for Work</header>`;

const back = (to: string) => `<a href="${to}">Back to Coconuts</a>`;
const sheet = (body: string, status: number, headers: Record<string, string>) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Coconuts</title>${STYLE}
${BRAND}<main>${body}</main>${back('/')}`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    ...headers } });

// For a page of a sign-in that the phone app opened in the browser of the phone: `/` would open the web app there, so the
// way back is the app. Anything that is no page stays as it is.
export const fromApp = async (answer: Response) => answer.headers.get('content-type')?.startsWith('text/html')
  ? new Response((await answer.text()).replace(back('/'), back('coconut://')), answer) : answer;

// An organization that limits OAuth apps looks like one that the person is not in, so each page that ends there says how to open it.
const approving = ({ owner, member, organization }: Approval) => `<p><b>${organization ? `Are you in ${escaped(organization)}?` : 'Is an organization missing?'}</b> It may limit the apps that its members use.</p>
<p><b>An owner</b> opens <a href="${escaped(owner)}" target="_blank" rel="noreferrer">${organization ? `the OAuth app policy of ${escaped(organization)}` : 'their organizations on GitHub'}</a>${organization ? '' : ', then Settings, then OAuth app policy (under Third-party Access),'} and approves Coconuts.</p>
<p><b>A member</b> opens <a href="${escaped(member)}" target="_blank" rel="noreferrer">Coconuts on GitHub</a> and asks for access.</p>`;
// `again`: begins the same sign-in once more. `approval`: how the server gets to see an organization.
// `other`: the same sign-in with no address, for a person whose address was refused.
export interface Help { again?: string; approval?: Approval; other?: string }
// After an error, "Try again" is the one thing to do. Under a list that worked (`listed`) it is quiet, apart from the rows, and a line says what it is for.
const helped = ({ again, approval, other }: Help, listed = false) => {
  const help = (approval ? approving(approval) : listed && again ? '<p><b>Is your company missing?</b></p>' : '')
    + (again ? `<p><a class="b t${listed ? '' : ' m'}" href="${escaped(again)}">Try Again</a></p>` : '')
    + (other ? `<p><a class="b t" href="${escaped(other)}">Use Another Address</a></p>` : '');
  return listed && help ? `<aside>${help}</aside>` : help;
};

// What a person reads when the sign-in ends without a company.
export const page = (line: string, status: number, headers: Record<string, string> = {}, help: Help = {}) =>
  sheet(`<p role="alert">${escaped(line)}</p>${helped(help)}`, status, headers);

// A person of more than one organization says which company to open. Each address works for this browser, for ten minutes.
export const choice = (homes: Home[], address: (index: number) => string, title = 'Which company?', help: Help = {}) => sheet(
  `<h1>${escaped(title)}</h1><ul>${homes.map((home, index) =>
    `<li><a class="b" href="${escaped(address(index))}">${escaped(home.address ? `${home.address}.${zone()}` : home.name)}</a></li>`).join('')}</ul>${helped(help, true)}`,
  200, {});

// The sign-in with GitHub, for a person whose company uses it.
const onGitHub = (app: string, company = '') => escaped(`/signin/github?${new URLSearchParams({ ...(company && { company }), ...(app && { app }) })}`);

// A personal Google account opens a company of its own, never the one at an address (`asked`). Many people have such an
// account and one of their team, so this page names the one they picked before a company starts. `open`: their own company.
export const alone = (email: string, asked: string, app: string, open: string, again: string) => {
  const hub = !!providers().github, work = `your work Google account${hub ? ' or GitHub' : ''}`, who = `<b>${escaped(email)}</b>`, name = `<b>${escaped(asked)}</b>`;
  const own = `<p><a class="b t${asked ? '' : ' m'}" href="${escaped(open)}">${asked ? 'Open Your' : 'Start a'} Separate Company</a></p>`;
  const team = `<p><a class="b t${asked ? ' m' : ''}" href="${escaped(again)}">Choose Another Account</a></p>`
    + (hub ? `<p><a class="b t" href="${onGitHub(app, asked)}">Continue with GitHub</a></p>` : '');
  return sheet(asked ? `<h1>This account cannot open ${escaped(asked)}</h1><p>${who} is a personal Google account. To open ${name}, use ${work}.</p>${team}
<aside><p><b>Want to use your personal account?</b> It opens a separate company, only for you.</p>${own}</aside>`
    : `<h1>This is a personal account</h1><p>With ${who}, you can start a separate company, only for you.</p>${own}
<aside><p><b>Looking for your team’s widgets?</b> Use ${work}.</p>${team}</aside>`, asked ? 403 : 200, {});
};

// No organization of the person has a company here, so they start one. The address goes through the same sign-in once
// more: the provider checks it, and each rule of an address holds. `taken`: who signs in to the company that has the name
// of their organization as its address. With Google that name is the only one, so another one needs GitHub.
export const starting = (homes: Home[], account: string, app: string, taken: string | undefined, headers: Record<string, string>, help: Help) => {
  const own = homes.length === 1 ? homes[0].name.toLowerCase().split('.')[0] : '', free = named(own) && !taken;
  const form = (address: string) => `<form action="/signin/${account}">${app && `<input type="hidden" name="app" value="${escaped(app)}">`}${address}<button class="b t m">Continue</button></form>`;
  const other = providers().github ? `<p>To start a company at another address, use GitHub.</p><p><a class="b t m" href="${onGitHub(app)}">Continue with GitHub</a></p>` : '';
  const domain = escaped(homes[0].name), start = '<h1>Start your company</h1><p>Your organization has no company here yet.';
  return sheet((account !== 'google' ? `${start} Choose its address, then select Continue.</p>${form(`<label>Name before .${escaped(zone())}
<input name="company" value="${free ? own : ''}" placeholder="your-company" maxlength="39" pattern="[A-Za-z0-9]([A-Za-z0-9\\-]*[A-Za-z0-9])?" title="Letters, numbers and hyphens" autocomplete="off" autocapitalize="none" spellcheck="false" required></label>`)}`
    : free ? `${start} Its address will be <b>${own}.${escaped(zone())}</b>.</p>${form(`<input type="hidden" name="company" value="${own}">`)}`
    : taken === 'github' ? `<h1>Sign in with GitHub</h1><p><b>${own}</b> already has a company that signs in with GitHub.</p><p><a class="b t m" href="${onGitHub(app, own)}">Continue with GitHub</a></p>
<p>Not your company? <a href="${onGitHub(app)}">Start one at another address</a>.</p>`
    : `<h1>This address cannot be used</h1><p>With Google, the address of ${domain} can only be <b>${escaped(own)}</b>. ${taken ? 'Another company has it.' : 'Coconuts does not give out that name.'}</p>${other}`)
    + helped(help, true), 200, headers);
};

// The sign-in of the demo company (docs/company.md, "A demo company for a reviewer"). A form sends no `Origin` under
// `no-referrer`, and the server asks for it.
export const demo = (wrong = false) => sheet(
  `<h1>Open the demo company</h1><p>Use the login and password you were given. The company has sample data.</p>
${wrong ? '<p role="alert">The login or the password is wrong.</p>' : ''}<form method="post"><label>Login<input name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="b t m">Sign In</button></form>`,
  wrong ? 403 : 200, { 'Referrer-Policy': 'same-origin' });

// The end of a sign-in that the phone app began: the link opens the app and pairs it, once.
export const opened = (link: string, headers: Record<string, string>) => /^coconut:\/\/pair\/[a-z2-7]+$/.test(link) ? sheet(
  `<meta http-equiv="refresh" content="0;url=${link}"><h1>You are signed in</h1>
<p><a class="b t m" href="${link}">Open Coconuts</a></p>`,
  200, headers) : page('The sign-in did not finish. Start again.', 502, headers);
