import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client } from './connector';
import { journey, newPage, site } from './scratch';

// A company from the first tap to an agent, a second person and a webhook. Its browsers open no tunnel to a Mac.
test('start a company, connect Claude, share it and update it by a webhook, with no Mac', { timeout: 300_000 }, () => journey('hosted', async (page) => {
  const tunnels: string[] = [];
  page.on('websocket', (socket) => tunnels.push(socket.url()));
  const start = page.getByRole('button', { name: 'Start', exact: true });
  await page.getByTestId('start-company').fill('Globex');
  await page.getByTestId('start-member').fill('Hal');
  await start.click();
  const finance = page.getByTestId('widget-finance');
  await finance.waitFor({ timeout: 60_000 });
  await page.reload();
  await finance.waitFor({ timeout: 60_000 });

  const { begin, grant, rpc, redirect_uri } = await client(site);
  const approval = await page.context().newPage();
  await begin(approval);
  await approval.getByText('Let Claude make widgets for you in Globex?').waitFor();
  await approval.getByRole('button', { name: 'Allow' }).click();
  await approval.waitForURL(redirect_uri + '?*');
  const { access_token } = await grant(approval.url());
  await approval.close();
  const tool = async (name: string, args = {}) => (await rpc(access_token, 'tools/call', { name, arguments: args })).result;
  const call = async (name: string, args = {}) => {
    const result = await tool(name, args);
    assert.equal(result.isError, false, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const { key } = await call('save_widget', { title: 'Open orders', content: { tiles: [{ kind: 'hero', label: 'Orders', value: '{{open}}' }] }, data: { open: 37 } });
  const widget = page.getByTestId(`widget-${key}`);
  await widget.getByText('37', { exact: true }).waitFor({ timeout: 10_000 });
  await call('save_widget', { key: 'finance', content: { tiles: [{ kind: 'hero', label: 'Revenue', value: '$5' }] } });
  await finance.getByText('$5', { exact: true }).waitFor({ timeout: 10_000 });
  assert.equal((await tool('save_widget', { title: 'Page', content: '<b>1</b>' })).isError, true);

  const { url } = await call('webhook', { key });
  const posted = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ open: 41 }) });
  assert.equal(posted.status, 200);
  await widget.getByText('41', { exact: true }).waitFor({ timeout: 10_000 });

  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-People').click();
  await page.getByTestId('people-name').fill('Ida');
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const invite = await page.getByTestId('people-invite').getByTestId('connect-link').innerText();
  const other = await newPage();
  try {
    await other.goto(invite);
    await other.getByRole('button', { name: 'Pair this browser' }).click();
    await other.getByTestId('connector').getByText(site + '/mcp', { exact: true }).waitFor({ timeout: 60_000 });
    await other.goto(site);
    await other.getByTestId('person-Hal').click();
    await other.getByTestId(`widget-${key}`).getByText('41', { exact: true }).waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Back to people' }).click();
    await page.getByTestId('people-Ida').click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Ida' }).click();
    await page.getByTestId('people-Ida').waitFor({ state: 'detached' });
    await other.reload();
    await other.getByTestId('start-company').waitFor({ timeout: 60_000 });
  } finally { await other.context().close(); }

  await page.reload();
  await page.getByTestId('company-menu').click();
  await page.getByTestId('menu-Remove this device').click();
  await page.getByText(/Globex and all its data are erased/).waitFor();
  await page.getByTestId('menu-Remove this device').click();
  await page.getByTestId('start-company').waitFor();
  const gone = await tool('bento').catch(() => null); // 401: the company and the connector are gone.
  assert.equal(gone, null);
  assert.deepEqual(tunnels, []);
}));
