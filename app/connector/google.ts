// The Google client of this server for sources (`app_updates.connector.google_app`, docs/company.md). One client serves every
// company. A person allows one service on a page of Google. The server keeps only the refresh token, as it keeps a token that a
// person gives, and asks for a key at each read. A key ends after an hour and is kept nowhere.
import { Refused } from './access';
import { AUTHORIZE, Denied, googleMember, token as said, TOKEN } from './signin';
import { Busy, limited } from './sources';

declare const GOOGLE_APP: { client_id: string; server?: string } | null;
export interface Keys { GOOGLE_APP_CLIENT_SECRET?: string }

// The MCP servers of Google that a person connects with no token. Each has one tool and the smallest scope for it, so that a
// widget gets only what `reads` says to the person. `missing`: arguments for
// the first try of a tool that needs some. They name nothing real, so Google then says that it found nothing.
export const SERVICES: Record<string, { name: string; tool: string; missing?: Record<string, string>; scope: string; reads: string }> = {
  'https://gmailmcp.googleapis.com/mcp/v1': { name: 'Gmail', tool: 'list_labels', scope: 'https://www.googleapis.com/auth/gmail.labels.readonly', reads: 'the names and counts of your Gmail labels, not your mail' },
  'https://sheetsmcp.googleapis.com/mcp/v1': { name: 'Google Sheets', tool: 'get_values', missing: { spreadsheetId: 'none', range: 'A1' }, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', reads: 'the cells of your spreadsheets' },
};
// What Google said to one try: a token to keep, or why the company takes none.
export type Given = { token: string } | { wrong: string };

const post = (url: string, fields: Record<string, string>, signal: AbortSignal) => fetch(url, { method: 'POST', redirect: 'manual', signal, body: new URLSearchParams(fields) });
const ended = async (reply: Response) => reply.status === 400 && ['invalid_grant', 'admin_policy_enforced'].includes((await reply.clone().json().catch(() => null) as { error?: string } | null)?.error!);

export function googleApp({ GOOGLE_APP_CLIENT_SECRET: client_secret }: Keys) {
  if (!GOOGLE_APP || !client_secret) return undefined;
  const { client_id, server } = GOOGLE_APP, tokens = server ? server + '/token' : TOKEN;
  return {
    // Only the test server changes the address.
    url: (url: string) => server ? server + new URL(url).pathname : url,
    // Google gives a token for later only with the consent. `domain`: the only one whose accounts can come back.
    authorize: (url: string, redirect_uri: string, state: string, nonce: string, domain?: string) => (server ? server + '/o/oauth2/v2/auth' : AUTHORIZE) + '?' + new URLSearchParams({
      client_id, redirect_uri, response_type: 'code', scope: 'openid email ' + SERVICES[url].scope, state, nonce, hd: domain ?? '*', access_type: 'offline', prompt: 'select_account consent' }),
    // What the person allowed. `nonce` shows that this answer is for this try. Null: the code is not good any more.
    async given(url: string, code: string, redirect_uri: string, nonce: string, domain: string | undefined, signal: AbortSignal): Promise<Given | null> {
      const reply = await post(tokens, { code, client_id, client_secret, redirect_uri, grant_type: 'authorization_code' }, signal);
      if (await ended(reply)) return null;
      const { claims, refresh_token: token, scope } = await said(reply), { name } = SERVICES[url];
      if (typeof token !== 'string') throw new Error('Google gave no token for later');
      if (claims.nonce !== nonce) return { wrong: 'Google ended this try. Try again.' };
      try { googleMember(claims, client_id, domain); } catch (error) {
        if (error instanceof Denied) return { wrong: `${error.message} Try again with another account.` };
        throw error;
      }
      if (!String(scope).split(' ').includes(SERVICES[url].scope)) return { wrong: `${name} was not allowed. Continue to Google again, and tick the box for ${name}.` };
      return { token };
    },
    // A key for one read.
    async key(url: string, refresh_token: string, signal: AbortSignal) {
      const reply = await post(tokens, { refresh_token, client_id, client_secret, grant_type: 'refresh_token' }, signal);
      if (limited(reply) || reply.status === 429) throw new Busy('Google is busy', reply.headers);
      // The person or their admin took the access back, or the account is gone.
      if (await ended(reply)) throw new Refused(`${SERVICES[url]?.name ?? 'Google'} is not connected any more. Connect it again with connect_source.`, 409);
      const { access_token } = reply.ok ? await reply.json() as { access_token?: unknown } : {};
      if (typeof access_token !== 'string') throw new Error(`Google gave no key (${reply.status})`);
      return access_token;
    },
  };
}
