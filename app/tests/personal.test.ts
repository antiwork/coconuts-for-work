// The way in with a personal Google account, and the last step of each sign-in on the web, through the real Worker and the
// real companies. Only Google is played here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { Company as CompanyObject } from '../connector/company';
import { parseSetup } from '../lib/tunnel';

const ISSUER = 'https://app.work.test';
process.env.EXPO_PUBLIC_COCONUTS_WEB = ISSUER;
process.env.EXPO_PUBLIC_COCONUTS_RELAY = 'https://relay.example.com';

// The settings of a build (scripts/connect.py). They are read when they are used, so a test can set its own.
const build = globalThis as { SIGNIN?: unknown; PLAN?: unknown; GITHUB_APP?: unknown; SOURCES?: unknown; MCP?: unknown };
const ANYONE = { addresses: 'work.test', google: { client_id: 'client-1' } };
test.beforeEach(() => { Object.assign(build, { SIGNIN: ANYONE, PLAN: null, GITHUB_APP: null, SOURCES: null, MCP: { versions: ['now'], mac: {}, hosted: { tools: [{ name: 'save_widget', description: 'Make a widget.' }] } } }); });

const DISPLAY = { accent: '', tiles: [{ kind: 'hero', label: 'Open', value: '{{open}}' }] };

interface Account { sub: string; email: string; name?: string; hd?: unknown; email_verified?: boolean }
const HAL: Account = { sub: '1001', email: 'hal@mail.test', name: 'Hal Jordan' };
const SAM: Account = { sub: '1002', email: 'sam@mail.test', name: 'Sam Lee' };
const JUNO: Account = { sub: '2001', email: 'juno@acme.test', name: 'Juno', hd: 'acme.test' }; // Of the Workspace acme.test.

const hashed = (value: string) => createHash('sha256').update(value).digest('base64url');

const START = 'Start a Separate Company', OPEN = 'Open Your Separate Company', OTHER = 'Choose Another Account', GITHUB = 'Continue with GitHub';
const plain = (html: string) => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));
const buttons = (html: string): Record<string, string> => Object.fromEntries([...html.matchAll(/<a class="b[^>]*href="([^"]+)"[^>]*>([^<]+)/g)].map(([, href, text]) => [text, plain(href)]));

// `says`: what Google answers at another address than the one of its tokens.
async function server(t: test.TestContext, says: Record<string, object> = {}) {
  const { connector } = await import('../connector/worker'), { Company } = await import('../connector/company'), { hostedPairing, Mac, signedPairing } = await import('../lib/mac');
  const google = new Map<string, Account>(), objects = new Map<string, { object: CompanyObject; stored: Map<string, string> }>();
  let down = false, slow = false;
  const env = { MCP_KEY: 'ab'.repeat(32), GOOGLE_CLIENT_SECRET: 'secret', GITHUB_CLIENT_SECRET: 'secret', CHECKOUT_TOKEN: 'secret', DEMO_PASSWORD_HASH: createHash('sha256').update('sample data').digest('hex'), MCP_LIMIT: { limit: async () => ({ success: !slow }) },
    COMPANIES: { idFromName: (name: string) => name, get: (name: string) => ({ fetch: async (request: Request) => down ? Response.json({}, { status: 500 }) : made(name).object.fetch(request) }) } };
  const made = (name: string) => {
    const known = objects.get(name);
    if (known) return known;
    const stored = new Map<string, string>(), ctx = { id: { toString: () => name }, storage: {
      list: async ({ end }: { end: string }) => new Map([...stored].filter(([one]) => one < end)),
      get: async (names: string[]) => new Map(names.flatMap((one) => stored.has(one) ? [[one, stored.get(one)!] as const] : [])),
      put: async (values: Record<string, string>) => { for (const [one, value] of Object.entries(values)) stored.set(one, value); },
      delete: async (names: string[]) => { for (const one of names) stored.delete(one); },
      deleteAll: async () => stored.clear(),
      setAlarm: async () => undefined,
    } };
    const one = { object: new Company(ctx, env as never), stored };
    objects.set(name, one);
    return one;
  };
  // A code and a token for later name their account. Google knows neither when the account took the access back.
  let asked = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, { body }: RequestInit) => {
    if (Object.hasOwn(says, url)) return Response.json(says[url]);
    asked++;
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    const { client_id, client_secret, code, refresh_token } = Object.fromEntries(body as URLSearchParams), account = google.get(code ?? refresh_token);
    assert.deepEqual([client_id, client_secret], ['client-1', 'secret']);
    if (!account) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    const claims = { iss: 'https://accounts.google.com', aud: 'client-1', exp: Date.now() / 1000 + 3600, email_verified: true, ...account };
    return Response.json({ id_token: `a.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.b`, ...(code && { refresh_token: code }) });
  });
  const browser = () => {
    const jar = new Map<string, string>(), cookie = () => [...jar].map((one) => one.join('=')).join('; ');
    const get = async (path: string) => {
      const response = (await connector(new Request(new URL(path, ISSUER), { headers: { cookie: cookie() } }), env as never))!;
      for (const set of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(set)!;
        if (/Max-Age=0\b/.test(set)) jar.delete(name); else jar.set(name, value);
      }
      return response;
    };
    // `path` is the button that the person taps. Google then sends this browser back as `account`.
    const signIn = async (account: Account, path = '/signin/google') => {
      const start = await get(path), code = 'account-' + account.sub;
      assert.equal(start.status, 302);
      const { searchParams } = new URL(start.headers.get('location')!);
      assert.equal(searchParams.get('hd'), (build.SIGNIN as typeof ANYONE & { google: { domain?: string } }).google.domain ?? null); // With none, Google offers each account.
      google.set(code, account);
      return get(`/signin/google/callback?${new URLSearchParams({ state: searchParams.get('state')!, code })}`);
    };
    // The same, and the tap on the page that asks first, where the server shows it.
    const open = async (account: Account, path?: string) => {
      const response = await signIn(account, path), links = buttons(await response.clone().text()), own = links[START] ?? links[OPEN];
      return own ? get(own) : response;
    };
    return { get, signIn, open, cookie };
  };
  const post = async (path: string, body: object, token = '') => (await connector(new Request(ISSUER + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body) }), env as never))!;
  // The last step of a sign-in on the web, as the page of this server asks for it with the cookie of its browser.
  const finish = async (cookie: string, which = 'google', headers: Record<string, string> = { origin: ISSUER }, method = 'POST', at = ISSUER) => (await connector(new Request(`${at}/signin/${which}/pair`, { method,
    headers: { 'Content-Type': 'application/json', cookie, ...headers }, ...(method === 'POST' && { body: '{"device_name":"Coconuts on the web"}' }) }), env as never))!;
  // The device that opens the link of a sign-in, or the browser with its cookie, and what it asks its company later.
  const pair = async (link: string, verifier?: string, status = 200) => {
    const setup = parseSetup(link);
    const response = setup ? await post(`/company/${setup.route}/v1/pair`, { code: setup.code, device_name: 'Device', ...(verifier && { verifier }) }) : await finish(link);
    const { route = setup?.route, token } = await response.json() as { route?: string; token: string };
    assert.equal(response.status, status);
    const call = async (method: string, path: string, body?: object, expected = 200) => {
      const answer = method === 'GET' ? (await connector(new Request(`${ISSUER}/company/${route}${path}`, { headers: { Authorization: 'Bearer ' + token } }), env as never))! : await post(`/company/${route}${path}`, body ?? {}, token);
      assert.equal(answer.status, expected, `${method} ${path}`);
      return answer.json();
    };
    return { route, call, mac: new Mac(hostedPairing(route, 'Work', token), undefined, async (request) => (await connector(request, env as never))!) };
  };
  const linked = (response: Response) => {
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), ISSUER + '/#signed/google');
    return response.headers.get('set-cookie')!.split(';')[0];
  };
  const opened = async (account: Account, path?: string) => pair(linked(await browser().open(account, path)));
  return { browser, connector: (request: Request) => connector(request, env as never) as Promise<Response>, finish, signedPairing, pair, linked, opened, google, asked: () => asked, fail: (now: boolean) => { down = now; }, limit: (now: boolean) => { slow = now; }, enter: (route: string, body: object) => made(route).object.fetch(new Request(ISSUER + '/enter', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ route, ...body }) })),
    companies: () => [...objects].filter(([, { stored }]) => stored.size).map(([name]) => name) };
}

