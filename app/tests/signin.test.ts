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
    response_type: 'code', scope: 'openid email profile', state: 'state-1', hd: '*', prompt: 'select_account' });
  assert.match(await page('<b>"x"</b> & more', 403).text(), /&#60;b&#62;&#34;x&#34;&#60;\/b&#62; &#38; more/);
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
