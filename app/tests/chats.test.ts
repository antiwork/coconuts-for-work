import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

process.env.EXPO_PUBLIC_COCONUTS_WEB = 'https://app.example.com';
process.env.EXPO_PUBLIC_COCONUTS_RELAY = 'https://relay.example.com';

test('the next pictures come at the next of the times on the clocks of the person', async () => {
  const { nextOf, wallClock } = await import('../connector/chats');
  const quarter = 15 * 60_000, times = ['00:00', '06:15', '13:30', '23:45'];
  Intl.supportedValuesOf('timeZone').forEach((zone, i) => {
    const after = Date.UTC(2026, 0, 5) + i * 7 * 3600_000 + i * 60_000, wall = wallClock(zone);
    let next = after - after % quarter + quarter;
    while (!times.includes(new Date(wall(next)).toISOString().slice(11, 16))) next += quarter;
    assert.equal(nextOf({ times, zone }, after), next, zone);
  });
  const at = (zone: string, time: string, after: string) => new Date(nextOf({ times: [time], zone }, Date.parse(after + 'Z'))).toISOString().slice(0, 16);
  assert.equal(at('America/New_York', '09:00', '2026-03-07T15:00'), '2026-03-08T13:00'); // Summer time starts that night.
  assert.equal(at('America/New_York', '02:30', '2026-03-08T00:00'), '2026-03-08T06:30'); // No clock shows 02:30 that day.
  assert.equal(at('America/New_York', '01:30', '2026-11-01T04:00'), '2026-11-01T05:30'); // They show 01:30 twice.
  assert.equal(at('America/New_York', '01:30', '2026-11-01T05:30'), '2026-11-02T06:30');
  assert.equal(at('Asia/Kathmandu', '09:00', '2026-06-01T03:15'), '2026-06-02T03:15'); // The same minute is not the next.
});

// The pictures come from the tiles of the app, so the test builds them with the flags of the server.
test('a picture is the screen of a phone with the tiles of the app', () => {
  const folder = mkdtempSync(join(tmpdir(), 'coconuts-pictures-')), file = join(folder, 'pictures.cjs');
  try {
    const flags = JSON.parse(execFileSync('python3', ['-c', 'import connect, json; print(json.dumps(connect.WEB))'], { cwd: '../scripts', encoding: 'utf8' }));
    execFileSync('node_modules/.bin/esbuild', ['connector/pictures.tsx', '--bundle', '--platform=node', '--format=cjs', `--outfile=${file}`, '--log-level=error', ...flags,
      ...['WEB', 'RELAY'].map((name) => `--define:process.env.EXPO_PUBLIC_COCONUTS_${name}="https://app.example.com"`)]);
    const widget = (i: number, size: string, more = {}) => ({ id: 'w' + i, title: 'Widget ' + i, size, state: 'ready', shown_at: '2026-12-31T02:00:00Z', display: { tiles: [{ kind: 'hero', label: 'Open', value: `${i}00` }] }, ...more });
    const sizes = ['large', 'small', 'medium', 'small', 'large', 'small', 'medium', 'medium', 'small', 'large'];
    const old: Record<number, object> = { 1: { shown_at: '2026-12-30T21:30:00Z' }, 2: { shown_at: '2026-12-30T21:30:00Z', overdue: true }, 3: { shown_at: '2026-12-29T01:30:00Z' }, 4: { shown_at: null }, 5: { state: 'failed' } };
    const list = [...sizes.map((size, i) => widget(i, size, old[i])),
      widget(10, 'large', { display: { tiles: [{ kind: 'list', label: 'Tasks', tasks: true, count: 2, rows: [{ title: 'Bank', due: '2026-12-30' }, { title: 'Box', due: '2026-12-29' }] }] } }),
      widget(11, 'medium', { display: undefined, picture: true, html: '<b>Made here</b><script>1</script>' })];
    // 02:30 in London is the evening before in New York.
    const drawn = join(folder, 'pages.json');
    execFileSync('node', ['-e', `const { pagesOf } = require(${JSON.stringify(file)}), list = ${JSON.stringify(list)};
      Date.now = () => Date.UTC(2026, 11, 31, 2, 30);
      require('fs').writeFileSync(${JSON.stringify(drawn)}, JSON.stringify([pagesOf(list, 'America/New_York'), pagesOf(list.slice(0, 1), 'Europe/London')])); process.exit();`]);
    const [screens, [alone]] = JSON.parse(readFileSync(drawn, 'utf8')) as string[][];
    assert.ok(screens.length > 2 && screens.length < 8, `${screens.length} screens`);
    const all = screens.join('');
    for (let i = 0; i < list.length; i++) assert.equal(all.split(`>Widget ${i}<`).length, 2, `widget ${i} is on one screen`);
    for (const page of screens) for (const words of ["default-src 'none'", '>9:30 PM<', '>Wed, Dec 30<']) assert.ok(page.includes(words), words);
    for (const words of ['>000<', '>Late<', '>Due soon<', '&lt;b&gt;Made here&lt;/b&gt;']) assert.ok(all.includes(words), words);
    assert.doesNotMatch(all, /<script/); // The page of a widget stays inside its own frame.
    // An old value says so.
    assert.deepEqual([...all.matchAll(/>Widget (\d+)<\/span><span>([^<]+)</g)].map(([, i, age]) => i + age).sort(), ['2 · 5h old', '3 · 2d old']);
    assert.match(alone, />2:30 AM<.*>Thu, Dec 31<.*>Widget 0</s);
  } finally { rmSync(folder, { recursive: true }); }
});
