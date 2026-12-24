// Sign-in at the server with GitHub or Google (`app_updates.connector.sign_in`, docs/company.md). One OAuth app of the
// server serves every company: the company of a person is their GitHub organization or their Google Workspace domain.
import { named } from '../lib/address';
import { fromBase64Url, text } from '../lib/tunnel';

export { named };

// `organization` and `domain` are for a server of one company: nobody else comes in.
interface GitHub { client_id: string; organization?: string; server?: string }
interface Google { client_id: string; domain?: string }
// `addresses`: a zone. Each company has an address in it, `<name>.<zone>`, which a person chooses first.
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
export interface Home { key: string; name: string }
// `kept`: why the person cannot take the address that they asked for, when it has no company yet.
export interface Person { identity: string; name: string; homes: Home[]; kept?: string }
export interface Provider {
  authorize(state: string, redirect: string): string;
  who(code: string, redirect: string, secret: string, address?: string): Promise<Person>;
}
// The account is real, and it has no company here.
export class Denied extends Error {}
export const HOMES = 30;

const answer = async (reply: Response): Promise<Record<string, unknown>> => {
  if (!reply.ok) throw new Error(`${new URL(reply.url).host} answered ${reply.status}`);
  return await reply.json() as Record<string, unknown>;
};
// At most 80 characters, and never half of a pair.
const short = (value: unknown, fallback: string) =>
  (typeof value === 'string' && value.trim() ? value.trim() : fallback).slice(0, 80).replace(/[\uD800-\uDBFF]$/, '').toWellFormed();

const github = ({ client_id, organization, server }: GitHub): Provider => {
  const web = server ?? 'https://github.com', api = server ? server + '/api/v3' : 'https://api.github.com';
  return {
    authorize: (state, redirect_uri) => `${web}/login/oauth/authorize?` + new URLSearchParams({ client_id, redirect_uri, scope: 'read:org', state, allow_signup: 'false' }),
    async who(code, redirect_uri, client_secret, address) {
      const { access_token } = await answer(await fetch(`${web}/login/oauth/access_token`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_id, client_secret, code, redirect_uri }) }));
      if (typeof access_token !== 'string') throw new Error('GitHub gave no token');
      const headers = { Authorization: 'Bearer ' + access_token, Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts' };
      const user = await answer(await fetch(api + '/user', { headers }));
      if (!Number.isSafeInteger(user.id) || typeof user.login !== 'string') throw new Error('GitHub named no account');
      // The organizations in which the person is an active member. One that limits OAuth apps is not in the list
      // until an owner of it approves this app.
      const listed = await (await fetch(`${api}/user/memberships/orgs?state=active&per_page=100`, { headers })).json().catch(() => null);
      const homes = (Array.isArray(listed) ? listed as { state?: string; organization?: { id?: unknown; login?: unknown } }[] : [])
        .filter((one) => one.state === 'active' && Number.isSafeInteger(one.organization?.id) && typeof one.organization?.login === 'string')
        .map((one) => ({ key: 'github:' + one.organization!.id, name: short(one.organization!.login, '') }))
        .filter((one) => !organization || one.name.toLowerCase() === organization.toLowerCase());
      // Nobody takes the address with the name of an organization of other people.
      let kept: string | undefined;
      if (address && !homes.some((one) => one.name.toLowerCase() === address)) {
        const found = (await fetch(`${api}/orgs/${address}`, { headers })).status;
        if (found !== 404 && found !== 200) throw new Error(`GitHub answered ${found} for the organization`);
        if (found === 200) kept = `The address ${address} is kept for the organization ${address} on GitHub. Coconuts does not see ${user.login} in it. If you are a member, an owner of it may have to approve Coconuts first.`;
      }
      if (!homes.length) throw new Denied(organization ? `${user.login} is not a member of ${organization} on GitHub.`
        : `${user.login} is in no organization on GitHub that Coconuts can see. An owner of the organization may have to approve Coconuts first.`);
      return { identity: 'github:' + user.id, name: short(user.name, user.login), homes, kept };
    },
  };
};