const names = ({ people }: { people: { name: string }[] }) => people.map((one) => one.name);
const made = ({ widgets }: { widgets: { title: string; by?: object }[] }) => widgets.filter((one) => one.by).map((one) => one.title); // Not the starter widgets.

// The page that a person sees in place of a company. `goes`: their sign-in goes on from there, so its cookie stays.
const page = async (response: Response, status: number, goes = false) => {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('location'), null);
  if (goes) assert.equal(response.headers.get('set-cookie'), null);
  else assert.match(response.headers.get('set-cookie') ?? '', /=; .*Max-Age=0/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  assert.doesNotMatch(html, /coconut:\/\/pair|#signed/);
  return { alert: plain(/role="alert">([^<]+)/.exec(html)?.[1] ?? ''), links: buttons(html),
    text: plain(/<main>(.*)<\/main>/s.exec(html)![1].replace(/<\/?b>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() };
};

test('web: a personal Google account opens a company of its own, and the same one from each browser', async (t) => {
  const { browser, pair, linked, companies } = await server(t);
  const first = await pair(linked(await browser().open(HAL)));
  const { people, personal, join, last } = await first.call('GET', '/v1/people');
  assert.deepEqual([names({ people }), personal, join, last], [['Hal Jordan'], true, undefined, true]);
  assert.equal((await first.call('GET', '/v1/state')).name, 'Hal Jordan’s company');
  const second = await pair(linked(await browser().signIn(HAL))); // They have it now, so nothing asks again.
  assert.equal(second.route, first.route);
  assert.deepEqual((await second.call('GET', '/v1/people')).people.map((one: { name: string; devices: number }) => [one.name, one.devices]), [['Hal Jordan', 2]]);
  assert.deepEqual(companies(), [first.route]); // Nothing asked for an address, and no second company started.
});

test('the first sign-in names the account, and no company starts before its person says so', async (t) => {
  const { browser, pair, linked, companies, fail } = await server(t), { Vault } = await import('../connector/access');
  const mine = browser(), { text, links } = await page(await mine.signIn(HAL), 200, true);
  assert.equal(text, 'This is a personal account With hal@mail.test, you can start a separate company, only for you. Start a Separate Company '
    + 'Looking for your team’s widgets? Use your work Google account. Choose Another Account');
  assert.deepEqual([Object.keys(links), links[OTHER]], [[START, OTHER], '/signin/google?']);
  // The email address is on that page and nowhere else: its link does not have it either.
  const ticket = new URL(links[START], ISSUER).searchParams.get('ticket')!, nonce = mine.cookie().split('=')[1].split('.')[0];
  const held = await new Vault('ab'.repeat(32)).unlock<object>(`signin:google:*:${nonce}`, ticket);
  assert.deepEqual(Object.keys(held!).sort(), ['homes', 'identity', 'name', 'token', 'until']);
  // The link is of this browser and this sign-in.
  const other = browser(), between = browser();
  await between.get('/signin/google');
  for (const one of [other, between]) assert.equal((await page(await one.get(links[START]), 400)).alert, 'This sign-in ran out. Start again.');
  // With no answer of the company, the server does not know whether it is there, so it asks nothing and starts nothing.
  fail(true);
  assert.deepEqual(await page(await browser().signIn(HAL), 502), { alert: 'The company did not answer.', links: { 'Try Again': '/signin/google?' }, text: 'The company did not answer. Try Again' });
  fail(false);
  // An email address is text on that page, whatever is in it.
  for (const [path, status] of [['/signin/google', 200], ['/signin/google?company=acme', 403]] as const)
    assert.match((await page(await browser().signIn({ sub: '1005', email: '"<img src=x>"@mail.test' }, path), status, true)).text, /"<img src=x>"@mail\.test/);
  assert.deepEqual(companies(), []);
  const own = await pair(linked(await mine.get(links[START])));
  assert.doesNotMatch(JSON.stringify([await own.call('GET', '/v1/people'), await own.call('GET', '/v1/state'), await own.call('GET', '/v1/bento')]), /@mail\.test/);
  assert.equal((await page(await mine.get(links[START]), 400)).alert, 'This sign-in ran out. Start again.'); // It works once.
  assert.deepEqual(companies(), [own.route]);
});

test('phone app: the link of a personal account pairs only the app that began, in the same company as the browser', async (t) => {
  const { browser, pair, opened, companies } = await server(t), verifier = 'v'.repeat(43), app = hashed(verifier), tab = browser();
  const { links } = await page(await tab.signIn(HAL, `/signin/google?app=${app}`), 200, true);
  assert.equal(links[OTHER], `/signin/google?app=${app}`); // Another account comes back to the app too.
  const response = await tab.get(links[START]), html = await response.text();
  assert.equal(response.status, 200);
  const link = /coconut:\/\/pair\/[a-z2-7]+/.exec(html)![0];
  await pair(link, undefined, 401); // Another app that took the link does not have the secret.
  await pair(link, 'w'.repeat(43), 401);
  const phone = await pair(link, verifier);
  assert.equal((await phone.call('GET', '/v1/people')).personal, true);
  await pair(link, verifier, 401); // It works once.
  assert.equal((await opened(HAL)).route, phone.route);
  assert.deepEqual(companies(), [phone.route]);
});

test('two personal accounts never share a company, whatever else is the same', async (t) => {
  const { opened, enter, companies } = await server(t), hal = await opened(HAL);
  // Another account with the same name and email address: Google can give an address that is free again to a new person.
  const next = await opened({ ...HAL, sub: '1003' }), sam = await opened(SAM);
  assert.equal(new Set([hal.route, next.route, sam.route]).size, 3);
  for (const one of [hal, next, sam]) assert.equal((await one.call('GET', '/v1/people')).people.length, 1);
  // The same account, after its person changed the address and the name.
  const renamed = await opened({ ...HAL, email: 'hal.jordan@mail.test', name: 'H. Jordan' });
  assert.equal(renamed.route, hal.route);
  assert.equal((await renamed.call('GET', '/v1/state')).name, 'H. Jordan’s company');
  assert.deepEqual(names(await hal.call('GET', '/v1/people')), ['H. Jordan']);
  // The company itself refuses everybody else too, with each identity and home that a sign-in could give it.
  const own = { home: 'google:person:1001', name: 'Hal Jordan’s company', member: 'Sam Lee', token: 'later' };
  for (const change of [{ identity: 'google:1002' }, { identity: 'github:1001' }, { identity: '1001' }, { identity: 'google:person:1001' },
    { identity: 'google:1002', home: 'google:person:1002' }, { identity: 'google:1001', home: 'google:acme.test' }])
    assert.equal((await enter(hal.route, { ...own, ...change })).status, 403, JSON.stringify(change));
  assert.equal((await enter('f'.repeat(64), { ...own, identity: 'google:1002' })).status, 403); // Nor does it start with another person.
  assert.equal(companies().length, 3);
  assert.deepEqual(names(await hal.call('GET', '/v1/people')), ['H. Jordan']);
});

test('an email address of a company opens nothing of that company', async (t) => {
  const { browser, opened, companies } = await server(t);
  // The company of a Workspace starts at its address, as before.
  const start = await browser().signIn(JUNO);
  assert.equal(start.status, 200);
  const words = await start.text();
  assert.match(words, /Start your company.*acme\.work\.test/s);
  assert.match(words, /<a href="\/">Back to Coconuts/);
  // Opened from the phone app, the way back is the app, not the web app in the browser.
  assert.match(await (await browser().signIn(JUNO, `/signin/google?app=${'a'.repeat(43)}`)).text(), /<a href="coconut:\/\/">Back to Coconuts/);
  const work = await opened(JUNO, '/signin/google?company=acme'), before = await work.call('GET', '/v1/people');
  assert.deepEqual([before.personal, before.join], [undefined, { url: 'https://acme.work.test', by: 'Google' }]);
  // Google gives no domain for these: a person can keep an account with the address of a company that they left, or never verify it.
  for (const [sub, email_verified] of [['3001', true], ['3002', false]] as const) {
    const left = await opened({ sub, email: 'sam@acme.test', name: 'Sam Lee', email_verified });
    assert.notEqual(left.route, work.route);
    assert.deepEqual(names(await left.call('GET', '/v1/people')), ['Sam Lee']);
  }
  assert.deepEqual(names(await work.call('GET', '/v1/people')), ['Juno']);
  assert.equal(companies().length, 4); // The company, its list of addresses, and one for each of the other two.
});

test('each page of a sign-in that the phone app opened leads back to the app, and no page on the web does', async (t) => {
  // GitHub is played here too: a person of two organizations is asked which company.
  const orgs = ['acme', 'globex'].map((login, id) => ({ state: 'active', organization: { id, login } }));
  const { browser, limit } = await server(t, { 'https://github.com/login/oauth/access_token': { access_token: 'token' },
    'https://api.github.com/user': { id: 7, login: 'hal' }, 'https://api.github.com/user/memberships/orgs?state=active&per_page=100&page=1': orgs });
  build.SIGNIN = { ...ANYONE, github: { client_id: 'client-2' } };
  const back = async (response: Response) => /<a href="([^"]*)">Back to Coconuts<\/a>$/.exec(await response.text())?.[1];
  const github = async (query: string, answer = 'code=1') => {
    const tab = browser(), start = await tab.get(`/signin/github?${query}`), state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    return tab.get(`/signin/github/callback?${answer}&state=${state}`);
  };
  const app = `app=${'a'.repeat(43)}`;
  // A company for each organization, so that a sign-in with no address asks which one.
  for (const { organization } of orgs) await github(`company=${organization.login}`);
  for (const [query, to] of [[app, 'coconut://'], ['', '/']]) {
    // An error at the start, and one after GitHub, where only the cookie says where the person came from.
    assert.equal(await back(await browser().get(`/signin/github?company=-bad-&${query}`)), to);
    const cancelled = await github(query, 'error=access_denied');
    assert.equal(cancelled.status, 400);
    assert.equal(await back(cancelled), to);
    const choice = await github(query);
    assert.match(await choice.clone().text(), /Your companies/);
    assert.equal(await back(choice), to);
  }
  const done = await github(`company=acme&${app}`);
  assert.match(await done.clone().text(), /You are signed in/);
  assert.equal(await back(done), 'coconut://');
  // With an `app` that is not valid, and before the server reads it.
  assert.equal(await back(await browser().get('/signin/github?app=bad')), 'coconut://');
  limit(true);
  assert.equal(await back(await browser().get(`/signin/github?${app}`)), 'coconut://');
  assert.equal(await back(await browser().get('/signin/github')), '/');
});

test('a personal account takes no address: a free one, a taken one, or the name of an organization', async (t) => {
  const { browser, pair, linked, opened, companies } = await server(t), work = await opened(JUNO, '/signin/google?company=acme'), before = companies();
  const lines = new Set<string>();
  // Also not their own name, or the one of their email address. The page does not say whether a company has the address.
  for (const company of ['acme', 'globex', 'sam', 'sam-lee', 'acme-test']) {
    const { text, links } = await page(await browser().signIn({ ...SAM, name: 'acme' }, `/signin/google?company=${company}`), 403, true);
    assert.deepEqual([Object.keys(links), links[OTHER]], [[OTHER, OPEN], `/signin/google?company=${company}`]);
    lines.add(text.replace(SAM.email, '@').replaceAll(company, '…'));
  }
  assert.deepEqual([...lines], ['This account cannot open … @ is a personal Google account. To open …, use your work Google account. Choose Another Account '
    + 'Want to use your personal account? It opens a separate company, only for you. Open Your Separate Company']);
  assert.deepEqual(companies(), before);
  // The phone app: each way on comes back to it, with the hash of its secret. The company opens with one tap, and at no address.
  const verifier = 'v'.repeat(43), app = hashed(verifier), tab = browser();
  build.SIGNIN = { ...ANYONE, github: { client_id: 'client-2' } }; // The team can use GitHub.
  const { text, links } = await page(await tab.signIn(SAM, `/signin/google?company=acme&app=${app}`), 403, true);
  assert.match(text, /To open acme, use your work Google account or GitHub\./);
  assert.deepEqual([links[OTHER], links[GITHUB]], [`/signin/google?company=acme&app=${app}`, `/signin/github?company=acme&app=${app}`]);
  const first = await page(await browser().signIn(SAM, `/signin/google?app=${app}`), 200, true);
  assert.match(first.text, /Looking for your team’s widgets\? Use your work Google account or GitHub\./);
  assert.deepEqual([Object.keys(first.links), first.links[GITHUB]], [[START, OTHER, GITHUB], `/signin/github?app=${app}`]);
  build.SIGNIN = ANYONE;
  const link = /coconut:\/\/pair\/[a-z2-7]+/.exec(await (await tab.get(links[OPEN])).text())![0], own = await pair(link, verifier);
  assert.equal((await own.call('GET', '/v1/people')).personal, true);
  // A name like the address of a company gives neither its address nor its people.
  const alike = await opened({ sub: '1004', email: 'acme@mail.test', name: 'acme.test' });
  assert.equal(companies().length, before.length + 2);
  assert.notEqual(alike.route, work.route);
  // The Workspace has its address, also when a personal account asked for it first.
  assert.equal((await opened({ ...JUNO, sub: '2002', name: 'Lee' })).route, work.route);
  assert.deepEqual(names(await work.call('GET', '/v1/people')), ['Juno', 'Lee']);
  await page(await browser().signIn(SAM, '/signin/google?company=globex'), 403, true);
  const globex = await opened({ sub: '2003', email: 'lee@globex.test', name: 'Lee', hd: 'globex.test' }, '/signin/google?company=globex');
  assert.deepEqual((await globex.call('GET', '/v1/people')).join, { url: 'https://globex.work.test', by: 'Google' });
});

test('chooser: a personal account has one company to open, and no ticket of another sign-in opens it', async (t) => {
  const { browser, linked, pair, companies } = await server(t), { Vault } = await import('../connector/access'), vault = new Vault('ab'.repeat(32));
  const mine = browser(), hal = await pair(linked(await mine.open(HAL)));
  const homes = [{ key: 'google:person:1001', name: 'Hal Jordan’s company' }], person = { identity: 'google:1001', name: 'Hal Jordan', token: 'later', homes, until: Date.now() + 60_000 };
  const other = browser(), start = await other.get('/signin/google'), [nonce] = start.headers.get('set-cookie')!.split('=')[1].split('.');
  const choose = (ticket: string, index = 0, one = other) => one.get(`/signin/google/choose?company=${index}&ticket=${encodeURIComponent(ticket)}`);
  const locked = (key: string, change = {}) => vault.lock(key, { ...person, ...change });
  for (const ticket of ['', 'x', await locked('signin:google:*:' + 'n'.repeat(43)), await locked(`signin:github:*:${nonce}`), await locked(`signin:google:acme:${nonce}`),
    await locked(`signin:google:*:${nonce}`, { until: Date.now() }), await locked(`signin:google:*:${nonce}`, { homes: [] })]) {
    await other.get('/signin/google'); // An answer ends the sign-in of the browser.
    assert.equal((await page(await choose(ticket), 400)).alert, 'This sign-in ran out. Start again.');
  }
  // Even a ticket with two people in it does not pass the company.
  const again = await other.get('/signin/google'), [fresh] = again.headers.get('set-cookie')!.split('=')[1].split('.');
  assert.equal((await page(await choose(await locked(`signin:google:*:${fresh}`, { identity: 'google:1002' })), 403)).alert, 'This company belongs to another person.');
  assert.deepEqual(names(await hal.call('GET', '/v1/people')), ['Hal Jordan']);
  assert.deepEqual(companies(), [hal.route]);
});

test('a server of one domain refuses a personal account on each way in, and so does a domain that is not one', async (t) => {
  const { browser, companies } = await server(t), app = hashed('v'.repeat(43)), refused = 'hal@mail.test is not an account of a Google Workspace.';
  // Google sends `hd` or leaves it out. Anything else is no answer, and it does not make the account a personal one.
  for (const hd of [null, '', 7, 'ACME.test', 'a'.repeat(81), 'person:1001', ['acme.test'], false])
    assert.equal((await page(await browser().signIn({ ...HAL, hd }), 403)).alert, refused, JSON.stringify(hd));
  for (const SIGNIN of [{ ...ANYONE, google: { client_id: 'client-1', domain: 'acme.test' } }, { google: { client_id: 'client-1', domain: 'acme.test' } }]) {
    build.SIGNIN = SIGNIN;
    for (const path of ['/signin/google', `/signin/google?app=${app}`, ...('addresses' in SIGNIN ? ['/signin/google?company=acme'] : [])]) {
      const { alert, links } = await page(await browser().signIn(HAL, path), 403);
      assert.equal(alert, refused);
      assert.deepEqual(Object.keys(links), ['Try Again']);
    }
    // Also with an address of that domain, for which Google gives no domain.
    assert.match((await page(await browser().signIn({ ...HAL, email: 'hal@acme.test' }), 403)).alert!, /is not an account of a Google Workspace/);
  }
  assert.deepEqual(companies(), []);
});

test('a personal account stays in its company while Google knows its sign-in, and comes back to the same widgets', async (t) => {
  const { browser, linked, pair, opened, google, asked } = await server(t), hour = 3600_000;
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-06-01T00:00:00Z') });
  const hal = await opened(HAL), account = 'account-' + HAL.sub, titles = async (one = hal) => made(await one.call('GET', '/v1/bento'));
  await hal.call('POST', '/v1/sessions/display', { title: 'Inbox', content: DISPLAY, data: { open: 3 } });
  assert.equal(asked(), 1); // The sign-in.
  t.mock.timers.tick(hour);
  assert.deepEqual([await titles(), asked()], [['Inbox'], 2]);
  assert.deepEqual([await titles(), asked()], [['Inbox'], 2]); // At most once an hour.
  // A Workspace takes over the account later. The company stays with its person, and a new sign-in opens the one of the Workspace.
  google.set(account, { ...HAL, email: 'hal@globex.test', hd: 'globex.test' });
  t.mock.timers.tick(hour);
  assert.deepEqual([await titles(), asked()], [['Inbox'], 3]);
  // An answer about another account is no answer. It counts as one after a day.
  google.set(account, SAM);
  t.mock.timers.tick(hour);
  assert.deepEqual(await titles(), ['Inbox']);
  google.set(account, HAL);
  t.mock.timers.tick(hour);
  assert.deepEqual(await titles(), ['Inbox']);
  // The person takes the access back at Google: every device goes out within the hour, and the company waits for them.
  const second = await opened(HAL);
  assert.deepEqual(await titles(second), ['Inbox']);
  google.delete(account);
  t.mock.timers.tick(hour);
  await hal.call('GET', '/v1/bento', undefined, 401);
  await second.call('GET', '/v1/bento', undefined, 401);
  assert.notEqual((await opened(SAM)).route, hal.route);
  const back = await pair(linked(await browser().signIn(HAL)));
  assert.equal(back.route, hal.route);
  assert.deepEqual([await titles(back), names(await back.call('GET', '/v1/people'))], [['Inbox'], ['Hal Jordan']]);
  // The operator limits the server to one domain: a personal account that is there already goes out too. Its widgets wait.
  build.SIGNIN = { ...ANYONE, google: { client_id: 'client-1', domain: 'acme.test' } };
  t.mock.timers.tick(hour);
  await back.call('GET', '/v1/bento', undefined, 401);
  assert.equal((await browser().signIn(HAL)).status, 403);
  build.SIGNIN = ANYONE;
  assert.deepEqual(await titles(await opened(HAL)), ['Inbox']);
});

test('Google: the check of a personal account holds the same account and the same company', async (t) => {
  const { providers, personal } = await import('../connector/signin'), google = providers().google!;
  let claims: object | undefined;
  t.mock.method(globalThis, 'fetch', async () => claims ? Response.json({ id_token: `a.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.b` }) : Response.json({ error: 'invalid_grant' }, { status: 400 }));
  const still = (home: string, identity = 'google:1001') => google.still('later', identity, home, 'secret', async () => assert.fail('Google keeps its token.'));
  const given = { iss: 'https://accounts.google.com', aud: 'client-1', sub: '1001' };
  claims = given;
  assert.equal(await still('google:person:1001'), true);
  assert.equal(await still('google:person:1002'), false);
  assert.equal(await still('google:person:'), false);
  await assert.rejects(still('google:acme.test')); // No domain is no answer for the company of a Workspace.
  claims = { ...given, hd: 'acme.test' };
  assert.equal(await still('google:person:1001'), true);
  build.SIGNIN = { google: { client_id: 'client-1', domain: 'acme.test' } };
  const limited = providers().google!;
  for (const [home, stays] of [['google:person:1001', false], ['google:acme.test', true]] as const)
    assert.equal(await limited.still('later', 'google:1001', home, 'secret', async () => undefined), stays, home);
  for (const change of [{ sub: '1002' }, { aud: 'client-2' }, { iss: 'https://accounts.example.com' }]) {
    claims = { ...given, ...change };
    await assert.rejects(still('google:person:1001'), JSON.stringify(change));
  }
  claims = undefined;
  assert.equal(await still('google:person:1001'), null);
  // Only the key of a personal account names a person. A domain, an organization and the demo company do not.
  assert.deepEqual(['google:person:1001', 'google:person', 'google:acme.test', 'google:person.test', 'github:1001', 'demo:company', '', undefined].map(personal),
    ['google:1001', undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
});

test('the company of a personal account sells no seats, because nobody else can come in', async (t) => {
  build.PLAN = { price: '$4', checkout: 'https://shop.example/checkout?product=abc&option=t%3D%3D&recurrence=monthly', free: 14 };
  const { opened, google } = await server(t), hal = await opened(HAL), work = await opened(JUNO, '/signin/google?company=acme');
  assert.equal((await work.call('GET', '/v1/plan')).price, '$4');
  await hal.call('GET', '/v1/plan', undefined, 404);
  await hal.call('POST', '/v1/plan', {}, 404);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 15 * 86400_000 }); // The free days of the others are over.
  assert.equal((await opened(HAL)).route, hal.route);
  assert.deepEqual(Object.keys(await hal.call('GET', '/v1/people')).sort(), ['delete_account', 'last', 'lead', 'people', 'personal']);
  google.delete('account-' + HAL.sub); // Their sign-in ends, and with it every device. They need no seat to come back.
  t.mock.timers.tick(3600_000);
  await hal.call('GET', '/v1/bento', undefined, 401);
  assert.equal((await opened(HAL)).route, hal.route);
});

test('an agent of a personal account makes a widget, and its person sees it on their devices', async (t) => {
  const { opened, pair } = await server(t), hal = await opened(HAL), sam = await opened(SAM);
  const agent = await pair((await hal.call('POST', '/v1/device/invite')).link); // What `/oauth` of the MCP server pairs too.
  // With no client of this server at Google, the agent reads the mail itself.
  assert.match((await agent.call('POST', '/v1/sessions/connect_source', { name: 'gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1' }, 409)).error, /your own access/);
  await agent.call('POST', '/v1/sessions/display', { title: 'Mail', content: DISPLAY, data: { open: 3 } });
  const { phone } = await hal.call('POST', '/v1/device/invite', { phone: true });
  for (const one of [hal, await pair(phone)]) assert.deepEqual(made(await one.call('GET', '/v1/bento')), ['Mail']);
  assert.deepEqual(made(await sam.call('GET', '/v1/bento')), []);
  assert.deepEqual(names(await hal.call('GET', '/v1/people')), ['Hal Jordan']); // Each device is of the same person.
});

test('each tool tells an agent when nobody else can see the company, so it need not ask before it shows their mail', async (t) => {
  const { opened } = await server(t), { respond } = await import('../lib/member');
  const tools = async (account: Account, path?: string) => {
    const { body } = await respond((await opened(account, path)).mac, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    return (body as unknown as { result: { tools: { description: string }[] } }).result.tools.map((one) => one.description);
  };
  assert.deepEqual(await tools(HAL), ['For Hal Jordan, in a company that nobody else can join or see. Make a widget.']);
  assert.deepEqual(await tools(JUNO, '/signin/google?company=acme'), ['For Juno. Make a widget.']);
});

test('to connect their Gmail, a personal account goes to a page of Google that offers each account', async (t) => {
  const gmail = 'https://gmailmcp.googleapis.com/mcp/v1', google = 'https://accounts.google.com', at = `${ISSUER}/connect/source/callback`;
  build.SOURCES = { clients: { [google]: { client_id: 'gmail-1', scopes: { [gmail]: 'gmail.readonly' } } } };
  const { opened } = await server(t, { [gmail]: {}, 'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1': { resource: gmail, authorization_servers: [google] },
    [`${google}/.well-known/oauth-authorization-server`]: { issuer: google, authorization_endpoint: `${google}/o/oauth2/v2/auth`, token_endpoint: 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['S256'] } });
  const page = async (account: Account, path?: string) => {
    const { call } = await opened(account, path), { link } = await call('POST', '/v1/sessions/connect_source', { name: 'gmail', url: gmail });
    const { open } = await call('POST', '/v1/source', { secret: link.split('/').at(-1), go: true }), url = new URL(open);
    return [url.origin, ...['client_id', 'redirect_uri', 'scope', 'hd'].map((name) => url.searchParams.get(name))];
  };
  assert.deepEqual(await page(HAL), [google, 'gmail-1', at, 'gmail.readonly', null]);
  assert.deepEqual(await page(JUNO, '/signin/google?company=acme'), [google, 'gmail-1', at, 'gmail.readonly', 'acme.test']); // Only the accounts of their Workspace.
});

const JAR = '__Host-coconut-signed-', BEGUN = '__Host-coconut-signin-';
const demo = (connector: (request: Request) => Promise<Response>) => connector(new Request(ISSUER + '/signin/demo', { method: 'POST',
  headers: { origin: ISSUER }, body: new URLSearchParams({ login: 'demo', password: 'sample data' }) }));

test('web: a sign-in ends with no code in the address, and only the browser that has its cookie pairs, once', async (t) => {
  const { browser, connector, finish } = await server(t);
  for (const [which, end] of [['google', () => browser().open(HAL)], ['demo', () => demo(connector)]] as const) {
    const answer = await end(), [set, ...rest] = answer.headers.getSetCookie();
    assert.deepEqual(rest, which === 'google' ? [`${BEGUN}google=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`] : []);
    assert.deepEqual([answer.status, answer.headers.get('location')], [302, `${ISSUER}/#signed/${which}`]);
    assert.deepEqual([answer.headers.get('cache-control'), answer.headers.get('referrer-policy')], ['no-store', 'no-referrer']);
    assert.match(set, new RegExp(`^${JAR}${which}=[\\w-]+; HttpOnly; SameSite=Lax; Path=/; Max-Age=300; Secure$`));
    assert.doesNotMatch(set, /[a-z2-7]{60}/); // No link can be read in it.
    // The same address in another browser, which has no cookie.
    const other = await finish('', which);
    assert.deepEqual([other.status, other.headers.get('set-cookie')], [401, null]);
    const cookie = set.split(';')[0], mine = await finish('theme=dark; ' + cookie, which), paired = await mine.json() as { route: string; name: string; token: string };
    assert.equal(mine.status, 200);
    assert.deepEqual([paired.name, mine.headers.get('cache-control')], [which === 'demo' ? 'Demo company' : 'Hal Jordan’s company', 'no-store']);
    const people = await connector(new Request(`${ISSUER}/company/${paired.route}/v1/people`, { headers: { Authorization: 'Bearer ' + paired.token } }));
    assert.deepEqual(names(await people.json()), [which === 'demo' ? 'Sam' : 'Hal Jordan']);
    assert.equal((await finish(cookie, which)).status, 401);
  }
});

test('web: another tab that begins a sign-in leaves the end of this one, and a page that needs no sign-in forgets it', async (t) => {
  const { browser, finish } = await server(t), mine = browser();
  await mine.open(HAL);
  await mine.get('/signin/google');
  await mine.get('/signin/google/callback?error=access_denied');
  const forgotten = await finish(mine.cookie(), 'google', undefined, 'DELETE');
  assert.deepEqual([forgotten.status, forgotten.headers.get('set-cookie')], [204, `${JAR}google=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`]);
  assert.equal((await finish(mine.cookie())).status, 200);
});

test('web: a code from "Add Another Device" ends no sign-in, in the address or in the cookie', async (t) => {
  const { opened, pair, finish } = await server(t), hal = await opened(HAL);
  const { link } = await hal.call('POST', '/v1/device/invite') as { link: string }, code = link.slice('coconut://pair/'.length);
  for (const value of [code, encodeURIComponent(link), Buffer.from(JSON.stringify({ link })).toString('base64url')])
    assert.equal((await finish(`${JAR}google=${value}`)).status, 401);
  assert.equal((await finish('', code)).status, 404);
  await pair(link); // The code itself is good, for the device that its person gives it to.
});

test('web: the last step takes only a page of this server, and only the cookie of the end of that sign-in', async (t) => {
  const { browser, finish, companies } = await server(t), mine = browser();
  await mine.open(HAL);
  const cookie = mine.cookie(), value = cookie.split('=')[1];
  for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'https://acme.work.test' }] as Record<string, string>[])
    assert.equal((await finish(cookie, 'google', headers)).status, 403, headers.origin);
  assert.equal((await finish(cookie, 'google', undefined, 'POST', 'https://other.test')).status, 403);
  assert.equal((await finish(cookie, 'google', undefined, 'GET')).status, 405);
  assert.equal((await finish(cookie, 'google', { origin: 'https://evil.example' }, 'DELETE')).status, 403);
  for (const which of ['github', 'demo']) assert.equal((await finish(`${JAR}${which}=${value}`, which)).status, 401);
  assert.equal((await finish(cookie, 'other')).status, 404);
  assert.equal((await finish(`${JAR}google=${value.slice(0, -2)}AA`)).status, 401);
  // A sign-in that another tab began: it is not the end of one, and it goes on.
  const tab = browser(), start = await tab.get('/signin/google'), begun = await finish(tab.cookie());
  assert.deepEqual([begun.status, begun.headers.get('set-cookie')], [401, null]);
  assert.equal(new URL(start.headers.get('location')!).host, 'accounts.google.com');
  // And the cookie of an end begins nothing.
  assert.equal((await mine.get('/signin/google/callback?state=x&code=y')).status, 400);
  assert.equal(companies().length, 1);
  assert.equal((await finish(cookie)).status, 200);
});

