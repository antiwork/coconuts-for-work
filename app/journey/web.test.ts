import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { computer, pairMac } from './computer';
import { browser, control, CONTROL, folder, journey, newPage, site, useScratch } from './scratch';

useScratch({ mac: true });

async function useBento(page: Page, member: string) {
  await page.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  await page.getByText('Make widgets in Claude Code or Codex').waitFor();
  await page.getByRole('button', { name: 'Connect Claude Code or Codex' }).waitFor();
  assert.equal(await page.getByRole('textbox').count(), 0);
  assert.equal(await page.getByRole('combobox').count(), 0);
  const id = await control(`/save?member=${member}&working=true`);
  const widget = page.getByTestId(`widget-${id}`);
  await widget.getByText(/Working…/).waitFor();
  const save = (value: number) => control(`/save?member=${member}&key=${encodeURIComponent(id)}&value=${value}`);
  assert.equal(await save(42), id);
  await widget.getByText('42', { exact: true }).waitFor();
  await widget.click();
  const full = page.getByTestId('full-widget');
  await full.getByText('Across all repositories.').waitFor();
  await full.getByText(/^Asked by \S+$/).waitFor();
  await full.getByText(/^Updated /).waitFor();
  await page.getByTestId('questions').getByText('Count open issues', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox').count(), 0);
  assert.equal(await save(39), id);
  await full.getByText('39', { exact: true }).waitFor();
  assert.equal(await full.getByText(/\$/).count(), 0);
  const home = page.getByRole('button', { name: 'Add to Home Screen', exact: true });
  await home.click();
  await page.getByTestId('home-steps').getByText(/Open issues/).first().waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  const close = page.getByTestId('session-close');
  await close.click();
  await full.waitFor({ state: 'detached' });
  await widget.getByText('39', { exact: true }).waitFor();
  await widget.getByTestId('updated').getByText(/^Updated (just now|\d+[mhd] ago)$/).waitFor();
  assert.equal(await page.getByText(/bento|session/i).count(), 0);
  // Each widget of the list has the main action.
  await page.getByTestId(`home-${id}`).click();
  await page.getByTestId('home-steps').waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  // The focus is back on the button at once. Later it would scroll the list away from its place.
  assert.ok(await page.getByTestId(`home-${id}`).evaluate((node) => node === document.activeElement), 'The focus did not return.');
  // The browser's back returns to the list, and the list is where it was.
  const screen = page.viewportSize()!;
  await page.setViewportSize({ width: screen.width, height: 500 });
  const last = page.getByTestId('widget-marketing');
  await last.evaluate((node) => node.scrollIntoView({ block: 'end' }));
  const place = (await last.boundingBox())!.y;
  assert.ok((await widget.boundingBox())!.y < 0, 'The list did not scroll.');
  await last.click();
  await full.getByText('Marketing', { exact: true }).waitFor();
  await page.goBack();
  await full.waitFor({ state: 'detached' });
  assert.equal((await last.boundingBox())!.y, place);
  await page.setViewportSize(screen);
  await widget.scrollIntoViewIfNeeded();
  await widget.click();
  await full.getByText('39', { exact: true }).waitFor();
  await close.click();
  await full.waitFor({ state: 'detached' });
}

// The place of a widget once the list has stopped moving.
// A widget takes its new size in a short animation. On a busy computer that animation can stand still, so wait for its end.
async function settled(widget: Locator) {
  await widget.evaluate((node) => Promise.allSettled(document.getAnimations()
    .filter((one) => (one.effect as KeyframeEffect).target?.contains(node)).map((one) => one.finished)));
  for (let last = '', box = await widget.boundingBox(); ; last = JSON.stringify(box), box = await widget.boundingBox()) {
    if (JSON.stringify(box) === last) return box!;
    await widget.page().waitForTimeout(250);
  }
}

async function painted(label: string, value: Locator, start: number) {
  const frame = await value.screenshot({ timeout: 5000 });
  const ms = Math.round(performance.now() - start);
  assert.ok(frame.length > 100);
  console.log(`save_widget to ${label} pixels: ${ms} ms`);
  assert.ok(ms < (process.env.CI ? 8000 : 2000), `The ${label} took ${ms} ms to update.`);
}

test('pair by a link during a ticket renewal, watch a widget made in MCP and open it at full size', { timeout: 180_000 }, () => journey('link', async (page) => {
  const gap = page.waitForResponse(r => r.url().endsWith('/client-ticket') && r.status() === 401);
  await page.route('**/client-ticket', route => route.fulfill({ status: 401 }), { times: 1 });
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Ann'));
  await gap;
  await useBento(page, 'Ann');
}));

test('one invite pairs the app and a member MCP server, and another member can see the result', { timeout: 180_000 }, () => journey('invite', async (page) => {
  const invite = await control(`/invite?member=Ivy&web=${encodeURIComponent(site)}`);
  await page.goto(invite + ';exit');
  await page.getByText('This invite is invalid. Ask for a new one.').waitFor();
  assert.equal(await page.getByTestId('connect-command').count(), 0);
  await page.goto(invite);
  await page.getByRole('heading', { name: 'Get the app' }).waitFor();
  await page.getByRole('heading', { name: 'Connect Claude Code or Codex' }).waitFor();
  await page.getByRole('button', { name: 'Pair this browser' }).click();
  await page.getByText('This browser is paired.').waitFor();
  assert.equal(page.url(), site + '/');
  const command = await copyCommand(page, 'sentence');
  assert.ok(!command.includes(invite.split('/').at(-2)!));
  assert.ok(command.endsWith('/setup#connect/' + invite.split('/').pop()));
  await page.getByRole('button', { name: 'Open my widgets' }).click();
  await page.getByTestId('widget-finance').waitFor();
  const other = await newPage();
  try {
    await other.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Jay'));
    await other.getByTestId('widget-finance').waitFor();
    await computer(command, async (call) => {
      let start = performance.now();
      const { key } = await call('save_widget', { title: 'Open issues', question: 'Count open issues', working: true });
      const id = `widget-${key}`;
      const widget = page.getByTestId(id);
      const full = other.getByTestId('full-widget');
      await painted('working', widget.getByText(/Working…/), start);
      await widget.getByTestId('juggle').waitFor();
      assert.equal(await other.getByTestId(id).count(), 0);
      assert.equal(await control('/add?member=Jay&from=Ivy'), key);
      await other.getByTestId(id).click();
      await full.getByText('Working…').waitFor();
      start = performance.now();
      const saved = await call('save_widget', { key, line: 'Across all repositories.',
        content: { tiles: [{ kind: 'hero', label: 'Open', value: '18' }] }, usage: { cost_usd: 0.03 }, refresh_minutes: 30 });
      assert.equal(saved.cost.cost_usd, 0.03);
      assert.match(saved.warning, /coconuts agent on/);
      assert.equal(saved.refresh, 'ai');
      await Promise.all([painted('list', widget.getByText('18', { exact: true }), start),
        painted('full size', full.getByText('18', { exact: true }), start)]);
      await full.getByText(/^Asked by Ivy$/).waitFor();
      assert.equal(await other.getByRole('textbox').count(), 0);
      await other.getByRole('button', { name: 'Add to Home Screen', exact: true }).waitFor();
      await other.getByTestId('session-close').click();
      await full.waitFor({ state: 'detached' });
      await other.getByTestId(id).getByText('18', { exact: true }).waitFor();
      assert.deepEqual(await serviceOrder('Jay'), [key]);
      assert.equal((await call('bento')).me.name, 'Ivy');
      assert.equal((await call('bento', { member: 'Jay' })).member_name, 'Jay');
      await assert.rejects(call('bento', { member: ['Jay'] }));
      const shared = await control('/save?member=Jay&value=7');
      await call('add_widget', { key: shared });
      await call('order', { order: [shared, key] });
      await call('resize_widget', { key: shared, size: 'large' });
      assert.equal((await call('bento')).widgets[0].size, 'large');
      assert.equal((await call('bento', { member: 'Jay' })).widgets[0].size, 'small');
      const added = page.getByTestId(`widget-${shared}`);
      await added.getByText('Across all repositories.').waitFor({ timeout: 2000 });
      await added.scrollIntoViewIfNeeded({ timeout: 2000 });
      // The app has no size control. A size set through MCP decides how much shows, never the width.
      const large = await settled(added);
      assert.equal(large.width, (await page.getByTestId('widget-finance').boundingBox())!.width);
      assert.ok(large.width > 380);
      await added.click({ delay: 750 });
      await page.getByTestId('menu-Move to the top').waitFor();
      assert.equal(await page.locator('[data-testid^="resize-"]').count(), 0);
      await page.getByTestId('menu-close').click();
      await page.getByTestId('menu-close').waitFor({ state: 'hidden' });
      for (const size of ['small', 'medium']) {
        await call('resize_widget', { key: shared, size });
        assert.equal((await call('bento')).widgets[0].size, size);
        await added.getByText('Across all repositories.').waitFor({ state: 'detached', timeout: 2000 });
        const box = await settled(added);
        assert.equal(box.width, large.width);
        assert.ok(box.height < large.height);
      }
      await assert.rejects(call('resize_widget', { key: shared, size: 'small', member: 'Jay' }));
      await assert.rejects(call('resize_widget', { key: shared, size: 'tiny' }));
      assert.deepEqual(await serviceOrder('Ivy'), [shared, key]);
      await assert.rejects(call('save_widget', { key: shared, content: '<p>8</p>' }));
      await assert.rejects(call('remove_widget', { key: [shared] }));
      await call('remove_widget', { key: shared });
      assert.deepEqual(await serviceOrder('Ivy'), [key]);
      await call('save_widget', { key, title: 'Open issues today', line: 'All repositories', refresh_minutes: 0 });
      const updated = (await call('bento')).widgets.find((item: { id: string }) => item.id === key);
      assert.deepEqual([updated.title, updated.line, updated.refresh_minutes, updated.cost.turns], ['Open issues today', 'All repositories', 0, 1]);
      await widget.click();
      const opened = page.getByTestId('full-widget');
      await opened.getByText('All repositories', { exact: true }).waitFor();
      start = performance.now();
      const changed = await call('save_widget', { key, content: { tiles: [{ kind: 'stat', label: 'Open', value: '17' }] },
        usage: { cost_usd: 0.01 } });
      assert.equal(changed.cost.cost_usd, 0.04);
      await Promise.all([painted('open widget', opened.getByText('17', { exact: true }), start),
        painted('shared list', other.getByTestId(id).getByText('17', { exact: true }), start)]);
      assert.ok((await call('spend', { range: 'day' })).total.cost_usd >= 0.04);
      await opened.getByText(/^Asked by Ivy$/).waitFor();
      {
        // A size that the member set stays when the widget becomes a picture; without one, a picture is large.
        const size = async () => (await call('bento')).widgets.find((s: { id: string }) => s.id === key).size;
        await call('resize_widget', { key, size: 'small' });
        assert.equal(await size(), 'small');
        start = performance.now();
        await call('save_widget', { key, content: '<body style="background:#128750;color:white;font:48px system-ui">17 open</body>' });
        const picture = async (label: string, parent: Locator, aspect: number) => {
          const view = parent.getByTestId(`picture-${key}`);
          const { pixel, ratio } = await view.locator('img').evaluate(async (image: HTMLImageElement) => {
            await image.decode();
            const canvas = document.createElement('canvas').getContext('2d')!;
            canvas.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
            return { pixel: [...canvas.getImageData(0, 0, 1, 1).data], ratio: image.naturalWidth / image.naturalHeight };
          }, undefined, { timeout: 30_000 }); // A wait, not a speed limit: a busy runner needs more than 6 s.
          assert.equal(ratio, aspect);
          assert.ok(pixel[0] < 80 && pixel[1] > 100 && pixel[2] < 130 && pixel[3] === 255);
          await painted(label, view, start);
        };
        await Promise.all([picture('HTML open session', opened, 364 / 382), picture('HTML shared list', other.getByTestId(id), 364 / 382)]);
        assert.equal(await size(), 'small');
        assert.equal((await call('bento', { member: 'Jay' })).widgets.find((s: { id: string }) => s.id === key).size, 'large');
        await page.getByTestId('session-close').click();
        await opened.waitFor({ state: 'detached' });
        start = performance.now();
        await picture('HTML own list', widget, 364 / 170);
      }
      await widget.click({ delay: 750 });
      await page.getByTestId('menu-Remove from my bento').click();
      await widget.waitFor({ state: 'hidden' });
      assert.ok(!(await call('bento')).widgets.some((s: { id: string }) => s.id === key));
      await other.getByTestId(id).waitFor();
    });
  } finally {
    await other.context().close();
  }
}));

async function copyCommand(page: Page, what = 'command') {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.bringToFront();
  const copy = page.getByRole('button', { name: 'Copy ' + what });
  await copy.click();
  await copy.waitFor({ state: 'hidden' });
  const command = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(command === await page.getByTestId('connect-' + what).textContent());
  return command;
}

test('a phone shares only the computer step and the invite can be read without scripts', async () => {
  const invite = await control(`/invite?member=Mo&web=${encodeURIComponent(site)}`);
  const plain = await browser!.newPage({ javaScriptEnabled: false });
  const phone = await browser!.newPage({ userAgent: 'iPhone Mobile Safari', viewport: { width: 320, height: 640 } });
  try {
    await plain.goto(invite);
    assert.deepEqual(await plain.locator('h2').allInnerTexts(), ['1. Get the app', '2. Connect Claude Code or Codex']);
    await phone.addInitScript("Object.defineProperty(navigator, 'share', {value: async data => { window.sent = data.text; }})");
    const shared = () => phone.evaluate<string>('window.sent');
    await phone.goto(invite);
    const share = phone.getByRole('button', { name: 'Send to my computer' });
    await share.click();
    const box = (await share.boundingBox())!;
    assert.equal(box.x, 320 - box.x - box.width);
    assert.equal(await phone.getByTestId('connect-command').count(), 0);
    assert.ok(await shared() === `Set up Coconuts for me: ${site}/setup#connect/${invite.split('/').pop()}`);
    await phone.getByText('Pair this browser').click();
    await phone.getByText('Open my widgets').click();
    await phone.getByTestId('space').click({ delay: 850 });
    await phone.getByTestId('menu-Connect Claude Code or Codex').click();
    assert.equal(await copyCommand(phone, 'address'), site + '/mcp');
    await phone.getByRole('button', { name: 'Send to my computer' }).click();
    assert.ok((await shared()).startsWith(`Set up Coconuts for me: ${site}/setup#connect/`));
    assert.ok(!(await shared()).includes(invite.split('/').pop()!));
    assert.equal(await phone.getByTestId('connect-command').count(), 0);
  } finally {
    await phone.close();
    await plain.close();
  }
});

test('a paired browser connects one more device of the same member', { timeout: 180_000 }, () => journey('connect', async (page) => {
  const invite = await control(`/invite?member=Kim&web=${encodeURIComponent(site)}`);
  await page.getByPlaceholder('Or paste a pairing link').fill(invite);
  await page.getByTestId('widget-finance').waitFor();
  await page.getByTestId('space').scrollIntoViewIfNeeded();
  await page.getByTestId('space').click({ delay: 850 });
  await page.getByTestId('menu-Connect Claude Code or Codex').click();
  await page.getByRole('button', { name: 'Show full command' }).click();
  const command = await copyCommand(page);
  assert.equal(await page.getByTestId('connect-address').textContent(), site + '/mcp');
  assert.ok(!command.includes(invite.split('/').pop()!));
  await page.getByRole('button', { name: 'Done' }).click();
  let address = '', old = '', id = '';
  await computer(command, async (call) => {
    assert.equal((await call('bento')).me.name, 'Kim');
    const { key } = await call('save_widget', { title: 'Waiting for review', content: { tiles: [{ label: 'Pull requests', value: '{{open}}' }] }, data: { open: 8 } });
    await page.getByTestId(`widget-${key}`).getByText('8', { exact: true }).waitFor();
    await assert.rejects(call('set_data', { key, data: { closed: 9 } }), /Expected open/);
    assert.equal((await call('set_data', { key, data: { open: 5 } })).cost_usd, 0);
    assert.equal((await call('bento')).widgets[0].refresh, 'data');
    await page.getByTestId(`widget-${key}`).getByText('5', { exact: true }).waitFor();
    assert.deepEqual(await serviceOrder('Kim'), [key]);
    id = key;
    old = (await call('webhook', { key })).url;
    address = (await call('webhook', { key, rotate: true })).url;
    assert.ok(address.startsWith(site + '/webhook/') && address !== old);
    assert.ok(!JSON.stringify(await call('bento')).includes(address.split('/').pop()!));
  });
  const post = (url: string, body: string, type = 'application/json') =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': type }, body });
  const tile = page.getByTestId(`widget-${id}`);
  const wrong = address.slice(0, -1) + (address.endsWith('0') ? '1' : '0');
  for (const url of [wrong, old]) assert.equal((await post(url, '{"open":3}')).status, 404);
  assert.equal((await post(address, '[]')).status, 400);
  assert.equal((await post(address, '{')).status, 400);
  assert.equal((await post(address, '{}', 'text/plain')).status, 415);
  assert.equal((await post(address, JSON.stringify({ open: 'x'.repeat(16384) }))).status, 413);
  const invalid = await post(address, '{"other":3}');
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /Expected open/);
  assert.ok(await tile.getByText('5', { exact: true }).isVisible());
  const start = performance.now();
  const updated = await post(address, '{"open":13}');
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).cost_usd, 0);
  const pixels = await tile.getByText('13', { exact: true }).screenshot({ timeout: 5000 });
  const elapsed = Math.round(performance.now() - start);
  console.log(`Webhook to phone pixels with MCP stopped: ${elapsed} ms`);
  assert.ok(pixels.length > 100 && elapsed < 2000);
  assert.equal((await post(CONTROL + '/widget-data', JSON.stringify({ key: id, data: { open: 21 } }))).status, 204);
  await tile.getByText('21', { exact: true }).waitFor();
}));

