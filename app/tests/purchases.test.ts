import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { shopOf, type Offer, type Phone } from '../lib/purchases';

// The library, played. `held`: what the store account of the phone has.
function shop(store: Phone, held: object[] = [], more: object = {}) {
  const calls: Record<string, unknown[]> = {}, log = (name: string, answer?: unknown) => async (given?: unknown) => { (calls[name] ??= []).push(given); return answer; };
  const iap = { initConnection: log('connect', true), getAvailablePurchases: log('available', held), getPendingTransactionsIOS: log('pending', held),
    finishTransaction: log('finish'), deepLinkToSubscriptions: log('manage'), restorePurchases: log('restore'), requestPurchase: log('buy', { purchaseState: 'purchased' }), ...more };
  return { calls, ...shopOf(iap as unknown as Parameters<typeof shopOf>[0], 'com.acme', store) };
}
const offer = (seats: number): Offer => ({ seats, price: '', id: `com.acme.seats.${seats}` });
const apple = (seats: number, name?: string) => ({ id: '7', originalTransactionIdentifierIOS: '1', productId: `com.acme.seats.${seats}`, appAccountToken: name?.toUpperCase(), purchaseState: 'purchased' });
const google = (seats: number, name = 'us', more = {}) => ({ id: 'GPA.1', purchaseToken: 'token', productId: `com.acme.seats.${seats}`, obfuscatedAccountIdAndroid: name,
  purchaseState: 'purchased', isAcknowledgedAndroid: true, ...more });
const failing = (code: string) => ({ requestPurchase: async () => { throw Object.assign(new Error('The store says no.'), { code }); } });

test('the app offers the numbers of seats that the store sells', async () => {
  let answers = 0;
  const store = shop('apple', [], { fetchProducts: async ({ skus, type }: { skus: string[]; type: string }) => {
    assert.deepEqual([type, skus.length, skus[0], skus[99]], ['subs', 100, 'com.acme.seats.1', 'com.acme.seats.100']);
    if (!answers++) throw new Error('Offline.');
    return (answers < 3 ? [] : [10, 2, 1]).map((seats) => ({ id: `com.acme.seats.${seats}`, displayPrice: `€${seats},00` }));
  } });
  await assert.rejects(store.offers(), /Offline/); // The next question asks the store again.
  assert.deepEqual(await store.offers(), []); // So does this one.
  const offers = [1, 2, 10].map((seats) => ({ id: `com.acme.seats.${seats}`, price: `€${seats},00`, seats }));
  assert.deepEqual(await store.offers(), offers);
  assert.deepEqual(await store.offers(), offers);
  assert.equal(answers, 3);
});

test('a purchase in the App Store keeps its first ID, and the app closes it', async () => {
  const held = apple(3, 'us'), store = shop('apple', [held]), [one] = await store.open();
  assert.deepEqual([one.id, one.name, one.seats, one.product], ['1', 'us', 3, 'com.acme.seats.3']);
  assert.equal(store.calls.finish, undefined);
  await one.done!();
  assert.deepEqual(store.calls.finish, [{ purchase: held }]);
  assert.deepEqual((await store.live()).map(({ id }) => id), ['1']);
});

test('a purchase in Google Play is its token, and the server confirms it', async () => {
  const store = shop('google', [google(3), google(5, 'us', { purchaseToken: 'new', isAcknowledgedAndroid: false }), google(1, 'us', { purchaseToken: 'slow', isAcknowledgedAndroid: false, purchaseState: 'pending' })]);
  assert.deepEqual((await store.open()).map(({ id, done }) => [id, done]), [['new', undefined], ['slow', undefined]]);
  assert.deepEqual((await store.live()).map(({ id }) => id), ['token', 'new']);
});

test('a purchase names its company, and at Google it takes the place of the one before', async () => {
  const bought = async (store: Phone, seats: number, ...held: object[]) => {
    const { buy, calls } = shop(store, held);
    assert.equal(await buy(offer(seats), 'us'), 'paid');
    return (calls.buy[0] as { type: string; request: { apple: object; google: object } }).request;
  };
  assert.deepEqual((await bought('apple', 5, apple(3, 'us'))).apple, { sku: 'com.acme.seats.5', appAccountToken: 'us' });
  const first = { skus: ['com.acme.seats.3'], obfuscatedAccountId: 'us' };
  assert.deepEqual((await bought('google', 3)).google, first);
  const change = (seats: number, replacementMode: string) => ({ skus: [`com.acme.seats.${seats}`], obfuscatedAccountId: 'us', purchaseToken: 'token',
    subscriptionProductReplacementParams: { oldProductId: 'com.acme.seats.3', replacementMode } });
  assert.deepEqual((await bought('google', 5, google(3))).google, change(5, 'charge-prorated-price'));
  assert.deepEqual((await bought('google', 2, google(3))).google, change(2, 'deferred'));
  assert.deepEqual((await bought('google', 3, google(3))).google, change(3, 'without-proration'));
});

test('one store account pays for one company', async () => {
  for (const [store, one, words] of [['apple', apple(3, 'them'), /This Apple Account already pays/], ['google', google(3, 'them'), /This Google account already pays/]] as const) {
    const { buy, calls } = shop(store, [one]);
    await assert.rejects(buy(offer(3), 'us'), words);
    assert.equal(calls.buy, undefined);
  }
});

test('a purchase that waits at Google Play is not made a second time', async () => {
  const { buy, calls } = shop('google', [google(3, 'us', { purchaseState: 'pending' })]);
  assert.equal(await buy(offer(5), 'us'), 'waits');
  assert.equal(calls.buy, undefined);
});

test('the app knows how a purchase ended', async () => {
  const end = (more: object) => shop('apple', [], more).buy(offer(3), 'us');
  assert.equal(await end(failing('user-cancelled')), 'closed');
  assert.equal(await end(failing('deferred-payment')), 'waits');
  assert.equal(await end({ requestPurchase: async () => [{ purchaseState: 'pending' }] }), 'waits');
  assert.equal(await end({ requestPurchase: async () => [] }), 'paid'); // Fewer seats from the next month on: Google can say nothing more.
  await assert.rejects(end(failing('iap-not-available')), /Purchases are turned off on this device\./);
  await assert.rejects(end(failing('network-error')), /The purchase did not go through\. Try again\./);
});

test('the iPhone build locks the Swift package that this expo-iap takes', async () => {
  const need = createRequire(import.meta.url), folder = await mkdtemp(join(tmpdir(), 'coconuts-lock-'));
  try {
    const app = need('../plugins/purchases.js')({ name: 'Acme', slug: 'acme' });
    await app.mods.ios.dangerous({ ...app, modResults: {}, modRequest: { platformProjectRoot: folder, projectName: 'Acme', nextMod: (config: object) => config } });
    const lock = JSON.parse(await readFile(join(folder, 'Acme.xcworkspace/xcshareddata/swiftpm/Package.resolved'), 'utf8'));
    assert.deepEqual(lock.pins.map((pin: { identity: string; state: { version: string } }) => [pin.identity, pin.state.version]), [['openiap', need('expo-iap/openiap-versions.json').apple]]);
  } finally { await rm(folder, { recursive: true }); }
});
