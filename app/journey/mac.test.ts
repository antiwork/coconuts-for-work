import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { folder, journey, newPage, service, useScratch } from './scratch';

// A Mac of a company with the service from the Expo project (docs/company.md): the companies under Node.js behind the
// tunnel of the Mac, with no Python and no Swift. A browser has only the link, and reaches the Mac through the relay.
process.env.SCRATCH_SERVICE = 'mac';
useScratch({ mac: false });

test('a browser pairs with a company on a Mac through its tunnel, and only its own key uses the token', { timeout: 300_000 }, () => journey('mac', async (page) => {
  const send = async (path: string, token?: string, body?: object, status = 200) => {
    const answer = await fetch(service + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
    assert.equal(answer.status, status, `${path}: ${await answer.clone().text()}`);
    return answer.json();
  };
  // The person at the Mac starts the company there, and asks for a link for a phone.
  const { token, route } = await send('/company', undefined, { name: 'Globex', member: 'Hal', device_name: 'Mac of Globex' });
  const mine = `/company/${route}/v1`;
  const { phone } = await send(mine + '/device/invite', token, { phone: true });
  assert.match(phone, /^coconut:\/\/pair\//);

  const tunnels: string[] = [];
  page.on('websocket', (socket) => tunnels.push(socket.url()));
  await page.getByPlaceholder('Or paste a pairing link').fill(phone);
  await page.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  assert.ok(tunnels.some((url) => /\/v1\/tunnels\/[a-f0-9]{64}\/client\?ticket=/.test(url)), 'The browser reached the Mac through the relay.');
  // The files of the tunnel are those of a Mac today: one phone, and no ticket left of the link.
  const peers = JSON.parse(readFileSync(join(folder, 'mac/tunnel/peers.json'), 'utf8'));
  assert.equal(peers.length, 1);
  assert.ok(existsSync(join(folder, 'mac/company/companies.sqlite3')));

  // A widget that the Mac saves is on the page, and the list of the browser has the people of a company.
  const content = { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] };
  const { key } = await send(mine + '/sessions/display', token, { title: 'Open orders', content, data: { open: 37 } });
  await page.getByTestId(`widget-${key}`).getByText('37', { exact: true }).waitFor({ timeout: 60_000 });
  await page.getByTestId('company-menu').waitFor();

  // The same link pairs nobody else, and the token of the browser is of no use to another computer.
  const second = await newPage();
  try {
    await second.getByPlaceholder('Or paste a pairing link').fill(phone);
    await second.getByText('This code no longer works.', { exact: false }).waitFor({ timeout: 60_000 });
  } finally { await second.context().close(); }
  const stored = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  const taken = /"token\\?":\\?"([\w-]{43})/.exec(stored)?.[1];
  assert.ok(taken, 'The browser keeps its pairing.');
  await send(mine + '/bento', taken, undefined, 401);
}));
