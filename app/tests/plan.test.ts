import assert from 'node:assert/strict';
import test from 'node:test';
import type { Mac } from '../lib/mac';
import type { Plan, Words } from '../lib/plan';
import type { Bought, Shop } from '../lib/purchases';

process.env.EXPO_PUBLIC_COCONUTS_PRICE = '$4';
const load = () => import('../lib/plan');
const buy = 'https://store.globex.test/checkout?product=a', manage = 'https://store.globex.test/manage';
const until = new Date(2027, 0, 28, 12).getTime();
const day = new Date(until).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const unpaid = (price: string, people: number): Plan => ({ price, people, seats: 0, buy });
const paid = (people: number, seats: number, more?: Partial<Plan>): Plan => ({ price: '$4', people, seats, manage, ...more });
const pays = (people: number, seats: number, more?: Partial<Plan>) => paid(people, seats, { payer: true, ...more });
const next = (seats: number) => ({ next: { seats, at: until } });
const membership = { act: 'Manage Subscription', quiet: true };

test('the web says what a company pays and the one thing to do about it', async () => {
  const { said } = await load(), link = 'A new tab opens and emails a link to the person who paid.';
  const cases: [Plan, Words | undefined][] = [
    [unpaid('$4', 3), { title: '$4 a month for each person', line: '3 people now: $12 a month, plus tax where it applies.', act: 'Pay for 3 People' }],
    [unpaid('$4', 1), { title: '$4 a month for each person', line: '1 person now: $4 a month, plus tax where it applies.', act: 'Pay for 1 Person' }],
    [unpaid('$4', 300), { title: '$4 a month for each person', line: '300 people now: $1,200 a month, plus tax where it applies.', act: 'Pay for 300 People' }],
    [unpaid('$2.50', 3), { title: '$2.50 a month for each person', line: '3 people now: $7.50 a month, plus tax where it applies.', act: 'Pay for 3 People' }],
    // The app cannot multiply a price that is written in another way, so it names no total.
    [unpaid('4,99 €', 3), { title: '4,99 € a month for each person', line: '3 people now. Tax is added where it applies.', act: 'Pay for 3 People' }],
    [{ ...unpaid('$4', 3), buy: undefined }, undefined],
    // The person who pays opens the page of the store in the app.
    [pays(3, 3), { title: 'Paid for 3 people', ...membership }],
    [pays(1, 1), { title: 'Paid for 1 person', ...membership }],
    [pays(3, 5), { title: 'Paid for 5 people', line: '3 people now.', ...membership }],
    [pays(3, 5, next(3)), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats.`, ...membership }],
    [pays(5, 5, next(3)), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats. 2 people will have no seat then.`, ...membership }],
    [pays(5, 3), { title: 'Paid for 3 of 5 people', line: '2 people have no seat yet.', act: 'Add 2 Seats', more: membership.act }],
    [pays(4, 3), { title: 'Paid for 3 of 4 people', line: '1 person has no seat yet.', act: 'Add 1 Seat', more: membership.act }],
    [pays(5, 3, next(2)), { title: 'Paid for 3 of 5 people', line: `2 people have no seat yet. From ${day} it is 2 seats.`, act: 'Add 2 Seats', more: membership.act }],
    [pays(3, 3, { until }), { title: `Paid for 3 people until ${day}`, line: 'It is cancelled and does not renew.', act: 'Restart' }],
    [pays(5, 3, { until }), { title: `Paid for 3 people until ${day}`, line: 'It is cancelled and does not renew. 2 people have no seat yet.', act: 'Restart' }],
    // The lead can be another person. The page of the store then asks who they are.
    [paid(3, 3), { title: 'Paid for 3 people', line: link, ...membership }],
    [paid(3, 5), { title: 'Paid for 5 people', line: `3 people now. ${link}`, ...membership }],
    [paid(5, 5, next(3)), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats. 2 people will have no seat then. ${link}`, ...membership }],
    [paid(5, 3), { title: 'Paid for 3 of 5 people', line: `${link} They set the seats to 5 there.`, act: 'Add 2 Seats' }],
    [paid(5, 3, next(2)), { title: 'Paid for 3 of 5 people', act: 'Add 2 Seats',
      line: `From ${day} it is 2 seats. ${link} They set the seats to 5 there.` }],
    [paid(5, 3, { until }), { title: `Paid for 3 people until ${day}`, line: `It is cancelled and does not renew. 2 people have no seat yet. ${link}`, act: 'Restart' }],
    [paid(3, 3, { manage: undefined }), { title: 'Paid for 3 people' }],
  ];
  for (const [plan, words] of cases) assert.deepEqual(said(plan, 'web'), words);
});

test('the panel says when a new person needs a seat, sells one for them, and says when they can sign in', async () => {
  const { said } = await load(), link = 'A new tab opens and emails a link to the person who paid.';
  const waits = ['Lee Chen'], two = ['Lee Chen', 'Max Roy'], used = { full: true, want: 4 }, title = '$4 a month for each person', free = { price: '$4', people: 3, seats: 0, free: until };
  const cases: [Plan, Words][] = [
    [free, { title: `Free until ${day}`, line: 'After that, nobody new can join until each person has a seat. A seat is $4 a month. Nobody loses access.' }],
    // Seats for only the people who are in would let nobody new in.
    [{ ...unpaid('$4', 3), full: true, want: 4 }, { title, line: '3 people now, and 1 seat for the next: $16 a month, plus tax where it applies.', act: 'Pay for 4 Seats' }],
    [{ ...unpaid('$4', 1), full: true, want: 2 }, { title, line: '1 person now, and 1 seat for the next: $8 a month, plus tax where it applies.', act: 'Pay for 2 Seats' }],
    [{ ...unpaid('4,99 €', 3), full: true, want: 4 }, { title: '4,99 € a month for each person', line: '3 people now, and 1 seat for the next. Tax is added where it applies.', act: 'Pay for 4 Seats' }],
    // The person who waits is the next one.
    [{ ...unpaid('$4', 4), full: true, waits }, { title, line: '3 people now, and Lee Chen is waiting: $16 a month, plus tax where it applies.', act: 'Pay for 4 Seats' }],
    [{ ...unpaid('$4', 5), full: true, waits: two }, { title, line: '3 people now, and 2 people are waiting: $20 a month, plus tax where it applies.', act: 'Pay for 5 Seats' }],
    [pays(4, 3, { full: true, waits }), { title: 'Paid for 3 of 4 people', line: 'Lee Chen is waiting for a seat.', act: 'Add 1 Seat', more: membership.act }],
    [pays(5, 3, { full: true, waits: two }), { title: 'Paid for 3 of 5 people', line: '2 people are waiting for a seat.', act: 'Add 2 Seats', more: membership.act }],
    // One of them is in without a seat, or one of them can have the free seat.
    [pays(5, 3, { full: true, waits }), { title: 'Paid for 3 of 5 people', line: '2 people have no seat yet.', act: 'Add 2 Seats', more: membership.act }],
    [pays(5, 4, { waits: two }), { title: 'Paid for 4 of 5 people', line: '1 person has no seat yet.', act: 'Add 1 Seat', more: membership.act }],
    [paid(4, 3, { full: true, waits }), { title: 'Paid for 3 of 4 people', line: `${link} They set the seats to 4 there.`, act: 'Add 1 Seat' }],
    [bought(4, 3, { full: true, waits }), { title: 'Paid for 3 of 4 people', line: 'Lee Chen is waiting for a seat. Bought in the App Store. Add seats in the phone app.' }],
    // Each seat is used, and nobody waits.
    [pays(3, 3, used), { title: 'Paid for 3 people', line: 'All 3 seats are used.', act: 'Add 1 Seat', more: membership.act }],
    [pays(1, 1, { full: true, want: 2 }), { title: 'Paid for 1 person', line: 'The seat is used.', act: 'Add 1 Seat', more: membership.act }],
    [pays(3, 3, { ...used, ...next(2) }), { title: 'Paid for 3 people', line: `All 3 seats are used. From ${day} it is 2 seats. 1 person will have no seat then.`, act: 'Add 1 Seat', more: membership.act }],
    [pays(3, 3, { ...used, until }), { title: `Paid for 3 people until ${day}`, line: 'It is cancelled and does not renew. All 3 seats are used.', act: 'Restart' }],
    [paid(3, 3, used), { title: 'Paid for 3 people', line: `${link} They set the seats to 4 there.`, act: 'Add 1 Seat' }],
    [bought(3, 3, used), { title: 'Paid for 3 people', line: 'All 3 seats are used. Bought in the App Store. Add seats in the phone app.' }],
    [pays(4, 4, { waits }), { title: 'Paid for 4 people', line: 'Lee Chen can sign in now.', ...membership }],
    [pays(4, 6, { waits }), { title: 'Paid for 6 people', line: 'Lee Chen can sign in now.', ...membership }],
    [pays(5, 5, { waits: two }), { title: 'Paid for 5 people', line: '2 people can sign in now.', ...membership }],
    [pays(4, 5, { waits, ...next(4) }), { title: 'Paid for 5 people', line: `From ${day} it is 4 seats.`, ...membership }],
    [paid(4, 4, { waits }), { title: 'Paid for 4 people', line: `Lee Chen can sign in now. ${link}`, ...membership }],
    [bought(4, 4, { waits }), { title: 'Paid for 4 people', line: 'Lee Chen can sign in now. Bought in the App Store. Change or cancel it in the phone app.' }],
  ];
  for (const [plan, words] of cases) assert.deepEqual(said(plan, 'web'), words);
  // A phone names no price of the web.
  for (const here of ['apple', undefined] as const)
    assert.deepEqual(said(free, here), { title: `Free until ${day}`, line: 'After that, nobody new can join until each person has a seat. Nobody loses access.' });
  const seats = (people: number, more: Partial<Plan>) => said({ ...unpaid('$4', people), offers, ...more }, 'apple');
  const choose = { title: 'One seat for each person', act: 'Choose Seats', seats: true };
  assert.deepEqual(seats(3, { want: 4 }), { ...choose, line: '3 people now, and 1 seat for the next: 4 seats for $16.00 a month.' });
  assert.deepEqual(seats(30, { want: 31 }), { ...choose, line: '30 people now, and 1 seat for the next: 35 seats for $140.00 a month.' });
  assert.deepEqual(seats(35, { want: 36 }), { ...choose, line: '35 people now, and 1 seat for the next.' });
});

// A membership of a phone store, and the numbers of seats that the store sells.
const bought = (people: number, seats: number, more?: Partial<Plan>): Plan => ({ price: '$4', people, seats, store: 'apple', ...more });
const offers = [1, 2, 3, 4, 5, 30, 35].map((seats) => ({ seats, price: `$${seats * 4}.00`, id: `com.acme.seats.${seats}` }));

test('the web says where a membership of a phone store changes', async () => {
  const { said } = await load();
  const cases: [Plan, string, string][] = [
    [bought(3, 3), 'Paid for 3 people', 'Bought in the App Store. Change or cancel it in the phone app.'],
    [bought(3, 3, { store: 'google' }), 'Paid for 3 people', 'Bought in Google Play. Change or cancel it in the phone app.'],
    [bought(3, 5), 'Paid for 5 people', '3 people now. Bought in the App Store. Change or cancel it in the phone app.'],
    [bought(5, 3), 'Paid for 3 of 5 people', 'Bought in the App Store. Add seats in the phone app.'],
    [bought(3, 5, next(3)), 'Paid for 5 people', `From ${day} it is 3 seats. Change it in the phone app.`],
    [bought(5, 5, next(3)), 'Paid for 5 people', `From ${day} it is 3 seats. 2 people will have no seat then. Change it in the phone app.`],
    [bought(5, 3, next(1)), 'Paid for 3 of 5 people', `From ${day} it is 1 seat. Add seats in the phone app.`],
    [bought(3, 3, { until }), `Paid for 3 people until ${day}`, 'It is cancelled. Renew it in the App Store.'],
    [bought(3, 0, { held: true }), 'The subscription is not paid now', 'See why in the App Store. Your seats show here when it is paid.'],
  ];
  for (const [plan, title, line] of cases) assert.deepEqual(said(plan, 'web'), { title, line });
});

test('a phone names only its own store, and offers a change only to the account that pays', async () => {
  const { said } = await load();
  const mine = { id: '1', product: 'com.acme.seats.3', seats: 3 }, own = (people: number, seats: number, more?: Partial<Plan>) => bought(people, seats, { offers, mine, ...more });
  const choose = { act: 'Change Seats or Cancel', seats: true, quiet: true }, other = 'It was bought with another Apple Account. Only that account can change it.';
  const cases: [Plan, Words | undefined][] = [
    [{ ...unpaid('$4', 3), offers }, { title: 'One seat for each person', line: '3 people now: 3 seats for $12.00 a month.', act: 'Choose Seats', seats: true }],
    [{ ...unpaid('$4', 31), offers }, { title: 'One seat for each person', line: '31 people now: 35 seats for $140.00 a month.', act: 'Choose Seats', seats: true }],
    [{ ...unpaid('$4', 45), offers }, { title: 'One seat for each person', line: '45 people now.', act: 'Choose Seats', seats: true }],
    // An app from before this module, and a store that sells nothing here.
    [unpaid('$4', 3), undefined],
    [{ ...unpaid('$4', 3), offers: [] }, undefined],
    [own(3, 3), { title: 'Paid for 3 people', ...choose }],
    [own(3, 5), { title: 'Paid for 5 people', line: '3 people now.', ...choose }],
    [own(5, 3), { title: 'Paid for 3 of 5 people', line: '2 people have no seat yet.', act: 'Add 2 Seats', seats: true }],
    [own(4, 3), { title: 'Paid for 3 of 4 people', line: '1 person has no seat yet.', act: 'Add 1 Seat', seats: true }],
    [own(31, 30), { title: 'Paid for 30 of 31 people', line: '1 person has no seat yet. The next size is 35 seats.', act: 'Add 5 Seats', seats: true }],
    [own(45, 35), { title: 'Paid for 35 of 45 people', line: '10 people have no seat yet.', ...choose }],
    [own(3, 5, next(3)), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats.`, ...choose }],
    [own(5, 5, next(3)), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats. 2 people will have no seat then.`, ...choose }],
    [own(5, 3, next(2)), { title: 'Paid for 3 of 5 people', line: `2 people have no seat yet. From ${day} it is 2 seats.`, act: 'Add 2 Seats', seats: true }],
    [own(5, 3, { until }), { title: `Paid for 3 people until ${day}`, line: 'It is cancelled and does not renew.', act: 'Renew' }],
    // A new person needs a free seat. The way to fewer seats and out stays in sight.
    [own(3, 3, { full: true, want: 4 }), { title: 'Paid for 3 people', line: 'All 3 seats are used.', act: 'Add 1 Seat', seats: true, more: choose.act }],
    [own(5, 5, { full: true, want: 6 }), { title: 'Paid for 5 people', line: 'All 5 seats are used. The next size is 30 seats.', act: 'Add 25 Seats', seats: true, more: choose.act }],
    [own(5, 5, { full: true, want: 6, ...next(3) }), { title: 'Paid for 5 people', line: `All 5 seats are used. From ${day} it is 3 seats. 2 people will have no seat then. The next size is 30 seats.`,
      act: 'Add 25 Seats', seats: true, more: choose.act }],
    [own(35, 35, { full: true, want: 36 }), { title: 'Paid for 35 people', line: 'All 35 seats are used.', ...choose }],
    [own(4, 3, { full: true, waits: ['Lee Chen'] }), { title: 'Paid for 3 of 4 people', line: 'Lee Chen is waiting for a seat.', act: 'Add 1 Seat', seats: true, more: choose.act }],
    [bought(3, 3, { offers, full: true, want: 4 }), { title: 'Paid for 3 people', line: `All 3 seats are used. ${other}` }],
    [paid(3, 3, { full: true, want: 4 }), { title: 'Paid for 3 people', line: 'All 3 seats are used. It can only be changed where it was bought.' }],
    [own(3, 3, { offers: [] }), { title: 'Paid for 3 people', act: 'Cancel in the App Store', quiet: true }],
    [bought(3, 0, { held: true }), { title: 'The subscription is not paid now', line: 'See why in the App Store. Your seats show here when it is paid.', act: 'Open the App Store' }],
    // Another account of this store pays.
    [bought(5, 3, { offers }), { title: 'Paid for 3 of 5 people', line: other }],
    [bought(3, 5, { offers, ...next(3) }), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats. ${other}` }],
    // The store of this phone does not answer.
    [bought(3, 3), { title: 'Paid for 3 people' }],
    [bought(5, 3), { title: 'Paid for 3 of 5 people', line: '2 people have no seat yet.' }],
    // Bought on the web, or at the store of another phone.
    [paid(5, 3), { title: 'Paid for 3 of 5 people', line: '2 people have no seat yet. It can only be changed where it was bought.' }],
    [paid(5, 3, next(2)), { title: 'Paid for 3 of 5 people', line: `2 people have no seat yet. From ${day} it is 2 seats. It can only be changed where it was bought.` }],
    [paid(3, 3, { until }), { title: `Paid for 3 people until ${day}` }],
    [bought(3, 5, { store: 'google', ...next(3) }), { title: 'Paid for 5 people', line: `From ${day} it is 3 seats.` }],
    [bought(3, 0, { store: 'google', held: true }), { title: 'The subscription is not paid now', line: 'It can only be changed where it was bought.' }],
  ];
  for (const [plan, words] of cases) assert.deepEqual(said(plan, 'apple'), words);
  assert.equal(said({ ...bought(3, 3, { store: 'google', offers }) }, 'google')?.line, 'It was bought with another Google account. Only that account can change it.');
});

