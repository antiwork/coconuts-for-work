import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { site, startScratch, stopScratch } from './scratch';

// A company on a person's own computer (docs/company.md): its data is in the folder that they name, and nowhere else.
test('a company on this computer keeps its widgets in its folder when the service starts again', { timeout: 600_000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'coconuts-local-'));
  const start = () => startScratch(false, ['--data', data]);
  let service = await start();
  try {
    const send = async (path: string, token?: string, body?: object) => {
      const answer = await fetch(site + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
      assert.equal(answer.status, 200, `${path}: ${await answer.clone().text()}`);
      return answer.json();
    };
    const { token, route } = await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name: 'Computer of Hal' });
    const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
    const { key } = await send(`/company/${route}/v1/sessions/display`, token, { title: 'Open orders', content, data: { open: 37 } });
    assert.equal(readdirSync(join(data, 'relay/v3/do')).filter((name) => name.endsWith('-Company')).length, 1);

    await stopScratch(service);
    await assert.rejects(fetch(site + '/health'));
    service = await start();
    const list = await send(`/company/${route}/v1/bento`, token);
    assert.equal(list.name, 'Globex');
    const widget = list.widgets.find((one: { id: string }) => one.id === key);
    assert.deepEqual([widget.title, widget.display.tiles[0].value], ['Open orders', '37']);
  } finally {
    await stopScratch(service);
    rmSync(data, { recursive: true, force: true });
  }
});
