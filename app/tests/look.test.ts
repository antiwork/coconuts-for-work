import assert from 'node:assert/strict';
import test from 'node:test';
import { colorOf, dueOf, partsIn, rowsIn, type Part, type Row, type Session, type Tile } from '../lib/data';
import { itemsOf, lineOf } from '../lib/home-screen';

const row = (key: string, due?: string): Row => ({ title: `Task ${key}`, detail: 'Can it go out?', urgent: false, ...(due && { due }) });
const list = (rows: Row[], more: Partial<Tile> = {}): Tile => ({ id: '1', kind: 'list', label: 'Needs me', tasks: true, rows, empty: 'Nothing needs you', ...more });
const widget = (tile: Tile, more: Partial<Session> = {}): Session => ({ id: 'w1', title: 'Needs me', state: 'ready', pinned: false, as_of: '2026-12-16T10:00:00Z', display: { tiles: [tile] }, ...more });
const number: Tile = { id: '1', kind: 'hero', label: 'Sales', value: '$9' };
const at = (time: string) => new Date(time);

test('a widget keeps its color: the one of the server, else one that its ID always gives', () => {
  assert.equal(colorOf(widget(number, { accent: 'green' })), 'green');
  assert.equal(colorOf(widget({ ...number, tone: 'bad' }, { accent: 'green' })), 'green'); // Bad news does not change it.
  const own = colorOf(widget(number));
  assert.ok(['blue', 'orange', 'violet', 'teal', 'pink'].includes(own));
  assert.equal(colorOf(widget(number, { accent: '' })), own);
  assert.equal(colorOf(widget(number, { accent: 'yellow' })), own); // Gray and yellow are for task lists only.
  // An older server sends the color in the display only, and a page has it in its first view.
  assert.equal(colorOf(widget(number, { display: { accent: 'pink', tiles: [number] } })), 'pink');
  assert.equal(colorOf(widget(number, { display: null, first_view: { accent: 'teal', tiles: [number] } })), 'teal');
});

test('a task list is yellow only while its first row is due soon or late', () => {
  const now = at('2027-03-04T12:00:00'), tasks = list([row('a', '2027-03-05'), row('b', '2027-03-06')]);
  assert.equal(colorOf(widget(tasks, { accent: 'green' }), now), 'yellow');
  assert.equal(colorOf(widget(list([row('b', '2027-03-06')])), now), 'gray');
  assert.equal(colorOf(widget(list([row('a')])), now), 'gray');
  assert.equal(colorOf(widget(list([])), now), 'gray');
});

test('due soon is today or tomorrow by the clock of the phone, also at the edge of a day and in another time zone', () => {
  const zone = process.env.TZ;
  const word = (time: string) => dueOf('2027-03-04', at(time))!.word;
  try {
    process.env.TZ = 'America/Los_Angeles'; // UTC-8
    assert.deepEqual(['2027-03-03T07:59:59Z', '2027-03-03T08:00:00Z', '2027-03-05T07:59:59Z', '2027-03-05T08:00:00Z'].map(word), ['', 'Due soon', 'Due soon', 'Late']);
    // The night of the change to summer time has 23 hours.
    assert.equal(dueOf('2027-03-15', at('2027-03-14T07:59:59Z'))!.word, '');
    assert.equal(dueOf('2027-03-15', at('2027-03-14T08:00:00Z'))!.word, 'Due soon');
    process.env.TZ = 'Pacific/Auckland'; // UTC+13
    assert.deepEqual(['2027-03-02T10:59:59Z', '2027-03-02T11:00:00Z', '2027-03-04T10:59:59Z', '2027-03-04T11:00:00Z'].map(word), ['', 'Due soon', 'Due soon', 'Late']);
    assert.equal(dueOf('2027-03-04', at('2027-03-04T00:00:00Z'))!.date, 'Thu, Mar 4'); // The day itself never moves with the zone.
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
  assert.deepEqual([dueOf('2027-03-08', at('2027-03-04T12:00:00'))!.below, dueOf('2027-05-08', at('2027-03-04T12:00:00'))!.below], ['Mon', 'May']);
  assert.deepEqual([dueOf(), dueOf(''), dueOf('soon')], [null, null, null]);
});

test('a problem is never the part that is left out', () => {
  const states: Part['state'][] = ['done', 'good', 'todo', 'now', undefined, 'bad'];
  const parts = states.map((state, i): Part => ({ label: String(i), state }));
  assert.deepEqual(partsIn(parts, 6), parts);
  assert.deepEqual(partsIn(parts, 5).map(({ label }) => label), ['5', '3', '2', '1', '4']);
  assert.deepEqual(partsIn(parts, 1), [parts[5]]);
});

test('an urgent row gets its place first, and the rows keep their order', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ n, urgent: n === 4 })), of = (space: number) => rowsIn(rows, space, () => 1).map(({ n }) => n);
  assert.deepEqual([of(0), of(1), of(3), of(5)], [[], [4], [1, 2, 4], [1, 2, 3, 4, 5]]);
});

test('the line of a widget says the tasks with their dates, the period, the squares and the parts', () => {
  const tasks = widget(list([row('a', '2027-03-04'), row('b')]));
  assert.equal(lineOf(tasks), '2 need you\nThu, Mar 4: Task a\nTask b');
  assert.equal(lineOf(widget(list([row('b')]))), '1 needs you\nTask b');
  assert.equal(lineOf(widget(list([]))), 'Nothing needs you');
  const line = (tile: Partial<Tile>) => lineOf(widget({ ...number, ...tile }));
  assert.equal(line({ periods: [{ label: '7 days', value: '$9' }, { label: '30 days', value: '$40' }] }), 'Sales, 7 days: $9');
  assert.equal(line({ squares: [{ label: 'Review', value: 7 }, { label: 'In work', value: 5 }] }), 'Sales: $9\nReview 7, In work 5');
  assert.equal(line({ parts: [{ label: 'Web', value: '182 ms', state: 'good' }, { label: 'Jobs', state: 'bad' }] }), 'Sales: $9\nWeb 182 ms, Jobs Problem');
  assert.equal(line({ parts: [{ label: 'Jobs', value: '31 waiting', state: 'bad' }] }), 'Sales: $9\nJobs Problem 31 waiting');
});

test('the file for the Home Screen has all that the widgets draw', () => {
  const tasks = list(Array.from({ length: 25 }, (_, i) => row(String(i), '2027-03-04')));
  const [first, second] = itemsOf({ companyId: 'acme', company: 'Acme', agent: null, me: { id: 'm1', name: 'Juno' }, people: [], sessions: [
    widget(tasks, { accent: '' }),
    widget({ ...number, level: 0.5, parts: [{ label: 'Web', state: 'good' }] }, { accent: 'pink', still: true })] });
  assert.deepEqual([first.accent, first.tiles![0].rows!.length], ['', 25]);
  assert.deepEqual(first.tiles![0].rows![24], { title: 'Task 24', detail: 'Can it go out?', urgent: false, due: '2027-03-04' });
  assert.equal(second.accent, 'pink');
  assert.deepEqual([second.tiles![0].level, second.tiles![0].parts], [0.5, [{ label: 'Web', state: 'good' }]]);
});