test('the last device hears of a membership that goes on, and only of that', async () => {
  const { stillPaid } = await load();
  const mine = { id: '1', product: 'com.acme.seats.3', seats: 3 }, own = { note: 'You still pay for the subscription until you cancel it. Cancel it first.', mine: true };
  const other = 'The subscription goes on until the payer cancels it', held = (store: string) => `The subscription is not cancelled. ${store} can still charge for it.`;
  assert.deepEqual(stillPaid(pays(3, 3), 'web'), own);
  assert.deepEqual(stillPaid(paid(3, 3), 'web'), { note: 'The subscription goes on until the person who paid cancels it. If that was you, cancel it first.', mine: true });
  assert.deepEqual(stillPaid(bought(3, 3, { mine }), 'apple'), own);
  for (const here of ['apple', undefined] as const) assert.deepEqual(stillPaid(pays(3, 3), here), { note: other + '.' });
  assert.deepEqual(stillPaid(paid(3, 3, { manage: undefined }), 'web'), { note: other + '.' });
  assert.deepEqual(stillPaid(bought(3, 3), 'web'), { note: other + ' in the App Store.' });
  assert.deepEqual(stillPaid(bought(3, 0, { held: true }), 'apple'), { note: held('The App Store'), mine: true });
  assert.deepEqual(stillPaid(bought(3, 0, { held: true, store: 'google' }), 'web'), { note: held('Google Play'), mine: false });
  assert.deepEqual(stillPaid(pays(3, 3, { until }), 'web'), { note: 'The subscription is already cancelled.' });
  for (const plan of [{}, unpaid('$4', 3)]) assert.deepEqual(stillPaid(plan, 'web'), { note: '' });
});

