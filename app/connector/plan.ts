import { Refused } from './access';

// The plan of a server that sells one: a company pays each month for its people. A store has the money and the
// memberships, and the company asks it what is paid. A server without `checkout_url` in the company file sells none.
declare const PLAN: { price: string; checkout: string } | null;

// One membership at the store. `ticket`: the company that its checkout named. `product` stays with it, because the plan
// can move to another product. `until`: the payer cancelled it, and the paid time ends then.
export interface Purchase { ticket: string; product: string; subscription: string; seats: number; until?: number }
interface Answer {
  success: boolean;
  sale?: { product_id: string; product_permalink: string; subscription_id?: string; license_key?: string; url_params?: Record<string, string> };
  purchase?: { quantity: number; subscription_ended_at?: string | null; subscription_failed_at?: string | null; subscription_cancelled_at?: string | null };
}

export const price = () => PLAN?.price;
export const renews = (one: Purchase) => !!one.seats && !one.until;
const shop = () => new URL(PLAN!.checkout);

async function ask(path: string, init: RequestInit) {
  const response = await fetch(`${shop().origin}/api/v2/${path}`, { ...init, signal: AbortSignal.timeout(5000) });
  const answer = await response.json() as Answer;
  // A key that is off is a 404 with a clear answer. Another error says nothing about what is paid.
  if (!(response.ok || response.status === 404) || typeof answer.success !== 'boolean') throw new Error(`The store answered ${response.status}.`);
  return answer;
}

// The purchase of one sale for a route. A buyer can change the address of the checkout, so the ticket is what the buyer says.
export async function bought(sale: string, route: string, token: string): Promise<Record<string, Purchase>> {
  const { sale: made } = await ask('sales/' + encodeURIComponent(sale), { headers: { Authorization: 'Bearer ' + token } });
  if (!made) throw new Error('The store has no such sale now.');
  const ticket = made.url_params?.company;
  if (!ticket?.startsWith(route + '.') || made.product_permalink !== shop().searchParams.get('product') || !made.license_key || !made.subscription_id)
    throw new Refused('This purchase is not of this company.', 404);
  return { [made.license_key]: { ticket, product: made.product_id, subscription: made.subscription_id, seats: 0 } };
}

// What the store says of a purchase now: the payer changes the seats and cancels there. A refund alone ends nothing.
export async function paid(license: string, { ticket, product, subscription }: Purchase): Promise<Purchase> {
  const { success, purchase } = await ask('licenses/verify', { method: 'POST',
    body: new URLSearchParams({ product_id: product, license_key: license, increment_uses_count: 'false' }) });
  const end = Date.parse(purchase?.subscription_cancelled_at ?? ''); // The end of the paid time.
  if (!success || !purchase || purchase.subscription_ended_at || purchase.subscription_failed_at || end <= Date.now()) return { ticket, product, subscription, seats: 0 };
  return { ticket, product, subscription, seats: purchase.quantity, ...(end && { until: end }) };
}

// The way of the payer to the store: to the membership of the company, or to the checkout with a seat for each person.
export function links(ticket: string, people: number, live?: Purchase) {
  const buy = shop();
  if (live) return { manage: `${buy.origin}/subscriptions/${encodeURIComponent(live.subscription)}/manage` };
  buy.searchParams.set('quantity', String(people));
  buy.searchParams.set('company', ticket);
  return { buy: buy.href };
}
