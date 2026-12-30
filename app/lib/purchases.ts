// The store of a phone, the App Store or Google Play. It sells a month of seats, with one product for each number of them:
// `<app>.seats.<number>`. Whatever differs between the two stores is here.
import type * as Iap from 'expo-iap';
import type { Purchase, PurchaseAndroid, PurchaseIOS } from 'expo-iap';

export type Phone = 'apple' | 'google';
// `price`: a month of that many seats, in the words of the store.
export interface Offer { seats: number; price: string; id: string }
// What the store account of this phone bought. `name`: the company that it is for. `done` tells the store that the server
// has it. Until then the store keeps the purchase open.
export interface Bought { id: string; product: string; seats: number; name?: string; done?: () => Promise<void> }
export type Shop = ReturnType<typeof shopOf>;

const MOST = 100; // The most people of a company.
const seatsOf = (product: string) => Number(product.split('.seats.')[1]);

export function shopOf(iap: typeof Iap, app: string, store: Phone) {
  const apple = store === 'apple', account = apple ? 'Apple Account' : 'Google account';
  let ready: Promise<unknown> | undefined, listed: Promise<Offer[]> | undefined;
  const connect = () => ready ??= iap.initConnection().catch((error) => { ready = undefined; throw error; });
  const read = (one: Purchase): Bought => ({ product: one.productId, seats: seatsOf(one.productId),
    // One subscription keeps its first ID at Apple. At Google it has a new token after each change.
    ...(apple ? { id: (one as PurchaseIOS).originalTransactionIdentifierIOS ?? one.id, name: (one as PurchaseIOS).appAccountToken?.toLowerCase(),
        done: () => iap.finishTransaction({ purchase: one }) }
      : { id: one.purchaseToken!, name: (one as PurchaseAndroid).obfuscatedAccountIdAndroid ?? undefined }) });
  const all = () => connect().then(() => iap.getAvailablePurchases());
  const bought = (list: Purchase[]) => list.filter((one) => one.purchaseState === 'purchased').map(read);
  const live = () => all().then(bought);

  return {
    store, live,
    // What the server may not have yet. It confirms a purchase of Google Play itself.
    open: async (): Promise<Bought[]> => apple ? (await connect().then(() => iap.getPendingTransactionsIOS())).map(read)
      : (await all()).filter((one) => !(one as PurchaseAndroid).isAcknowledgedAndroid).map(read),
    // A deployment can sell fewer numbers, so this asks for each and takes what the store has.
    offers: () => listed ??= connect().then(() => iap.fetchProducts({ type: 'subs', skus: Array.from({ length: MOST }, (_, at) => `${app}.seats.${at + 1}`) }))
      .then((found) => {
        if (!found?.length) listed = undefined; // The App Store also says this when it cannot answer yet.
        return (found ?? []).map(({ id, displayPrice }) => ({ id, price: displayPrice, seats: seatsOf(id) })).sort((a, b) => a.seats - b.seats);
      })
      .catch((error) => { listed = undefined; throw error; }),
    // `closed`: the person closed the sheet of the store. `waits`: a parent or a bank must say yes first.
    async buy({ id, seats }: Offer, name: string): Promise<'paid' | 'waits' | 'closed'> {
      const list = await all(), [now, ...more] = bought(list);
      if (list.some((one) => one.purchaseState === 'pending')) return 'waits'; // Only Google Play lists it. A second one could be paid too.
      // Apple would move the membership to this company, and Google would sell a second one.
      if ([now, ...more].some((one) => one?.name && one.name !== name)) throw new Error(`This ${account} already pays for another company. One account can pay for one company.`);
      try {
        const made = await iap.requestPurchase({ type: 'subs', request: { apple: { sku: id, appAccountToken: name }, google: { skus: [id], obfuscatedAccountId: name,
          // The same number takes back a smaller one that waits. Google refuses "deferred" from a product to itself.
          ...(now && { purchaseToken: now.id, subscriptionProductReplacementParams: { oldProductId: now.product,
            replacementMode: seats > now.seats ? 'charge-prorated-price' : seats < now.seats ? 'deferred' : 'without-proration' } }) } } });
        return [made].flat()[0]?.purchaseState === 'pending' ? 'waits' : 'paid';
      } catch (error) {
        const { code } = error as { code?: string };
        if (code === 'user-cancelled') return 'closed';
        if (code === 'deferred-payment' || code === 'pending') return 'waits';
        throw new Error(code === 'iap-not-available' ? 'Purchases are turned off on this device.' : 'The purchase did not go through. Try again.');
      }
    },
    restore: () => connect().then(() => iap.restorePurchases()).then(live),
    manage: (product?: string) => connect().then(() => iap.deepLinkToSubscriptions({ skuAndroid: product, packageNameAndroid: app })),
  };
}