const refusal = (status: number) => Object.assign(new Error('Refused.'), { status });
// A server that answers each question with what `answer` gives, and keeps the questions.
const server = (answer: (body?: object) => unknown) => {
  const asked: unknown[] = [];
  const reply = async (body?: object) => { asked.push(body ?? 'read'); const found = await answer(body); if (found instanceof Error) throw found; return found; };
  return { asked, mac: { get: () => reply(), send: (_: string, __: string, body: object) => reply(body) } as unknown as Mac };
};
const shopWith = (open: Bought[], more?: Partial<Shop>) => ({ store: 'apple', open: async () => open, live: async () => [], offers: async () => offers, ...more }) as unknown as Shop;

test('the panel opens with the plan in it, or without one for a slow answer', async (t) => {
  const { opening, paid, waiting } = await load();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  assert.deepEqual(await opening(server(() => ({ seats: 3 })).mac), { seats: 3 });
  for (const status of [404, 503]) assert.equal(await opening(server(() => refusal(status)).mac), undefined);
  const slow = server(() => new Promise(() => undefined)).mac, late = opening(slow);
  t.mock.timers.tick(3000);
  assert.equal(await late, undefined);
  // A payment that waits needs no answer: the panel says at once that it is paid.
  paid.set(slow, { sale: 'sale', at: Date.now() });
  assert.equal(await opening(slow), null);
  assert.equal(waiting(slow)?.title, 'Paid. Adding your seats…');
  t.mock.timers.tick(60_000);
  assert.deepEqual(waiting(slow), { title: 'Paid. Your seats are on their way.', line: 'They show here soon. Do not pay again.' });
  // The same for a purchase of a phone that the server cannot take now.
  const busy = server((body) => body ? refusal(503) : { seats: 0 }).mac;
  assert.equal(await opening(busy, shopWith([{ id: '1', product: '', seats: 3 }])), null);
  assert.equal(waiting(busy)?.title, 'Paid. Adding your seats…');
});