// What Google says of the person, checked. The token came from Google over TLS, in answer to our secret, so its
// signature is not checked again (OpenID Connect Core, 3.1.3.7).
export function googleMember(claims: Record<string, unknown>, client_id: string, domain: string | undefined, now = Date.now(), address?: string): Person {
  const { iss, aud, exp, sub, email, email_verified, hd, name } = claims;
  if ((iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') || aud !== client_id || typeof exp !== 'number' || exp * 1000 <= now
    || typeof sub !== 'string' || !/^\d{1,255}$/.test(sub)) throw new Error('Google named no account');
  const who = typeof email === 'string' ? email : 'This account';
  if (typeof hd !== 'string' || !/^[a-z0-9.-]{1,80}$/.test(hd)) throw new Denied(`${who} is not an account of a Google Workspace.`);
  if ((domain && hd !== domain) || email_verified !== true || typeof email !== 'string' || !email.toLowerCase().endsWith('@' + hd))
    throw new Denied(`${who} is not an account of ${domain ?? hd}.`);
  // A Workspace takes only the address with the name of its domain, so it takes the name of nobody else.
  const own = hd.split('.')[0];
  const kept = address && address !== own ? `With Google, the address of ${hd} is ${own}. Sign in there, or take ${address} with GitHub.` : undefined;
  return { identity: 'google:' + sub, name: short(name, email.split('@')[0]), homes: [{ key: 'google:' + hd, name: hd }], kept };
}

const google = ({ client_id, domain }: Google): Provider => ({
  authorize: (state, redirect_uri) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id, redirect_uri, response_type: 'code', scope: 'openid email profile', state, hd: domain ?? '*', prompt: 'select_account' }),
  async who(code, redirect_uri, client_secret, address) {
    const { id_token } = await answer(await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
      body: new URLSearchParams({ code, client_id, client_secret, redirect_uri, grant_type: 'authorization_code' }) }));
    const part = typeof id_token === 'string' ? fromBase64Url(id_token.split('.')[1] ?? '') : null;
    if (!part) throw new Error('Google gave no token');
    return googleMember(JSON.parse(text(part)), client_id, domain, Date.now(), address);
  },
});

export const providers = (): Record<string, Provider | undefined> =>
  ({ github: SIGNIN?.github && github(SIGNIN.github), google: SIGNIN?.google && google(SIGNIN.google) });

const escaped = (value: string) => value.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

const sheet = (body: string, status: number, headers: Record<string, string>) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Coconuts</title>
<body style="font: 17px/1.5 system-ui, sans-serif; max-width: 26em; margin: 20vh auto; padding: 0 24px; color-scheme: light dark">
${body}<p><a href="/">Back to Coconuts</a></p>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    ...headers } });

// What a person reads when the sign-in ends without a company.
export const page = (line: string, status: number, headers: Record<string, string> = {}) => sheet(`<p role="alert">${escaped(line)}</p>`, status, headers);

// A person of more than one organization says which company to open. Each address works for this browser, for ten minutes.
export const choice = (homes: Home[], address: (index: number) => string, title = 'Which company?') => sheet(
  `<h1 style="font-size: 25px; letter-spacing: -0.5px">${escaped(title)}</h1><ul style="list-style: none; padding: 0">${homes.map((home, index) =>
    `<li style="margin: 10px 0"><a style="display: block; padding: 13px 16px; border-radius: 16px; border: 1px solid; text-decoration: none; color: inherit; font-weight: 600" href="${escaped(address(index))}">${escaped(home.name)}</a></li>`).join('')}</ul>`,
  200, {});

// The end of a sign-in that the phone app began: the link opens the app and pairs it, once.
export const opened = (link: string, headers: Record<string, string>) => /^coconut:\/\/pair\/[a-z2-7]+$/.test(link) ? sheet(
  `<meta http-equiv="refresh" content="0;url=${link}"><h1 style="font-size: 25px; letter-spacing: -0.5px">You are signed in</h1>
<p><a style="display: block; padding: 13px 16px; border-radius: 16px; border: 1px solid; text-decoration: none; color: inherit; font-weight: 600; text-align: center" href="${link}">Open Coconuts</a></p>`,
  200, headers) : page('The sign-in did not finish. Start again.', 502, headers);
