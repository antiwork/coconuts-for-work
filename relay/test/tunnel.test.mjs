import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleRendezvous, Rendezvous } from '../src/rendezvous.js';
import { handleTunnel, Tunnel } from '../src/tunnel.js';

test('the widget channel stays private and an offline Mac spends no pairing ticket', async () => {
  const route = 'a'.repeat(64);
  const request = (path) => new Request('https://relay/' + path, { headers: { Upgrade: 'websocket' } });
  assert.equal(await handleTunnel(request('v1/tunnels/' + route + '/webhook'), {}), null);
  assert.equal(await handleTunnel(request(route), {}), null);
  const tunnel = Object.create(Tunnel.prototype);
  tunnel.meta = () => 'registered';
  tunnel.host = () => null;
  assert.equal((await tunnel.fetch(request('webhook'))).status, 503);
  for (const path of ['client-ticket', 'client']) {
    const attempt = new Request('https://relay/' + path, { headers: { Authorization: 'Ticket ' + route } });
    assert.equal((await tunnel.fetch(attempt)).status, 503);
  }
});

test('a phone can collect one answer hours later without renewing or reopening the box', async t => {
  let now = 0, box, alarm;
  t.mock.method(Date, 'now', () => now);
  const relay = new Rendezvous({ storage: {
    get: () => box, put: (_, value) => { box = value; }, deleteAll: () => { box = undefined; },
    setAlarm: at => { alarm = at; }, deleteAlarm: () => { alarm = null; },
  } }, {});
  const call = (method, phone = 'a') => relay.fetch(new Request('https://relay/' + (['POST', 'HEAD'].includes(method) ? 'message' : 'box'),
    { method, headers: { 'x-phone': phone }, body: method === 'POST' ? 'sealed' : undefined }));
  assert.equal((await call('PUT')).status, 201);
  assert.equal(alarm, 86400000);
  now += 20 * 60 * 1000;
  for (const method of ['PUT', 'HEAD', 'POST']) assert.equal((await call(method)).headers.get('X-Coconuts-Expires'), '86400');
  now += 8 * 3600000;
  assert.equal((await call('POST')).status, 409);
  assert.equal((await call('GET', 'b')).status, 401);
  assert.equal(await (await call('GET')).text(), 'sealed');
  assert.equal((await call('DELETE')).status, 204);
  assert.equal((await call('PUT')).status, 409);
  assert.equal((await call('GET')).status, 404);
  now = 86400000;
  assert.equal((await call('POST')).status, 404);
  assert.equal(alarm, null);
});

test('box and ticket guesses share the relay limit, even before the tunnel opens', async () => {
  const env = { PAIRING_ATTEMPTS: { limit: () => ({ success: false }) } };
  const id = 'f'.repeat(64);
  const check = new Request('https://relay/v1/rendezvous/' + id + '/message', { method: 'HEAD' });
  assert.equal((await handleRendezvous(check, env)).status, 429);
  const ticket = new Request('https://relay/v1/tunnels/' + id + '/client-ticket', { method: 'POST', headers: { Authorization: 'Ticket ' + id } });
  assert.equal((await handleTunnel(ticket, env)).status, 429);
  const read = new Request('https://relay/v1/rendezvous/' + id, { headers: { Authorization: 'Bearer ' + id } });
  env.RENDEZVOUS_LIMIT = { limit: () => ({ success: true }) };
  for (const [status, known, expected] of [[401, false, 429], [404, false, 429], [404, true, 404], [204, true, 204]]) {
    const headers = known ? { 'X-Coconuts-Expires': '86400' } : {};
    env.RENDEZVOUS = { idFromName: name => name, get: () => ({ fetch: () => new Response(null, { status, headers }) }) };
    assert.equal((await handleRendezvous(read, env)).status, expected);
  }
});
