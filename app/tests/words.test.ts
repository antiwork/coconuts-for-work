import assert from 'node:assert/strict';
import test from 'node:test';
import { homeView, wordsOf } from '../connector/words';

const rows = (html: string) => wordsOf(html).map(({ title, detail }) => detail ? `${title} | ${detail}` : title);

test('a table, a list, cards and names with values each give one row for each thing, with its number last', () => {
  assert.deepEqual(rows(`<h2>Pipeline</h2><table><thead><tr><th>Deal</th><th>Stage</th><th>Value</th></tr></thead>
    <tr><td><b>Acme</b><br><small>Juno Diaz</small></td><td><span class="badge">Offer</span></td><td class="num">$24,000</td></tr>
    <tr><td><b>Globex</b></td><td><span class="badge">Call</span></td><td class="num">$8,500</td></tr></table>`), ['Pipeline', 'Acme | Juno Diaz · $24,000', 'Globex | Call · $8,500']);
  assert.deepEqual(rows(`<h1>Store today</h1><div class="grid"><div class="card"><div class="label">Sales</div><div class="value">$4,280</div><div class="delta up">+12% on yesterday</div></div>
    <div class="card"><div class="label">Orders</div><div class="value">96</div><div class="delta">+8</div></div></div>`), ['Store today', 'Sales | $4,280', 'Orders | 96 · +8']);
  assert.deepEqual(rows('<ul><li class="ok"><span class="dot"></span>Website<span class="state">Up</span></li><li class="bad"><span class="dot"></span>Email<span class="state">Late since 9:40</span></li></ul>'), ['Website | Up', 'Email | Late since 9:40']);
  assert.deepEqual(rows('<dl><dt>CPU<dd>38%<dt>Memory<dd>6.2 of 16 GB</dl>'), ['CPU | 38%', 'Memory | 6.2 of 16 GB']);
  assert.deepEqual(rows('<div><b>12</b><span>People</span></div><div><b>3</b><span>Away today</span></div>'), ['People | 12', 'Away today | 3']);
  assert.deepEqual(rows('<h1>Team</h1><p class="n">12</p><p class="l">People</p><p class="n">3</p><p class="l">Away today</p>'), ['Team', 'People | 12', 'Away today | 3']);
  assert.deepEqual(rows('<div class="g"><div>Hosting</div><div>$412</div><div>Email</div><div>$89</div><div>Design</div><div>$60</div></div>'), ['Hosting | $412', 'Email | $89', 'Design | $60']);
});

test('sentences stay whole, and words that touch in the page stand apart', () => {
  assert.deepEqual(rows('<p>Sales are <b>12%</b> up on last&nbsp;week&hellip;</p><p>Two customers wait</p><ol><li>Answer Ada<li>Pay the <em>designer</em></ol>'), ['Sales are 12% up on last week…', 'Two customers wait', 'Answer Ada', 'Pay the designer']);
  assert.deepEqual(['Website<b>Up</b>', '<span>21</span><span>°C</span> in <i>Lisbon</i>', '<sup>$</sup>48<sup>.99</sup> left'].flatMap((one) => rows(one)), ['Website | Up', '21°C in Lisbon', '$48.99 left']);
  assert.deepEqual(rows('<p>Caf&eacute; &amp; bar &#8364;5 &#x1F600; &nope; 1 < 2</p>'), ['Café & bar €5 😀 &nope; 1 < 2']);
});

test('what the page hides, draws or gives as a tag is no row, and a picture gives its name', () => {
  assert.deepEqual(rows(`<!-- a --><style>b{}</style><title>c</title><template><p>d</p></template><button>e</button><p hidden>f</p><div style="display: none"><p>g</p></div><i aria-hidden="true">h</i>
    <p data-x="<p>i</p>">Signups</p><svg viewBox="0 0 9 9" aria-label="Best day: December 18"><text>j</text></svg>`), ['Signups', 'Best day: December 18']);
  assert.deepEqual(rows('<table><tr><th>M</th><th>T</th><th>W</th></tr><tr><td></td><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td><td>5</td></tr></table><p>5: launch of the cart</p>'), ['5: launch of the cart']);
  assert.deepEqual(rows('<div></div>'), []);
});

test('a number belongs to the words before it, and a number that comes first to the words after it', () => {
  assert.deepEqual(rows('<h1>Signups</h1><div class="big">1,204</div><div class="up">+8%</div><p>Best day: December 18</p>'), ['Signups | 1,204 · +8%', 'Best day: December 18']);
  assert.deepEqual(rows('<header><h2>Uptime</h2><span>Last 30 days</span></header><div>99.98%</div><footer>Updated 14:05 UTC</footer>'), ['Uptime | Last 30 days · 99.98%', 'Updated 14:05 UTC']);
  assert.deepEqual(rows('<div>62%</div><p>of the goal</p><p>Two weeks are left</p>'), ['of the goal | 62%', 'Two weeks are left']);
});

test('a page has up to 25 rows and its title, and one that was made to be slow is not', () => {
  assert.equal(rows('<li>Order <b>1</b>'.repeat(300)).length, 26);
  assert.equal(rows(`<p>${'long '.repeat(100)}</p>`)[0].length, 80);
  const all = 1 << 20, from = performance.now();
  for (const one of ['<', '&a', '1,', '<div>', '<a "', '<p>x<br>', '<span>$</span>', '<!--', '<style>', '<svg aria-label="']) rows(one.repeat(all / one.length));
  assert.ok(performance.now() - from < 5000);
});

test('the Home Screen shows the line of a page and then its rows, or the number below its title', () => {
  const plan = '<h1>Plan</h1><table><tr><td>Mon</td><td>Ship the cart</td></tr><tr><td>Tue</td><td>Interviews</td></tr></table>';
  const view = (html: string, title: string, says?: string) => homeView(title, says, wordsOf(html))?.tiles;
  const list = (label: string, ...all: [string, string][]) => ({ id: label ? '1' : '2', kind: 'list', label, count: all.length, rows: all.map(([title, detail]) => ({ title, detail, urgent: false })) });
  const hero = (label: string, value: string, note: string) => ({ id: '1', kind: 'hero', label, value, note });
  assert.deepEqual(view(plan, 'Plan', 'Mon: ship the cart'), [{ id: '1', kind: 'hero', label: 'Plan', value: 'Mon: ship the cart', text: true }, list('', ['Tue', 'Interviews'])]); // What the line says is there once.
  assert.deepEqual(view(plan, 'Plan'), [list('Plan', ['Mon', 'Ship the cart'], ['Tue', 'Interviews'])]);
  assert.deepEqual(view('<h1>Open issues</h1><div>17</div><p>Oldest: 3 days</p>', 'Open issues', 'Two more than last week'), [hero('Open issues', '17', 'Two more than last week'), list('', ['Oldest: 3 days', ''])]);
  const long = 'The share of the time in which the shop answered', uptime = `<header><h2>Uptime</h2><p>${long}</p></header><b>99.98%</b><div>−0.01%</div>`;
  assert.deepEqual(view(uptime, 'Uptime', 'Quiet'), [hero('Uptime', '99.98%', '−0.01% · Quiet'), list('', [long, ''])]);
  assert.deepEqual(view('<b>9:30</b><p>Room 2</p>', 'Next call', 'Ada and Ben'), [{ id: '1', kind: 'hero', label: 'Next call', value: 'Ada and Ben', text: true }, list('', ['Room 2', '9:30'])]); // A time is no main number.
  assert.equal(view('<svg></svg>', 'Map', 'All roads are open'), undefined);
});
