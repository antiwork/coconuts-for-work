// Sign-in at the server with an account of the company: a GitHub organization, a Google Workspace domain, or both.
// The company file names them (`app_updates.connector.sign_in`, docs/company.md). Everyone who signs in is in one company.
import { fromBase64Url, text } from '../lib/tunnel';

interface GitHub { client_id: string; organization: string; server?: string }
interface Google { client_id: string; domain: string }
declare const SIGNIN: { name: string; github?: GitHub; google?: Google } | null;

export interface Provider {
  authorize(state: string, redirect: string): string;
  who(code: string, redirect: string, secret: string): Promise<{ identity: string; name: string }>;
}
// The account is real, and it is not one of the company.
export class Denied extends Error {}

export const company = () => SIGNIN?.name ?? '';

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
    async who(code, redirect_uri, client_secret) {
      const { access_token } = await answer(await fetch(`${web}/login/oauth/access_token`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_id, client_secret, code, redirect_uri }) }));
      if (typeof access_token !== 'string') throw new Error('GitHub gave no token');
      const headers = { Authorization: 'Bearer ' + access_token, Accept: 'application/vnd.github+json', 'User-Agent': 'coconuts' };
      const user = await answer(await fetch(api + '/user', { headers }));
      if (!Number.isSafeInteger(user.id) || typeof user.login !== 'string') throw new Error('GitHub named no account');
      const member = await fetch(`${api}/user/memberships/orgs/${encodeURIComponent(organization)}`, { headers });
      if (member.status !== 200 || (await member.json() as { state?: string }).state !== 'active')
        throw new Denied(`${user.login} is not a member of ${organization} on GitHub.`);
      return { identity: 'github:' + user.id, name: short(user.name, user.login) };
    },
  };
};

// What Google says of the person, checked. The token came from Google over TLS, in answer to our secret, so its
// signature is not checked again (OpenID Connect Core, 3.1.3.7).
export function googleMember(claims: Record<string, unknown>, client_id: string, domain: string, now = Date.now()) {
  const { iss, aud, exp, sub, email, email_verified, hd, name } = claims;
  if ((iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') || aud !== client_id || typeof exp !== 'number' || exp * 1000 <= now
    || typeof sub !== 'string' || !/^\d{1,255}$/.test(sub)) throw new Error('Google named no account');
  if (hd !== domain || email_verified !== true || typeof email !== 'string' || !email.toLowerCase().endsWith('@' + domain))
    throw new Denied(`${typeof email === 'string' ? email : 'This account'} is not an account of ${domain}.`);
  return { identity: 'google:' + sub, name: short(name, email.split('@')[0]) };
}

const google = ({ client_id, domain }: Google): Provider => ({
  authorize: (state, redirect_uri) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id, redirect_uri, response_type: 'code', scope: 'openid email profile', state, hd: domain, prompt: 'select_account' }),
  async who(code, redirect_uri, client_secret) {
    const { id_token } = await answer(await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
      body: new URLSearchParams({ code, client_id, client_secret, redirect_uri, grant_type: 'authorization_code' }) }));
    const part = typeof id_token === 'string' ? fromBase64Url(id_token.split('.')[1] ?? '') : null;
    if (!part) throw new Error('Google gave no token');
    return googleMember(JSON.parse(text(part)), client_id, domain);
  },
});

export const providers = (): Record<string, Provider | undefined> =>
  ({ github: SIGNIN?.github && github(SIGNIN.github), google: SIGNIN?.google && google(SIGNIN.google) });

const escaped = (value: string) => value.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

// What a person reads when the sign-in ends without the company.
export const page = (line: string, status: number, headers: Record<string, string> = {}) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Coconuts</title>
<body style="font: 17px/1.5 system-ui, sans-serif; max-width: 26em; margin: 20vh auto; padding: 0 24px; color-scheme: light dark">
<p role="alert">${escaped(line)}</p><p><a href="/">Back to Coconuts</a></p>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    ...headers } });
