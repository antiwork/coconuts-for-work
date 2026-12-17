import assert from 'node:assert/strict';
import test from 'node:test';
import { noPause } from '../lib/crypto';
import { openNotification } from '../lib/push-envelope';
import { navigateOf, registerPush, relayRoute, sessionOf, type PushConfig, type RelayDeps } from '../lib/push';

// A sealed notification made by the Mac's own sealer (scripts/push-encrypt.swift with scripts/push-envelope.swift,
// content from push_relay.notification_content), to the X25519 key 1..32, with a sender key made for this test only.
const secret = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64');
const kept = JSON.stringify({ deviceId: 'android', privateKey: b64(secret), publicKey: 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=',
  sender: 'BANNsuL6kctJdInWDjDTQi6Tv4yor0JfZPqPWVB3KUA=', keyId: 'routing' });
const envelope = { keyId: 'aaa8fff703b50b2297f4f6e13508f72420d96fd01ebb84cb074449caaef64041',
  ciphertext: 'fpuVtOeFF4L2SMOFtLdEGrz42cUT+6EDjNk5SCkAJVFIU4vPxBZPbu4+U3smc/X6ryFTK8gTqL7jvd2TH+cY++RzT46ZzkvweRHhoi9IXIafNw1Gc7p+4BQwYjBgEeu0enD+aIJZw/trnAOBqW3RdFm/yE3H4oVuXA+2qVEZrTq3Jl0SGuJnC9IfYoE1dMsWLbfAl6dl8+sX9N9QVBZzvHYiB7dOOpNGBCi6+JrVLO3CN6HuF05gXO/2zmziXFfNmkRhGeN3uyRPzA==',
  expires: 4102444800, encapsulatedKey: 'iq/GaAnZAE1iFs87mHZUp1CO2Z8dlmpGltxF7lb+wTg=', id: '5b0e7c1a-3f2d-4c8e-9a61-2d7f0b4e8c13', version: 1 };
const data = (e: object = envelope): string => JSON.stringify({ coconut_encrypted: JSON.stringify(e) });
const now = Date.UTC(2026, 11, 16);

test('an Android data message from the Mac opens with the phone key and names its session', async () => {
  const alert = await openNotification(data(), kept, 'android', now, noPause);
  assert.deepEqual(alert, { title: 'Gus', body: 'Cash is up 4% — see the board', tag: envelope.id,
    navigate: '/chat/dm-t-s1-sh2-9?from=push&device=android' });
  assert.ok(alert && typeof alert === 'object');
  assert.equal(sessionOf(alert.navigate), 'ask:9');
});

test('a widget push from the paired Mac opens only as a refresh on this device', async () => {
  const pair = JSON.stringify({ ...JSON.parse(kept), sender: 'GBFtlDgI301ni+OsiLN4QWQsfdSx2J6rUQWGRIbnw3E=' });
  const message = data({ version: 1, id: '96af15af-39c3-4d25-9d10-2de2eab8f196', expires: 4102444800, keyId: envelope.keyId,
    encapsulatedKey: '9Exaz5RrCbHWJ5WP+VbK3ZCiwxqRihLZHE0RC0D6+ik=',
    ciphertext: 'auKGG7cAXVhQwAjFGGiNTCdlzXeuNY2FNiZPVCKu6YcTWQ55sSCK1gUOqjgfI5DOY51j6vloQC0FzZrcQFSMxP+gDRN72AgnZLIZ9BfnaUYNaZ0ifqc=' });
  assert.equal(await openNotification(message, pair, 'android', now, noPause), 'widgets');
  assert.equal(await openNotification(message, pair, 'android', envelope.expires * 1000, noPause), null);
  assert.equal(await openNotification(message, pair, 'other', now, noPause), null);
  assert.equal(await openNotification(message, kept, 'android', now, noPause), null);
});

