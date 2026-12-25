import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serve } from '../service/host';

const PORT = 8795;
process.env.EXPO_PUBLIC_COCONUTS_WEB = `http://127.0.0.1:${PORT}`;
process.env.EXPO_PUBLIC_COCONUTS_RELAY = 'https://relay.example.com';
// The build gives the list of the MCP tools (scripts/connect.py). No request of this test reads it.
(globalThis as Record<string, unknown>).MCP = { versions: [], mac: {}, hosted: {} };

// The company service under Node.js alone (docs/company.md): the same routes as the hosted server, with the records
// in one file of the folder.
test('a company under Node.js keeps its widgets in its folder when the service starts again', async () => {
  const data = mkdtempSync(join(tmpdir(), 'coconuts-host-'));
  const start = () => serve({ data, port: PORT });
  let service = await start();
  try {
    const send = async (path: string, token?: string, body?: object, status = 200) => {
      const answer = await fetch(service.address + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      assert.equal(answer.status, status, `${path}: ${await answer.clone().text()}`);
      return answer.json();
    };
    assert.deepEqual(await send('/health'), { ok: true });
    const { token, route } = await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name: 'Computer of Hal' });
    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
    const { key } = await send(`/company/${route}/v1/sessions/display`, token, { title: 'Open orders', content, data: { open: 37 } });
    await send(`/company/${route}/v1/bento`, 'x'.repeat(43), undefined, 401);

    assert.deepEqual(readdirSync(data).filter((name) => !name.includes('sqlite3-')).sort(), ['companies.sqlite3', 'key']);
    for (const name of ['companies.sqlite3', 'key']) assert.equal(statSync(join(data, name)).mode & 0o777, 0o600);
    // The file holds the records locked: neither the name of the company nor the title of a widget is in it.
    const stored = readFileSync(join(data, 'companies.sqlite3')).toString('latin1');
    assert.ok(!stored.includes('Globex') && !stored.includes('Open orders'));

    await service.close();
    await assert.rejects(fetch(service.address + '/health'));
    service = await start();
    const list = await send(`/company/${route}/v1/bento`, token);
    assert.equal(list.name, 'Globex');
    const widget = list.widgets.find((one: { id: string }) => one.id === key);
    assert.deepEqual([widget.title, widget.display.tiles[0].value], ['Open orders', '37']);
  } finally {
    await service.close();
    rmSync(data, { recursive: true, force: true });
  }
});
