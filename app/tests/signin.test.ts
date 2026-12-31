import assert from 'node:assert/strict';
import test from 'node:test';

// The settings of a build (scripts/connect.py). Read when a provider is asked for, not at import.
process.env.EXPO_PUBLIC_COCONUTS_WEB = 'https://app.work.test';
(globalThis as { SIGNIN?: unknown }).SIGNIN = { addresses: 'work.test', google: { client_id: 'client-1' } };

const now = Date.parse('2026-06-01T00:00:00Z');
const claims = { iss: 'https://accounts.google.com', aud: 'client-1', exp: now / 1000 + 60, sub: '1234567890', email: 'Hal@globex.test',
  email_verified: true, hd: 'globex.test', name: 'Hal Jordan' };

test('Google: an account of the domain comes in as itself', async () => {
  const { googleMember } = await import('../connector/signin');
  assert.deepEqual(googleMember(claims, 'client-1', 'globex.test', now), { identity: 'google:1234567890', name: 'Hal Jordan', homes: [{ key: 'google:globex.test', name: 'globex.test' }], kept: undefined });
  // A Workspace takes only the address with the name of its domain.
  assert.equal(googleMember(claims, 'client-1', undefined, now, 'globex').kept, undefined);
  assert.match(googleMember(claims, 'client-1', undefined, now, 'acme').kept ?? '', /the address of globex.test is globex/);
  // With no domain in the company file, the company is the Workspace of the account.
  assert.deepEqual(googleMember({ ...claims, hd: 'other.test', email: 'hal@other.test' }, 'client-1', undefined, now).homes, [{ key: 'google:other.test', name: 'other.test' }]);
  // An account of no Workspace is a company of its own, by its ID. Its email address, also one of a domain, gives it nothing.
  const own = { identity: 'google:1234567890', name: 'Hal Jordan', email: 'Hal@globex.test', homes: [{ key: 'google:person:1234567890', name: 'Hal Jordan’s company' }] };
  for (const asked of [undefined, 'globex', 'hal']) assert.deepEqual(googleMember({ ...claims, hd: undefined }, 'client-1', undefined, now, asked), own);
  for (const hd of ['', 'person:1234567890', 'Globex.test', null, 7]) assert.throws(() => googleMember({ ...claims, hd }, 'client-1', undefined, now), /not an account of a Google Workspace/, String(hd));
  const [{ name }] = googleMember({ ...claims, hd: undefined, name: '😀'.repeat(50) }, 'client-1', undefined, now).homes;
  assert.deepEqual([name, name.isWellFormed()], ['😀'.repeat(35) + '’s company', true]);
  assert.equal(googleMember({ ...claims, name: undefined }, 'client-1', 'globex.test', now).name, 'Hal');
  const long = googleMember({ ...claims, name: 'a'.repeat(79) + '😀' }, 'client-1', 'globex.test', now).name;
  assert.deepEqual([long.length, long.isWellFormed()], [79, true]);
});

test('Google: another domain, an address that is not verified, or a private account does not come in', async () => {
  const { googleMember, Denied } = await import('../connector/signin');
  for (const change of [{ hd: 'other.test' }, { hd: undefined }, { email_verified: false }, { email: 'hal@other.test' }, { email: 'hal@evilglobex.test' }])
    assert.throws(() => googleMember({ ...claims, ...change }, 'client-1', 'globex.test', now), Denied, JSON.stringify(change));
});

test('Google: a token for another app, from another issuer, or that ran out is no account', async () => {
  const { googleMember, Denied } = await import('../connector/signin');
  for (const change of [{ aud: 'client-2' }, { iss: 'https://accounts.example.com' }, { exp: now / 1000 }, { sub: '' }, { sub: 7 }])
    assert.throws(() => googleMember({ ...claims, ...change }, 'client-1', 'globex.test', now), (error) => !(error instanceof Denied), JSON.stringify(change));
});