test('a server that sells no plan is not a failure, and each other failure is', async () => {
  const { readPlan } = await load();
  assert.deepEqual(await readPlan(server(() => ({ seats: 3 })).mac), { seats: 3 });
  assert.equal(await readPlan(server(() => refusal(404)).mac), null);
  await assert.rejects(readPlan(server(() => refusal(503)).mac), /Refused/);
});

test('a purchase stays open at the store until the server has it', async () => {
  const { paid, readPlan, waiting } = await load();
  let answer: unknown = refusal(503), done = 0;
  const open: Bought[] = [{ id: '1', product: '', seats: 3, done: async () => { done++; open.pop(); } }], shop = shopWith(open);
  const { mac, asked } = server((body) => body ? answer : { seats: 0 });
  await assert.rejects(readPlan(mac, shop), /Refused/);
  assert.deepEqual([done, waiting(mac)?.title], [0, 'Paid. Adding your seats…']);
  answer = refusal(404); // It is of another company. So it stays open for that one, and this one is not paid.
  assert.deepEqual(await readPlan(mac, shop), { seats: 0 });
  assert.deepEqual([done, waiting(mac)], [0, undefined]);
  answer = { seats: 3 };
  assert.deepEqual(await readPlan(mac, shop), { seats: 3 });
  assert.deepEqual([done, waiting(mac)], [1, undefined]);
  assert.deepEqual(asked, [{ apple: '1' }, { apple: '1' }, 'read', { apple: '1' }]);
  // The store does not say what is open. A payment that waits goes on waiting, and else the server says what is paid.
  const silent = shopWith([], { open: async () => { throw new Error('No store.'); } });
  assert.deepEqual(await readPlan(mac, silent), { seats: 0 });
  paid.set(mac, { at: Date.now() });
  await assert.rejects(readPlan(mac, silent), /No store/);
  assert.ok(waiting(mac));
});