test('web: after a failure in the last step the same browser tries again, and the app says what to do', async (t) => {
  const { browser, finish, signedPairing, fail, limit } = await server(t), mine = browser();
  await mine.open(HAL);
  const step = () => signedPairing('google', 'Coconuts on the web', async (request) => {
    const { pathname } = new URL(request.url);
    assert.deepEqual([pathname, request.method, await request.clone().json()], ['/signin/google/pair', 'POST', { device_name: 'Coconuts on the web' }]);
    const answer = await finish(mine.cookie());
    assert.equal(answer.headers.get('set-cookie'), null); // What another tab has there stays.
    return answer;
  });
  fail(true);
  await assert.rejects(step(), (error: Error) => error.message === 'Coconuts refused (500).');
  fail(false);
  limit(true);
  await assert.rejects(step(), /Too many tries\. Wait a minute\./);
  limit(false);
  // An answer of something else on the way, such as the page of a hotel network, saves no empty sign-in.
  await assert.rejects(signedPairing('google', 'x', async () => new Response('<html>')), /Coconuts refused \(200\)/);
  const { token, macName } = await step();
  assert.deepEqual([macName, token.length], ['Hal Jordan’s company', 43]);
  const { InvalidCode } = await import('../lib/mac');
  await assert.rejects(step(), (error: Error) => error instanceof InvalidCode && error.message === 'Sign in again.');
});

test('web: the code of a sign-in runs out after 5 minutes, whatever the browser keeps', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { browser, finish } = await server(t), mine = browser();
  await mine.open(HAL);
  t.mock.timers.tick(5 * 60_000 + 1);
  const late = await finish(mine.cookie());
  assert.equal(late.status, 401);
});

test('phone app: the end of its sign-in gives the browser no cookie that pairs', async (t) => {
  const { browser, finish, pair } = await server(t), tab = browser(), verifier = 'v'.repeat(43);
  await pair((await browser().open(HAL)).headers.get('set-cookie')!.split(';')[0]);
  const end = await tab.signIn(HAL, `/signin/google?app=${hashed(verifier)}`);
  assert.deepEqual([end.status, end.headers.get('location')], [200, null]);
  assert.equal(end.headers.get('set-cookie'), `${BEGUN}google=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`);
  assert.equal((await finish(tab.cookie())).status, 401);
  await pair(/coconut:\/\/pair\/[a-z2-7]+/.exec(await end.text())![0], verifier);
});
