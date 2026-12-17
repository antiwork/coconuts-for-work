import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleTunnel, Tunnel } from '../src/tunnel.js';

test('the encrypted widget channel has no public tunnel route and never waits for a host', async () => {
  const route = 'a'.repeat(64);
  const request = (path) => new Request('https://relay/' + path, { headers: { Upgrade: 'websocket' } });
  assert.equal(await handleTunnel(request('v1/tunnels/' + route + '/webhook'), {}), null);
  assert.equal(await handleTunnel(request(route), {}), null);
  const tunnel = Object.create(Tunnel.prototype);
  tunnel.meta = () => 'registered';
  tunnel.host = () => null;
  assert.equal((await tunnel.fetch(request('webhook'))).status, 503);
});