test('a purchase that needs a yes waits for it', async () => {
  const { paid, readPlan, waiting } = await load();
  const open: Bought[] = [], shop = shopWith(open), { mac } = server((body) => body ? { seats: 3 } : { seats: 0 });
  paid.set(mac, { at: Date.now(), had: 0, waits: true });
  await readPlan(mac, shop);
  assert.deepEqual(waiting(mac), { title: 'Waiting for approval', line: 'Your seats show here when the payment is approved. If the answer was no, try again.',
    act: 'Try Again', quiet: true, seats: true });
  open.push({ id: '1', product: '', seats: 3 });
  assert.deepEqual(await readPlan(mac, shop), { seats: 3 });
  assert.equal(waiting(mac), undefined);
});

test('what waits for a yes ends with the seats that come, and with a choice of fewer', async () => {
  const { buy, readPlan, waiting } = await load();
  let seats = 0, end = 'waits';
  const { mac } = server(() => ({ seats })), shop = shopWith([], { buy: async () => end } as Partial<Shop>);
  const pick = (count: number) => buy(mac, shop, bought(5, seats), offers.find((one) => one.seats === count)!, 'us');
  assert.equal(await pick(3), true);
  assert.equal(await pick(5), true); // Google Play keeps the three that wait, and sells nothing beside them.
  await readPlan(mac, shop);
  assert.equal(waiting(mac)?.title, 'Waiting for approval');
  seats = 3;
  await readPlan(mac, shop);
  assert.equal(waiting(mac), undefined);
  await pick(5);
  end = 'closed';
  assert.equal(await pick(2), false);
  assert.equal(waiting(mac)?.title, 'Waiting for approval');
  end = 'paid'; // The App Store does not tell the app that the answer for the five was no.
  assert.equal(await pick(2), true);
  assert.equal(waiting(mac), undefined);
});