test('a phone keeps its code and pairs hours after the command exits', { timeout: 180_000 }, () => journey('code', async (page) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript("Object.defineProperty(navigator, 'share', {value: async data => { window.sent = data.text; }})");
  const share = async () => {
    await page.reload();
    await page.getByRole('button', { name: 'Send to my computer' }).click({ timeout: 5000 });
    return page.evaluate<string>('window.sent');
  };
  await page.getByTestId('pair-mac').click();
  await page.waitForFunction(() => localStorage.getItem('coconuts.code') !== null);
  const old = await share();
  await page.getByRole('button', { name: 'Scan the QR code' }).waitFor();
  assert.equal(await page.getByText(/your name|coconuts member|Tap to copy|New code/).count(), 0);
  assert.ok(await share() === old);
  await page.evaluate(() => {
    const code = JSON.parse(localStorage.getItem('coconuts.code')!);
    localStorage.setItem('coconuts.code', JSON.stringify({ ...code, expires: Math.floor(Date.now() / 1000) + 3 }));
  });
  await page.reload();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('coconuts.code') || '{}').expires > Date.now() / 1000 + 3600, null, { timeout: 8000 });
  const message = await share();
  assert.ok(old !== message && message.startsWith('Set up Coconuts for me: ' + site + '/setup#pair/'));
  const link = message.split(' ').pop()!;
  assert.ok(/#pair\/[a-z2-7]{26}$/.test(link) && message === 'Set up Coconuts for me: ' + link);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await page.getByRole('button', { name: 'Copied' }).waitFor();
  assert.ok(await page.evaluate(() => navigator.clipboard.readText()) === message);
  await control('/link?member=Eve');
  await control('/save?member=Eve&value=12');
  const mac = await browser!.newPage();
  try {
    await mac.goto(link + ';exit');
    await mac.getByText(/Copy the current message from Coconuts/).waitFor({ timeout: 5000 });
    assert.equal(await mac.getByTestId('connect-command').count(), 0);
    await mac.goto(link);
    await mac.getByRole('heading', { name: 'Pair your phone' }).waitFor();
    await mac.getByText(/One use · Expires/).waitFor({ timeout: 5000 });
    assert.ok(mac.url() === site + '/');
    assert.ok(await copyCommand(mac, 'sentence') === 'Set up Coconuts for me: ' + link);
    await page.goto('about:blank');
    await pairMac(folder, link, await copyCommand(mac), async () => {
      await page.clock.setFixedTime(new Date(Date.now() + 6 * 3600_000));
      const other = await page.context().newPage();
      await Promise.all([page, other].map(async tab => {
        await tab.goto(site);
        await tab.getByTestId('widget-finance').waitFor({ timeout: 25_000 });
      }));
      await other.close();
      assert.equal(await page.evaluate(() => localStorage.getItem('coconuts.code') === null), true);
    });
    await mac.goto(link);
    await mac.getByText(/This code expired or was used/).waitFor({ timeout: 5000 });
    assert.equal(await mac.getByTestId('connect-command').count(), 0);
  } finally {
    await mac.close();
  }
  await useBento(page, 'Operator');
  // The app shows the member's own list only. MCP reads the widgets of Eve and adds one, and the app shows it.
  assert.equal(await page.locator('[data-testid^="person-"]').count(), 0);
  const [theirs] = await serviceOrder('Eve');
  assert.equal(await page.getByTestId(`widget-${theirs}`).count(), 0);
  assert.equal(await control('/add?member=Operator&from=Eve'), theirs);
  await page.getByTestId(`widget-${theirs}`).click();
  await page.getByTestId('full-widget').getByText(/Asked by Eve/).waitFor();
  assert.equal(await page.getByRole('textbox').count(), 0);
  await page.getByRole('button', { name: 'Add to Home Screen', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Add to my widgets' }).count(), 0);
  await page.getByTestId('session-close').click();
  await page.getByText('Open issues', { exact: true }).nth(1).waitFor();
  assert.equal((await serviceOrder('Operator')).length, 2);
}));

