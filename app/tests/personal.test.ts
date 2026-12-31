// The way in with a personal Google account, through the real Worker and the real companies. Only Google is played here.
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
  const { connector } = await import('../connector/worker'), { Company } = await import('../connector/company'), { hostedPairing, Mac } = await import('../lib/mac');
  const google = new Map<string, Account>(), objects = new Map<string, { object: CompanyObject; stored: Map<string, string> }>();
  let down = false;
  const env = { MCP_KEY: 'ab'.repeat(32), GOOGLE_CLIENT_SECRET: 'secret', CHECKOUT_TOKEN: 'secret', MCP_LIMIT: { limit: async () => ({ success: true }) },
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
    let jar = '';
    const get = async (path: string) => {
      const response = (await connector(new Request(new URL(path, ISSUER), { headers: { cookie: jar } }), env as never))!;
      jar = response.headers.get('set-cookie')?.split(';')[0] ?? jar;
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
    return { get, signIn, open, cookie: () => jar };
  };
  const post = async (path: string, body: object, token = '') => (await connector(new Request(ISSUER + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body) }), env as never))!;
  // The device that opens the link of a sign-in, and what it asks its company later.
  const pair = async (link: string, verifier?: string, status = 200) => {
    const { route, secret } = parseSetup(link)!;
    const response = await post(`/company/${route}/v1/pair`, { code: Buffer.from(secret).toString('base64url'), device_name: 'Device', ...(verifier && { verifier }) });
    const { token } = await response.json() as { token: string };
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
    return response.headers.get('location')!.replace(ISSUER + '/#signed/', 'coconut://pair/');
  };
  const opened = async (account: Account, path?: string) => pair(linked(await browser().open(account, path)));
  return { browser, pair, linked, opened, google, asked: () => asked, fail: (now: boolean) => { down = now; }, enter: (route: string, body: object) => made(route).object.fetch(new Request(ISSUER + '/enter', { method: 'POST',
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
  assert.match(await start.text(), /Start your company.*acme\.work\.test/s);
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