test('a purchase that was just made waits until the server has its seats', async () => {
  const { paid, readPlan, waiting } = await load();
  let answer: () => unknown = () => refusal(404), seats = 0;
  const { mac } = server((body) => body ? answer() : { seats }), made = () => paid.set(mac, { at: Date.now(), had: 2 });
  const read = async (...open: Bought[]) => { await readPlan(mac, shopWith(open)); return waiting(mac)?.title; }, one = { id: '1', product: '', seats: 3 };
  made();
  assert.equal(await read(one), 'Paid. Adding your seats…'); // The server of a store can be slow to know it.
  assert.equal(await read(), 'Paid. Adding your seats…'); // The App Store can leave it out.
  answer = () => ({ seats: 2 });
  assert.equal(await read(one), 'Paid. Adding your seats…');
  answer = () => ({ seats: 3 });
  assert.equal(await read(one), undefined);
  answer = () => { made(); return refusal(404); }; // The sheet of the store closes a moment after the app asks.
  assert.equal(await read(one), 'Paid. Adding your seats…');
  seats = 3; // Another question gave it to the server.
  assert.equal(await read(), undefined);
});

test('the sale of a checkout waits until the server takes it', async () => {
  const { askAgain, paid, readPlan, waiting } = await load();
  let answer: unknown = refusal(503), late: (plan: object) => void = () => undefined;
  const { mac, asked } = server((body) => body ? answer : new Promise((done) => { late = done; }));
  const before = readPlan(mac);
  await new Promise(setImmediate);
  paid.set(mac, { at: Date.now(), sale: 'sale' }); // The payment comes while the panel asks.
  late({ seats: 0 });
  await before;
  assert.equal(waiting(mac)?.title, 'Paid. Adding your seats…');
  await assert.rejects(readPlan(mac), /Refused/);
  answer = refusal(404);
  const unknown = readPlan(mac);
  await new Promise(setImmediate);
  late({ seats: 0 });
  await unknown;
  assert.deepEqual([waiting(mac)?.title, askAgain(mac)], ['Paid. Adding your seats…', 3000]);
  answer = { seats: 3, people: 3 };
  assert.deepEqual(await readPlan(mac), answer);
  assert.equal(waiting(mac), undefined);
  assert.deepEqual(asked, ['read', { sale: 'sale' }, { sale: 'sale' }, 'read', { sale: 'sale' }]);
});