test('the address of Google carries the domain, and only the accounts of the company file exist', async (t) => {
  const { providers, page } = await import('../connector/signin');
  const all = providers();
  assert.equal(all.github, undefined);
  const back = 'https://app.example.com/signin/google/callback', url = new URL(all.google!.authorize('state-1', back));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  // With no domain, Google offers each account, also a personal one.
  const query = { client_id: 'client-1', redirect_uri: back, response_type: 'code', scope: 'openid email profile', state: 'state-1', access_type: 'offline', prompt: 'select_account consent' };
  assert.deepEqual(Object.fromEntries(url.searchParams), query);
  const scope = globalThis as { SIGNIN?: unknown }, before = scope.SIGNIN;
  scope.SIGNIN = { google: { client_id: 'client-1', domain: 'globex.test' } };
  t.after(() => { scope.SIGNIN = before; });
  assert.deepEqual(Object.fromEntries(new URL(providers().google!.authorize('state-1', back)).searchParams), { ...query, hd: 'globex.test' });
  assert.match(await page('<b>"x"</b> & more', 403).text(), /&#60;b&#62;&#34;x&#34;&#60;\/b&#62; &#38; more/);
});

test('Google: an account belongs while its token gives the same account in the same domain', async (t) => {
  const { providers } = await import('../connector/signin'), google = providers().google!;
  let reply = () => new Response('{}');
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(Object.fromEntries(init.body as URLSearchParams), { refresh_token: 'later-1', client_id: 'client-1', client_secret: 'secret', grant_type: 'refresh_token' });
    return reply();
  });
  const still = () => google.still('later-1', 'google:1234567890', 'google:globex.test', 'secret', async () => assert.fail('Google keeps its token.'));
  const says = (change: object) => () => Response.json({ id_token: `a.${Buffer.from(JSON.stringify({ ...claims, ...change })).toString('base64url')}.b` });
  reply = says({});
  assert.equal(await still(), true);
  reply = says({ hd: 'other.test' });
  assert.equal(await still(), false);
  reply = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  assert.equal(await still(), null); // The sign-in ended. The person can still be in the domain.
  // A fault of the server or of Google is no answer.
  for (const fault of [says({ sub: '7' }), says({ hd: undefined }), says({ aud: 'client-2' }), () => Response.json({ error: 'invalid_client' }, { status: 401 }), () => new Response('', { status: 503 })]) {
    reply = fault;
    await assert.rejects(still());
  }
});

test('GitHub: a sign-in outlives its access token of 8 hours, and only a refused refresh token ends it', async (t) => {
  const { providers } = await import('../connector/signin'), scope = globalThis as { SIGNIN?: unknown }, before = scope.SIGNIN;
  scope.SIGNIN = { github: { client_id: 'client-1' } };
  t.after(() => { scope.SIGNIN = before; });
  const github = providers().github!, told = { client_id: 'client-1', client_secret: 'secret' };
  let live = 'access-1', log: unknown[] = [], next: () => Response;
  const pair = (n: number) => () => Response.json({ access_token: 'access-' + n, expires_in: 28800, refresh_token: 'refresh-' + n, refresh_token_expires_in: 15897600 });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://github.com/login/oauth/access_token') { log.push(JSON.parse(init.body as string)); return next(); }
    const token = (init.headers as Record<string, string>).Authorization.replace('Bearer ', '');
    log.push(token);
    if (token !== live) return new Response('{}', { status: 401 });
    return Response.json(url.endsWith('/user') ? { id: 7, login: 'hal' } : [{ state: 'active', organization: { id: 1, login: 'acme' } }]);
  });
  const still = (token: string, home = 'github:1') => {
    log = [];
    return github.still(token, 'github:7', home, 'secret', async (token) => { log.push({ keeps: token }); });
  };

  next = pair(1);
  const { token } = await github.who('code-1', 'https://app.example.com/signin/github/callback', 'secret');
  assert.deepEqual(log[0], { ...told, code: 'code-1', redirect_uri: 'https://app.example.com/signin/github/callback' });
  assert.equal(await still(token), true);
  assert.deepEqual(log, ['access-1']); // Nothing to renew yet.

  // 8 hours later. The old pair stops with the answer, so the new one is kept before it is used.
  live = 'access-2', next = pair(2);
  assert.equal(await still(token), true);
  const renewed = [{ ...told, refresh_token: 'refresh-1', grant_type: 'refresh_token' }, { keeps: 'access-2 refresh-2' }, 'access-2'];
  assert.deepEqual(log, ['access-1', ...renewed]);
  assert.equal(await still(token, 'github:2'), false); // The new token still says who left.
  assert.deepEqual(log, ['access-1', ...renewed]);

  next = () => Response.json({ error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' });
  assert.equal(await still(token), null);
  // A fault of the server or of GitHub is no answer.
  for (const fault of [() => Response.json({ error: 'incorrect_client_credentials' }), () => new Response('', { status: 503 }), pair(3)]) {
    next = fault;
    await assert.rejects(still(token));
  }
  assert.deepEqual(log.slice(-2), [{ keeps: 'access-3 refresh-3' }, 'access-3']); // Kept, though GitHub does not know it yet.

  // An app whose tokens do not end, and an Enterprise Server, give no refresh token.
  live = 'access-1', next = () => Response.json({ access_token: 'access-1' });
  assert.equal((await github.who('code-1', 'https://app.example.com/signin/github/callback', 'secret')).token, 'access-1');
  live = '';
  assert.equal(await still('access-1'), null);
  assert.deepEqual(log, ['access-1']);
});