test('a data message shows nothing when it is changed, expired, or for another pairing', async () => {
  const flipped = Buffer.from(envelope.ciphertext, 'base64');
  flipped[0] ^= 1;
  assert.equal(await openNotification(data({ ...envelope, ciphertext: b64(flipped) }), kept, 'android', now, noPause), null);
  assert.equal(await openNotification(data(), kept, 'android', envelope.expires * 1000, noPause), null);
  assert.equal(await openNotification(data(), kept, 'iphone', now, noPause), null);
  assert.equal(await openNotification(data(), JSON.stringify({ ...JSON.parse(kept), sender: 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=' }), 'android', now, noPause), null);
  assert.equal(await openNotification('{"coconut_encrypted":"x"}', kept, 'android', now, noPause), null);
});

test('a tap opens its session, including an older notification', () => {
  assert.equal(sessionOf('/session/ask%3A9?from=push'), 'ask:9');
  assert.equal(sessionOf('/chat/dm-t-s1-sh2-9?from=push'), 'ask:9');
  assert.equal(sessionOf('/chat/dm-t-s1-sh2?from=push'), null);
  assert.equal(sessionOf('/issue/7?from=push'), null);
  assert.equal(sessionOf('/session/%E0%A4%A?from=push'), null);
  assert.equal(sessionOf(7), null);
  const navigate = '/chat/dm-t-s1-sh2-9?from=push&device=iphone';
  assert.equal(navigateOf({ content: { data: { navigate } }, trigger: null }), navigate);
  assert.equal(navigateOf({ content: { data: null }, trigger: { type: 'push', payload: { aps: {}, navigate } } }), navigate);
  assert.equal(navigateOf({ content: { data: null }, trigger: { type: 'date', payload: { navigate } } }), undefined);
});

const RELAY = 'https://relay.test';
const config: PushConfig = { configured: true, relay_url: RELAY, sender_public_key: 'c2VuZGVy', fcm: true };
const hex = (c: string): string => c.repeat(64);
// A relay that remembers keys: a challenge says whether the key registered, a register gives a route.
const relayOf = () => {
  const calls: { path: string; body: Record<string, string> }[] = [];
  const known = new Set<string>();
  let store: string | null = null;
  const proofs: { clientData: string; account: string; android?: unknown }[] = [];
  const deps: RelayDeps = {
    relay: RELAY,
    appId: 'com.acme.coconuts.exact',
    fetch: async (url, init) => {
      const path = url.slice(RELAY.length);
      const body = init.body ? JSON.parse(init.body) : {};
      calls.push({ path, body });
      const value = path === '/v1/challenge' ? { challenge: 'ch', registered: known.has(body.key_id), project_number: '123' }
        : path === '/v1/register' ? (known.add(body.key_id), { route_id: hex('a'), send_token: hex('b'), manage_token: hex('c') }) : {};
      return { ok: true, status: 200, json: async () => value };
    },
    attest: async (options) => {
      proofs.push(options);
      if (options.android) return { format: 'play-integrity', token: 'integrity' };
      return known.has(options.account) ? { format: 'apple-appattest-assertion', token: 'as-_' } : { format: 'apple-appattest', token: 'at-_', keyId: 'k' };
    },
    resetAttestation: async () => undefined,
    get: () => store,
    set: (value) => { store = value; },
    keys: async () => ({ privateKey: new Uint8Array(32).fill(1), publicKey: new Uint8Array(32).fill(2) }),
    random: (n) => new Uint8Array(n).fill(3),
  };
  return { deps, calls, proofs, stored: () => JSON.parse(store ?? 'null') };
};

test('Android: the relay route is proven with Play Integrity over the exact payload, and kept for the extension', async () => {
  const { deps, calls, proofs, stored } = relayOf();
  const route = await relayRoute(deps, 'android', 'F'.repeat(40), 'fcm', config, now);
  assert.deepEqual(route, { route_id: hex('a'), send_token: hex('b'), public_key: b64(new Uint8Array(32).fill(2)) });
  assert.deepEqual(calls.map((c) => c.path), ['/v1/challenge', '/v1/register']);
  assert.equal(calls[0].body.environment, 'fcm');
  const payload = Buffer.from(calls[1].body.payload, 'base64').toString();
  assert.equal(proofs[0].clientData, payload);
  assert.deepEqual(proofs[0].android, { cloudProjectNumber: '123', request: 'standard' });
  assert.deepEqual(Object.keys(JSON.parse(payload)), ['app_id', 'challenge', 'device_id', 'encryption_key', 'environment', 'token']);
  assert.equal(calls[1].body.integrity_token, 'integrity');
  assert.equal(stored().deviceId, 'android');
  assert.equal(stored().sender, 'c2VuZGVy');
  // The same registration again uses the kept route and asks the relay nothing.
  await relayRoute(deps, 'android', 'F'.repeat(40), 'fcm', config, now + 1000);
  assert.equal(calls.length, 2);
});

test('iPhone: App Attest attests the first time, then asserts; tokens go as standard base64', async () => {
  const { deps, calls } = relayOf();
  await relayRoute(deps, 'iphone', 'AB'.repeat(32), 'production', config, now);
  assert.equal(calls[1].body.attestation, 'at+/');
  assert.equal(calls[1].body.attest_key_id, 'k');
  assert.equal(JSON.parse(Buffer.from(calls[1].body.payload, 'base64').toString()).token, 'ab'.repeat(32));
  await relayRoute(deps, 'iphone', 'CD'.repeat(32), 'production', config, now);
  assert.equal(calls[3].body.assertion, 'as+/');
  await assert.rejects(relayRoute(deps, 'iphone', 'CD'.repeat(32), 'production', { ...config, relay_url: 'https://other.test' }, now), /another relay/);
});

test('the Mac gets the token, the environment and the route', async () => {
  const writes: unknown[] = [];
  const write = async (method: string, path: string, body: unknown) => { writes.push([method, path, body]); return { registered: true, configured: true }; };
  const route = { route_id: hex('a'), send_token: hex('b'), public_key: 'pk' };
  await registerPush(write, { android: { token: 'F'.repeat(40), appId: 'x' } }, config, 'fcm', route, true);
  assert.deepEqual(writes[0], ['PUT', '/v1/device/push', { token: 'F'.repeat(40), environment: 'fcm', enabled: true, relay: route, widgets: true }]);
  await assert.rejects(registerPush(write, { android: { token: 'F'.repeat(40), appId: 'x' } }, config, 'fcm'), /no notification route/);
});