test('the panel asks again until each person has a seat and no payment waits', async () => {
  const { askAgain, paid: payment } = await load();
  const { mac } = server(() => undefined);
  assert.deepEqual([paid(3, 3), paid(3, 5), { ...unpaid('$4', 3), free: until }, null].map((plan) => askAgain(mac, plan)), [undefined, undefined, undefined, undefined]);
  assert.deepEqual([undefined, unpaid('$4', 3), paid(3, 2), paid(3, 3, { until })].map((plan) => askAgain(mac, plan)), [10_000, 10_000, 10_000, 10_000]);
  payment.set(mac, { at: Date.now(), had: 3 }); // More seats than people: the three from before are not the answer.
  assert.equal(askAgain(mac, paid(3, 3)), 3000);
  payment.set(mac, { at: Date.now(), had: 3, waits: true });
  assert.equal(askAgain(mac, paid(3, 3)), 10_000);
});

test('the server hears of a purchase that the store does not call open', async () => {
  const { readPlan, waiting } = await load();
  let answer: unknown = refusal(503), done = 0;
  const mine: Bought = { id: '1', product: '', seats: 3, name: 'us', done: async () => { done++; } }, shop = shopWith([], { live: async () => [mine] });
  const { mac, asked } = server((body) => body ? answer : { seats: 2, apple: 'us' });
  assert.deepEqual(await readPlan(mac, shop), { seats: 2, apple: 'us' });
  assert.equal(waiting(mac)?.title, 'Paid. Adding your seats…');
  answer = refusal(404); // The server does not know it as one of this company.
  assert.deepEqual(await readPlan(mac, shop), { seats: 2, apple: 'us', offers, mine });
  assert.deepEqual([done, waiting(mac)], [0, undefined]);
  answer = { seats: 3, apple: 'us', manage: '' };
  assert.deepEqual(await readPlan(mac, shop), { seats: 3, apple: 'us', manage: '', offers, mine });
  assert.deepEqual([done, waiting(mac)], [1, undefined]);
  assert.deepEqual(asked, ['read', { apple: '1' }, 'read', { apple: '1' }, 'read', { apple: '1' }]);
});

