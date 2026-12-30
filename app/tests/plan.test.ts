import assert from 'node:assert/strict';
import test from 'node:test';
import type { Mac } from '../lib/mac';
import type { Plan, Words } from '../lib/plan';

process.env.EXPO_PUBLIC_COCONUTS_PRICE = '$4';
const load = () => import('../lib/plan');
const buy = 'https://store.globex.test/checkout?product=a', manage = 'https://store.globex.test/manage';
const until = new Date(2027, 0, 28, 12).getTime();
const day = new Date(until).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

test('the web says what a company pays and the one thing to do about it', async () => {
  const { said } = await load();
  const unpaid = (price: string, people: number): Plan => ({ price, people, seats: 0, buy });
  const paid = (people: number, seats: number, more?: Partial<Plan>): Plan => ({ price: '$4', people, seats, manage, ...more });
  const change = { act: 'Change Seats or Cancel', quiet: true };
  const cases: [Plan, Words | undefined][] = [
    [unpaid('$4', 3), { title: '$4 a month for each person', line: '3 people now: $12 a month, plus tax where it applies.', act: 'Pay for 3 People' }],
    [unpaid('$4', 1), { title: '$4 a month for each person', line: '1 person now: $4 a month, plus tax where it applies.', act: 'Pay for 1 Person' }],
    [unpaid('$4', 300), { title: '$4 a month for each person', line: '300 people now: $1,200 a month, plus tax where it applies.', act: 'Pay for 300 People' }],
    [unpaid('$2.50', 3), { title: '$2.50 a month for each person', line: '3 people now: $7.50 a month, plus tax where it applies.', act: 'Pay for 3 People' }],
    // The app cannot multiply a price that is written in another way, so it names no total.
    [unpaid('4,99 €', 3), { title: '4,99 € a month for each person', line: '3 people now. Tax is added where it applies.', act: 'Pay for 3 People' }],
    [{ ...unpaid('$4', 3), buy: undefined }, undefined],
    [paid(3, 3), { title: 'Paid for 3 people', ...change }],
    [paid(1, 1), { title: 'Paid for 1 person', ...change }],
    [paid(3, 5), { title: 'Paid for 5 people', line: '3 people now.', ...change }],
    [paid(5, 3), { title: 'Paid for 3 of 5 people', line: 'Set the seats to 5 on the page that opens. You see today’s charge there before you pay.', act: 'Add 2 Seats' }],
    [paid(4, 3), { title: 'Paid for 3 of 4 people', line: 'Set the seats to 4 on the page that opens. You see today’s charge there before you pay.', act: 'Add 1 Seat' }],
    [paid(3, 3, { until }), { title: `Paid for 3 people until ${day}`, line: 'It is cancelled and does not renew.', act: 'Restart' }],
    [paid(5, 3, { until }), { title: `Paid for 3 people until ${day}`, line: 'It is cancelled and does not renew.', act: 'Restart' }],
    [paid(3, 3, { manage: undefined }), { title: 'Paid for 3 people' }],
  ];
  for (const [plan, words] of cases) assert.deepEqual(said(plan, true), words);
});

test('a phone says what is paid, and names no price and no way to pay', async () => {
  const { said } = await load();
  assert.equal(said({ price: '$4', people: 3, seats: 0, buy }, false), undefined);
  assert.deepEqual(said({ price: '$4', people: 5, seats: 3, manage }, false), { title: 'Paid for 3 of 5 people' });
  assert.deepEqual(said({ price: '$4', people: 3, seats: 3, manage, until }, false), { title: `Paid for 3 people until ${day}` });
});

test('the last device hears of a membership that goes on, and only of that', async () => {
  const { stillPaid } = await load();
  const paid: Plan = { price: '$4', people: 3, seats: 3, manage };
  assert.deepEqual(stillPaid({ ...paid, payer: true }, true), { note: 'You still pay for the membership until you cancel it. Cancel it first.', manage });
  assert.deepEqual(stillPaid(paid, true), { note: 'The membership goes on until the person who paid cancels it. If that was you, cancel it first.', manage });
  const other = { note: 'The membership goes on until the payer cancels it.' };
  assert.deepEqual(stillPaid(paid, false), other);
  assert.deepEqual(stillPaid({ ...paid, manage: undefined }, true), other);
  for (const plan of [null, { ...paid, seats: 0 }, { ...paid, until }]) assert.deepEqual(stillPaid(plan, true), { note: '' });
});

test('the panel opens with the plan in it, or without one for a slow answer', async (t) => {
  const { opening, paid, waiting } = await load();
  const mac = (answer: () => Promise<unknown>) => ({ get: answer }) as unknown as Mac;
  const refused = (status: number) => mac(() => Promise.reject(Object.assign(new Error('Refused.'), { status })));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  assert.deepEqual(await opening(mac(async () => ({ seats: 3 }))), { seats: 3 });
  for (const status of [404, 503]) assert.equal(await opening(refused(status)), undefined);
  const slow = mac(() => new Promise(() => undefined)), late = opening(slow);
  t.mock.timers.tick(3000);
  assert.equal(await late, undefined);
  // A payment that waits needs no answer: the panel says at once that it is paid.
  paid.set(slow, { sale: 'sale', at: Date.now() });
  assert.equal(await opening(slow), null);
  assert.equal(waiting(slow)?.title, 'Paid. Adding your seats…');
  t.mock.timers.tick(60_000);
  assert.deepEqual(waiting(slow), { title: 'Paid. Your seats are on their way.', line: 'They show here soon. Do not pay again.' });
});

test('a server that sells no plan is not a failure, and each other failure is', async () => {
  const { readPlan } = await load();
  const mac = (answer: () => Promise<unknown>) => ({ get: answer }) as unknown as Mac;
  const refused = (status: number) => () => Promise.reject(Object.assign(new Error('Refused.'), { status }));
  assert.deepEqual(await readPlan(mac(async () => ({ seats: 3 }))), { seats: 3 });
  assert.equal(await readPlan(mac(refused(404))), null);
  await assert.rejects(readPlan(mac(refused(503))), /Refused/);
});