async function serviceWidgets(name: string): Promise<{ id: string; size: string }[]> {
  const room = (JSON.parse(await control('/mac?path=/v1/team/rooms')).rooms as { room: string; state: string }[]).find((r) => r.state === 'active')!.room;
  const found = JSON.parse(await control(`/mac?path=${encodeURIComponent(`/v1/team/rooms/${room}/widgets?member=${name}`)}`));
  return found.widgets;
}

async function serviceOrder(name: string): Promise<string[]> {
  return (await serviceWidgets(name)).map((w) => w.id).filter((id) => id.startsWith('ask:'));
}

async function places(page: Page): Promise<Record<string, string>> {
  const all = page.locator('[data-testid^="widget-ask:"]');
  await all.first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  const top = (await page.getByTestId('widget-finance').boundingBox())!;
  const out: Record<string, string> = {};
  for (const one of await all.all()) {
    const box = (await one.boundingBox())!;
    out[(await one.getAttribute('data-testid'))!.slice(7)] = `${Math.round(box.x - top.x)},${Math.round(box.y - top.y)}`;
  }
  return out;
}

test('drag a widget to another place: the order stays after a restart and on a second device', { timeout: 240_000 }, () => journey('drag', async (page) => {
  await page.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Cy'));
  await page.getByTestId('widget-finance').waitFor({ timeout: 60_000 });
  for (const value of [14, 15, 16]) {
    const id = await control(`/save?member=Cy&title=Review+${value}&value=${value}&kind=${value === 14 ? 'hero' : 'stat'}`);
    await page.getByTestId(`widget-${id}`).getByText(String(value), { exact: true }).waitFor();
  }
  const before = await serviceOrder('Cy');
  assert.equal(before.length, 3, `The list of Cy: ${before}`);
  // Hold the first widget of the list, then drag it onto the last one.
  const [moving, onto] = [before[0], before[2]];
  const widget = (id: string) => page.getByTestId(`widget-${id}`);
  await page.waitForTimeout(500);
  const from = (await widget(moving).boundingBox())!;
  const to = (await widget(onto).boundingBox())!;
  assert.ok([from, to].every((box) => box.y > 0 && box.y + box.height < 932), `Not on the screen: ${JSON.stringify([from, to])}`);
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(900);
  for (let step = 1; step <= 20; step += 1) {
    await page.mouse.move(x + ((to.x + to.width / 2 - x) * step) / 20, y + ((to.y + to.height / 2 - y) * step) / 20);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  const want = [before[1], before[2], before[0]];
  for (let tries = 0; JSON.stringify(await serviceOrder('Cy')) !== JSON.stringify(want); tries += 1) {
    assert.ok(tries < 50, `The service kept ${await serviceOrder('Cy')}, not ${want}`);
    await page.waitForTimeout(200);
  }
  assert.equal(await page.getByTestId('menu-close').isVisible(), false, 'A drag opened the menu.');
  await page.waitForTimeout(1500);
  const seen = await places(page);
  await page.reload();
  assert.deepEqual(await places(page), seen, 'The order changed after a restart.');
  const second = await newPage();
  try {
    await second.getByPlaceholder('Or paste a pairing link').fill(await control('/link?member=Cy'));
    assert.deepEqual(await places(second), seen, 'The second device shows another order.');
  } finally {
    await second.context().close();
  }
  // A long press without a drag still opens the menu.
  await widget(before[1]).hover();
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.getByTestId('menu-Move to the top').waitFor({ timeout: 5_000 });
  await page.getByTestId('menu-Add to Home Screen').click();
  const steps = page.getByTestId('home-steps');
  await steps.getByText(/Edit Widget.*Review 15/).waitFor();
  await steps.getByText(/drag it into place.*Review 15/).waitFor();
  await steps.getByText(/First on my list/).waitFor();
  await page.getByRole('button', { name: 'Done' }).click();
  assert.deepEqual(await serviceOrder('Cy'), want);
}));