test('the plan on a phone has the offers of its store, and says whether its account pays', async () => {
  const { readPlan } = await load();
  const one = (name?: string): Bought => ({ id: '1', product: '', seats: 3, name });
  const { mac, asked } = server(() => ({ seats: 3, apple: 'us' })), read = async (...live: Bought[]) => (await readPlan(mac, shopWith([], { live: async () => live })))?.mine;
  assert.deepEqual(await readPlan(mac, shopWith([])), { seats: 3, apple: 'us', offers, mine: undefined });
  assert.deepEqual(await read(one('them'), one('us')), one('us'));
  assert.deepEqual(await read(one()), one()); // Started again in the store, which then has no name for it.
  assert.equal(await read(one('them')), undefined);
  assert.ok(asked.every((question) => question === 'read')); // The server counts these seats already.
  // Without the way to buy (another store has the membership) or an answer of the store, only what the server says.
  assert.deepEqual(await readPlan(server(() => ({ seats: 3 })).mac, shopWith([])), { seats: 3 });
  assert.deepEqual(await readPlan(mac, shopWith([], { live: async () => { throw new Error('No store.'); } })), { seats: 3, apple: 'us' });
});

test('a person gets back what the store account of the phone bought', async () => {
  const { restore } = await load();
  const with_ = (bought: () => Promise<Bought[]>) => shopWith([], { restore: bought }), found = async () => [{ id: '1', product: '', seats: 3 }];
  const { mac, asked } = server(() => ({ seats: 3 }));
  assert.equal(await restore(mac, with_(found)), true);
  assert.deepEqual(asked, [{ apple: '1' }]);
  assert.equal(await restore(mac, with_(() => Promise.reject(Object.assign(new Error('Closed.'), { code: 'user-cancelled' })))), false);
  await assert.rejects(restore(mac, with_(async () => [])), /There is no purchase of this Apple Account to restore\./);
  await assert.rejects(restore(server(() => refusal(404)).mac, with_(found)), /The purchase of this Apple Account is for another company\./);
  await assert.rejects(restore(server(() => refusal(503)).mac, with_(found)), /could not be checked now/);
});