test('GitHub: a person reads where an owner approves the app, and an Enterprise Server has no such page', async () => {
  const { providers, page } = await import('../connector/signin'), scope = globalThis as { SIGNIN?: unknown }, before = scope.SIGNIN;
  try {
    scope.SIGNIN = { github: { client_id: 'client-1' } };
    const { approval } = providers().github!, text = await page('Not here.', 403, {}, { again: '/signin/github?company=acme&app=x', approval: approval!('acme') }).text();
    assert.match(text, /href="https:\/\/github\.com\/organizations\/acme\/settings\/oauth_application_policy"/);
    assert.match(text, /href="https:\/\/github\.com\/settings\/connections\/applications\/client-1"/);
    assert.match(text, /href="\/signin\/github\?company=acme&#38;app=x"/);
    assert.equal(approval!().owner, 'https://github.com/settings/organizations');
    scope.SIGNIN = { github: { client_id: 'client-1', server: 'https://github.example.com' } };
    assert.equal(providers().github!.approval, undefined);
  } finally { scope.SIGNIN = before; }
});

test('Google: a person whose organization has no company starts it at its one address, or reads why that is not possible', async (t) => {
  const scope = globalThis as { SIGNIN?: unknown }, before = scope.SIGNIN, site = 'https://app.work.test';
  scope.SIGNIN = { addresses: 'work.test', google: { client_id: 'client-1' }, github: { client_id: 'client-2' } };
  t.after(() => { scope.SIGNIN = before; });
  Object.assign(globalThis, { MCP: { versions: [], mac: {}, hosted: {} } }); // The build sets it.
  const { connector } = await import('../connector/worker');
  // One company has the address, or none.
  const land = async (hd: string, home: string | null) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ refresh_token: 'later-1',
      id_token: `a.${Buffer.from(JSON.stringify({ ...claims, exp: Date.now() / 1000 + 60, hd, email: 'hal@' + hd })).toString('base64url')}.b` }));
    const env = { MCP_KEY: 'ab'.repeat(32), GOOGLE_CLIENT_SECRET: 'secret', MCP_LIMIT: { limit: async () => ({ success: true }) }, COMPANIES: {
      idFromName: (name: string) => name, get: () => ({ fetch: async (request: Request) => Response.json(request.url.endsWith('/home') ? { home } : { addresses: [] }) }) } };
    const go = async (path: string, cookie = '') => (await connector(new Request(site + path, { headers: { cookie } }), env as never))!;
    const begun = await go('/signin/google?app=' + 'a'.repeat(43)), state = new URL(begun.headers.get('location')!).searchParams.get('state');
    return (await go(`/signin/google/callback?code=c&state=${state}`, begun.headers.get('set-cookie')!.split(';')[0])).text();
  };
  const free = await land('acme.example', null);
  assert.match(free, /Its address will be <b>acme\.work\.test<\/b>/);
  assert.match(free, /<form action="\/signin\/google"><input type="hidden" name="app" value="a{43}"><input type="hidden" name="company" value="acme">/);
  const taken = await land('acme.example', 'github:7');
  assert.match(taken, /<b>acme<\/b> already has a company that signs in with GitHub/);
  assert.match(taken, /class="b t m" href="\/signin\/github\?company=acme&#38;app=a{43}"/);
  const other = await land('acme.example', 'google:acme.test');
  assert.match(other, /can only be <b>acme<\/b>\. Another company has it/);
  assert.doesNotMatch(other, /acme\.test/); // A person outside that company does not read whose it is.
  const kept = await land('mail.acme.example', null);
  assert.match(kept, /address of mail\.acme\.example can only be <b>mail<\/b>\. Coconuts does not give out that name/);
  for (const text of [taken, other, kept]) assert.doesNotMatch(text, /<form/); // No form that can only be refused.
});

test('the address of a company names it, and the address of the app or of another zone does not', async () => {
  const { entry, named } = await import('../connector/signin');
  assert.equal(entry('acme.work.test', 'app.work.test'), 'acme');
  assert.equal(entry('app.work.test', 'app.work.test'), undefined);
  assert.equal(entry('acme.other.test', 'app.work.test'), undefined);
  assert.equal(entry('work.test', 'app.work.test'), undefined);
  for (const bad of ['www', 'a.b', '-acme', 'acme-', 'a'.repeat(40)]) assert.equal(entry(bad + '.work.test', 'app.work.test'), null, bad);
  assert.deepEqual(['acme', 'a', 'a-1', 'Acme', 'api', ''].map(named), [true, true, true, false, false, false]);
});
