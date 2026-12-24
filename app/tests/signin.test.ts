import assert from 'node:assert/strict';
import test from 'node:test';

// The settings of a build (scripts/connect.py). Read when a provider is asked for, not at import.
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
  assert.throws(() => googleMember({ ...claims, hd: undefined }, 'client-1', undefined, now), /not an account of a Google Workspace/);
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

test('the address of Google carries the domain, and only the accounts of the company file exist', async () => {
  const { providers, page } = await import('../connector/signin');
  const all = providers();
  assert.equal(all.github, undefined);
  const url = new URL(all.google!.authorize('state-1', 'https://app.example.com/signin/google/callback'));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: 'client-1', redirect_uri: 'https://app.example.com/signin/google/callback',
    response_type: 'code', scope: 'openid email profile', state: 'state-1', hd: '*', access_type: 'offline', prompt: 'select_account consent' });
  assert.match(await page('<b>"x"</b> & more', 403).text(), /&#60;b&#62;&#34;x&#34;&#60;\/b&#62; &#38; more/);
});

test('Google: an account belongs while its token gives the same account in the same domain', async (t) => {
  const { providers } = await import('../connector/signin'), google = providers().google!;
  let reply = () => new Response('{}');
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(Object.fromEntries(init.body as URLSearchParams), { refresh_token: 'later-1', client_id: 'client-1', client_secret: 'secret', grant_type: 'refresh_token' });
    return reply();
  });
  const still = () => google.still('later-1', 'google:1234567890', 'google:globex.test', 'secret');
  const says = (change: object) => () => Response.json({ id_token: `a.${Buffer.from(JSON.stringify({ ...claims, ...change })).toString('base64url')}.b` });
  reply = says({});
  assert.equal(await still(), true);
  for (const hd of ['other.test', undefined]) { reply = says({ hd }); assert.equal(await still(), false); }
  reply = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  assert.equal(await still(), false);
  // A fault of the server or of Google is no answer.
  for (const fault of [says({ sub: '7' }), says({ aud: 'client-2' }), () => Response.json({ error: 'invalid_client' }, { status: 401 }), () => new Response('', { status: 503 })]) {
    reply = fault;
    await assert.rejects(still());
  }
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

test('the address of a company names it, and the address of the app or of another zone does not', async () => {
  const { entry, named } = await import('../connector/signin');
  assert.equal(entry('acme.work.test', 'app.work.test'), 'acme');
  assert.equal(entry('app.work.test', 'app.work.test'), undefined);
  assert.equal(entry('acme.other.test', 'app.work.test'), undefined);
  assert.equal(entry('work.test', 'app.work.test'), undefined);
  for (const bad of ['www', 'a.b', '-acme', 'acme-', 'a'.repeat(40)]) assert.equal(entry(bad + '.work.test', 'app.work.test'), null, bad);
  assert.deepEqual(['acme', 'a', 'a-1', 'Acme', 'api', ''].map(named), [true, true, true, false, false, false]);
});
