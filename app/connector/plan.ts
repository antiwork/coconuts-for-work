import { sha256 } from '../lib/crypto';
import { toHex, utf8 } from '../lib/tunnel';
import { matches, Refused } from './access';
import { apple, google } from './stores';

// The plan of a server that sells one: a company pays each month for its people. A store has the money and the
// memberships, and the company asks it what is paid. A server without `checkout_url` in the company file sells none.
// The app of a phone sells the same plan in its store. `app`: its ID in both. `free`: after so many days of a company, a
// new person needs a free seat. Without it nobody does.
declare const PLAN: { price: string; checkout: string; app?: string; free?: number | null } | null;

// Secrets of the server. A phone store sells only with its key.
export interface Keys { CHECKOUT_TOKEN?: string; APPLE_STORE_KEY?: string; GOOGLE_STORE_KEY?: string }
type Phones = 'apple' | 'google';

// One membership at a store. `ticket`: the company that its checkout named. `payer`: the person who paid it in the app of
// the company. `product`: what a phone store sold. `until`: the payer cancelled it, and the paid time ends then. `next`:
// from then on it has another number of seats. `held`: no seat is paid, but the store still tries to take the money.
// `ask`: the company of this membership is gone, so no app asks the store about it, and the server does it at this time.
export interface Purchase {
  store?: Phones; ticket: string; payer?: string; product?: string; subscription: string; seats: number;
  until?: number; next?: { seats: number; at: number }; held?: boolean; ask?: number;
}
interface Answer {
  success: boolean;
  sale?: { product_permalink: string; subscription_id?: string; url_params?: Record<string, string> | null };
  subscriber?: { quantity: number; ended_at?: string | null; failed_at?: string | null; cancelled_at?: string | null;
    scheduled_change?: { quantity: number; effective_as_of: string } | null };
  manage_session?: { url: string };
}

export const NOT_OURS = 'This purchase is not of this company.';
export const price = () => PLAN?.price;
export const freeDays = () => PLAN?.free ?? undefined;
export const lasts = (one: Purchase) => !!(one.seats || one.held); // Paid, or the store still tries to take the money.
const shop = () => new URL(PLAN!.checkout);

async function ask(path: string, { CHECKOUT_TOKEN }: Keys, method = 'GET') {
  const response = await fetch(`${shop().origin}/api/v2/${path}`, { method, headers: { Authorization: 'Bearer ' + CHECKOUT_TOKEN }, signal: AbortSignal.timeout(5000) });
  const answer = await response.json() as Answer;
  // What the store does not have is a clear answer. An error says nothing about what is paid.
  if (!(response.ok || response.status === 404) || typeof answer.success !== 'boolean') throw new Error(`The store answered ${response.status}.`);
  return answer;
}

// The purchase of one sale for a route. A buyer can change the address of the checkout, so the ticket is what the buyer says.
// `sender`: the person whose app sends the sale. They paid when the checkout names them too: a link can go to somebody else
// who pays, and a receipt names the sale to its readers.
export async function bought(sale: string, route: string, keys: Keys, sender: string | false): Promise<Record<string, Purchase>> {
  const { sale: made } = await ask('sales/' + encodeURIComponent(sale), keys);
  if (!made) throw new Error('The store has no such sale now.');
  const { company: ticket, payer } = made.url_params ?? {}, subscription = made.subscription_id;
  if (!ticket?.startsWith(route + '.') || made.product_permalink !== shop().searchParams.get('product') || !subscription)
    throw new Refused(NOT_OURS, 404);
  return { [subscription]: { ticket, ...(payer && payer === sender && { payer }), subscription, seats: 0 } };
}

// The phone stores name a company with a UUID, and have one product for each number of seats: `<app>.seats.<number>`.
const uuid = (ticket: string) => toHex(sha256(utf8(ticket))).replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5');
const seats = (product: string) => product.startsWith(PLAN!.app + '.seats.') ? Number(product.slice(PLAN!.app!.length + 7)) || 0 : 0;
const sells = (store: Phones, keys: Keys) => PLAN?.app && (store === 'apple' ? keys.APPLE_STORE_KEY : keys.GOOGLE_STORE_KEY);

export const names = (one: Purchase, ticket: string) => matches(one.ticket, one.store ? uuid(ticket) : ticket);

// A purchase in the app of a phone. It is only a name until `paid` asks its store.
export function taken(store: Phones, id: string, ticket: string, keys: Keys): Record<string, Purchase> {
  if (!sells(store, keys)) throw new Refused(NOT_OURS, 404);
  return { [`${store}:${id}`]: { store, ticket: uuid(ticket), subscription: id, seats: 0 } };
}

// What the store says of a purchase now: the payer changes the seats and cancels there. A refund alone ends nothing.
// Nothing: a phone store has no such purchase, or it is of another company now. `sample`: the company with sample data,
// where the reviewer of a store pays without money.
export async function paid({ store, ticket, payer, product, subscription }: Purchase, keys: Keys, sample: boolean): Promise<Purchase | undefined> {
  if (store) {
    const said = await (store === 'apple' ? apple : google)(PLAN!.app!, subscription, sells(store, keys)!, sample);
    if (!said || (said.ticket ?? (product && ticket)) !== ticket) return; // A payer can start a membership again in the store, without its name.
    await said.confirm?.();
    const { live, held, end, next } = said;
    if (!next && end <= Date.now()) return { store, ticket, product: said.product, subscription, seats: 0 }; // The payer cancelled, and the paid time is over.
    return { store, ticket, product: said.product, subscription, seats: live ? seats(said.product) : 0, ...(held && { held }), ...(!next && { until: end }),
      ...(live && next && next !== said.product && { next: { seats: seats(next), at: end } }) };
  }
  const { subscriber: now } = await ask('subscribers/' + encodeURIComponent(subscription), keys), later = now?.scheduled_change;
  const end = Date.parse(now?.cancelled_at ?? ''); // The end of the paid time.
  if (!now || now.ended_at || now.failed_at || end <= Date.now()) return { ticket, payer, subscription, seats: 0 };
  return { ticket, payer, subscription, seats: now.quantity, ...(end && { until: end }),
    ...(later && later.quantity !== now.quantity && { next: { seats: later.quantity, at: Date.parse(later.effective_as_of) } }) };
}

// The page of the store where the payer changes the membership, open for an hour and without a link by email.
export async function session({ subscription }: Purchase, keys: Keys) {
  const { manage_session: made } = await ask(`subscribers/${encodeURIComponent(subscription)}/manage_session`, keys, 'POST');
  if (!made) throw new Error('The store opens no such page now.');
  return { manage: made.url };
}

// The way of a person to the store: to the membership of the company, or to the checkout with a seat for each person.
// `payer`: it is their own membership. The app of a phone gets the name of the company for a purchase in its store, and
// never beside another membership.
export function links(ticket: string, payer: string, people: number, keys: Keys, live?: Purchase) {
  const buy = shop(), name = uuid(ticket);
  if (live?.store) return { [live.store]: name };
  if (live) return { manage: `${buy.origin}/subscriptions/${encodeURIComponent(live.subscription)}/manage`, ...(live.payer === payer && { payer: true }) };
  buy.searchParams.set('quantity', String(people));
  buy.searchParams.set('company', ticket);
  buy.searchParams.set('payer', payer);
  return { buy: buy.href, ...(sells('apple', keys) && { apple: name }), ...(sells('google', keys) && { google: name }) };
}
