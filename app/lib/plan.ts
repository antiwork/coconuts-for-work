// What a company pays for its people, in words. A server that sells no plan gives the app no price, and then the app
// asks for nothing and says nothing.
import type { Mac } from './mac';
import type { Bought, Offer, Phone, Shop } from './purchases';

// `payer`: this person pays, and opens the page behind `manage` in the app. `store`: the phone store that has the membership.
// `held`: it is not paid, and that store can still charge for it. `next`: fewer seats from then on. `apple`, `google`: the
// name of the company for a purchase there. The store of this phone adds `offers`, and `mine` when its account pays.
// `free`: nobody needs a seat before that time. `full`: nobody new can join now. `waits`: the names of those who tried, and
// `people` counts them too. `want`: the seats that let one more person in, when nobody waits and each seat is used.
export interface Plan {
  price: string; people: number; seats: number; until?: number; buy?: string; manage?: string; payer?: boolean;
  free?: number; full?: boolean; waits?: string[]; want?: number;
  store?: Phone; held?: boolean; next?: { seats: number; at: number }; apple?: string; google?: string; offers?: Offer[]; mine?: Bought;
}
// `seats`: the act is the choice of seats. `more`: the act only adds seats, and a second, quiet one opens the membership.
export interface Words { title: string; line?: string; act?: string; quiet?: boolean; seats?: boolean; more?: string }
export const PRICE = process.env.EXPO_PUBLIC_COCONUTS_PRICE ?? '';
export const FREE = Number(process.env.EXPO_PUBLIC_COCONUTS_FREE); // The free days of a new company, or 0.
export const THERE = { apple: 'the App Store', google: 'Google Play' };
export const ACCOUNT = { apple: 'Apple Account', google: 'Google account' };
const MANAGE = 'Manage Subscription', CHANGE = 'Change Seats or Cancel';

export const persons = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
export const seatsOf = (count: number) => `${count} ${count === 1 ? 'seat' : 'seats'}`;
const areWaiting = (names: string[]) => `${names.length === 1 ? `${names[0]} is` : `${persons(names.length)} are`} waiting`;
// Who is in the company, and who found no free seat.
export const inside = ({ people, waits = [] }: Plan) => `${persons(people - waits.length)} now${waits.length ? `, and ${areWaiting(waits)}` : ''}`;
export const onButton = (words: string) => words.replace(/ [a-z]/, (one) => one.toUpperCase()); // "2 Seats": buttons use title style.
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
// The place in the offers of the fewest seats that are enough, or of the most.
export const enoughAt = (offers: Offer[], count: number) => { const at = offers.findIndex(({ seats }) => seats >= count); return at < 0 ? offers.length - 1 : at; };

// Only a plain dollar price can be multiplied. Any other price stays as the deployment wrote it.
function total(price: string, count: number) {
  if (!/^\$\d+(\.\d{2})?$/.test(price)) return '';
  const sum = Math.round(Number(price.slice(1)) * 100) * count / 100;
  return '$' + sum.toLocaleString('en-US', { minimumFractionDigits: sum % 1 ? 2 : 0 });
}

// A payment that the server does not have yet. It outlives the panel, so a panel that opens again does not ask to pay again.
// `sale`: its number at the checkout. `had`: the seats before this phone bought more just now. `waits`: a parent or a bank
// must say yes first.
export const paid = new WeakMap<Mac, { at: number; sale?: string; had?: number; waits?: boolean }>();
export const waiting = (mac: Mac): Words | undefined => {
  const now = paid.get(mac);
  if (!now) return;
  // The App Store does not tell the app about a no.
  return now.waits ? { title: 'Waiting for approval', line: 'Your seats show here when the payment is approved. If the answer was no, try again.',
      act: 'Try Again', quiet: true, seats: true }
    : Date.now() - now.at < 60_000 ? { title: 'Paid. Adding your seats…', line: 'This can take a minute.' }
    : { title: 'Paid. Your seats are on their way.', line: 'They show here soon. Do not pay again.' };
};

// A purchase that was just made waits until the server has more seats than before: the server of the store can be slow to
// know it. A sale of the checkout waits until the server took it.
const settle = (mac: Mac, seats = 0) => { const now = paid.get(mac); if (!now?.sale && seats > (now?.had ?? -1)) paid.delete(mac); };

// When the panel asks again, in milliseconds. It asks until each person has a seat and no payment waits: the payment can be
// in another tab, and the store can be slow. In the free days there is nothing to pay. No `plan`: there was no answer.
export function askAgain(mac: Mac, plan?: Plan | null) {
  const now = paid.get(mac);
  if (now) return now.waits ? 10_000 : 3000;
  return plan === null || plan && (plan.free || plan.seats >= plan.people && !plan.until) ? undefined : 10_000;
}

// Gives the server each payment that it may not have. A phone app can close before that, or the yes can come later, so
// this also runs each time that the app opens. Nothing: the server took none.
export async function tellServer(mac: Mac, shop?: Shop, bought?: Bought[]): Promise<Plan | undefined> {
  if (!PRICE) return;
  const now = paid.get(mac);
  const open: { body: object; done?: () => Promise<void> }[] = now?.sale ? [{ body: { sale: now.sale }, done: async () => { paid.delete(mac); } }]
    : (bought ?? await shop?.open().catch((error) => { if (now) throw error; return []; }) ?? []).map(({ id, done }) => ({ body: { [shop!.store]: id }, done }));
  let plan: Plan | undefined;
  for (const { body, done } of open) {
    if (!paid.has(mac)) paid.set(mac, { at: Date.now() });
    try {
      plan = await mac.send<Plan>('POST', '/v1/plan', body);
      await done?.();
    } catch (error) {
      if ((error as { status?: number }).status !== 404) throw error; // It is of another company.
    }
  }
  settle(mac, plan?.seats);
  return plan;
}

// `false`: the person closed the sheet of the store. Fewer seats come later, so then nothing waits any more.
export async function buy(mac: Mac, shop: Shop, { seats }: Plan, offer: Offer, name: string): Promise<boolean> {
  const end = await shop.buy(offer, name);
  if (end !== 'closed' && offer.seats > seats) paid.set(mac, { at: Date.now(), had: seats, waits: end === 'waits' });
  else if (end === 'paid') paid.delete(mac);
  return end !== 'closed';
}

// For a person who bought on another phone. `false`: they closed the sheet of the store.
export async function restore(mac: Mac, shop: Shop): Promise<boolean> {
  let bought: Bought[], plan: Plan | undefined;
  try {
    bought = await shop.restore();
    plan = await tellServer(mac, shop, bought);
  } catch (error) {
    if ((error as { code?: string }).code === 'user-cancelled') return false;
    throw new Error('The purchase could not be checked now. Try again later.');
  }
  if (plan) return true;
  const account = `this ${ACCOUNT[shop.store]}`;
  throw new Error(bought.length ? `The purchase of ${account} is for another company.` : `There is no purchase of ${account} to restore.`);
}

// `null`: the server sells no plan.
export async function readPlan(mac: Mac, shop?: Shop): Promise<Plan | null> {
  if (!PRICE) return null;
  const plan = await tellServer(mac, shop) ?? await mac.get<Plan>('/v1/plan').catch((error) => { if (error.status === 404) return null; throw error; });
  settle(mac, plan?.seats); // Another question can have told the server.
  const name = shop && plan?.[shop.store];
  if (!name) return plan;
  return Promise.all([shop.offers(), shop.live()]).then(async ([offers, live]) => {
    const mine = live.find((one) => (one.name ?? name) === name);
    // The App Store can leave a purchase out of the open ones, so the server also hears of one that it does not count.
    return { ...(mine && mine.seats > plan!.seats && await tellServer(mac, shop, [mine]) || plan!), offers, mine };
  }).catch(() => plan); // Without its store, a phone says only what the server knows.
}

// What the People panel opens with: the plan, or `null` for a payment that waits. A plan that came later would push
// "Copy link" away from under the pointer, so a slow answer shows only when the panel opens again.
export const opening = (mac: Mac, shop?: Shop): Promise<Plan | null | undefined> => paid.has(mac) ? Promise.resolve(null)
  : Promise.race([readPlan(mac, shop).then((plan) => plan ?? undefined).catch(() => undefined), new Promise<undefined>((done) => setTimeout(done, 3000, undefined))])
    .then((plan) => plan ?? (paid.has(mac) ? null : undefined));

// What the person who can pay sees, and the one thing to do about it. `here`: the web, or the store of this phone. A phone
// may not lead to a payment outside its own store, so there it says only what is paid.
export function said(plan: Plan, here?: 'web' | Phone): Words | undefined {
  const { price, people, seats, until, buy, manage, payer, store, held, next, offers, mine, free, full, waits, want = people } = plan;
  const web = here === 'web', sum = total(price, want), short = people - seats, enough = offers?.length ? offers[enoughAt(offers, want)] : undefined;
  if (free) return { title: `Free until ${day(free)}`,
    line: `After that, nobody new can join until each person has a seat.${web ? ` A seat is ${price} a month.` : ''} Nobody loses access.` };
  if (!seats && !held) {
    const now = `${inside(plan)}${want > people ? `, and ${seatsOf(want - people)} for the next` : ''}`;
    if (!web) return enough && { title: 'One seat for each person', act: 'Choose Seats', seats: true,
      line: `${now}${enough.seats < want ? '' : `: ${seatsOf(enough.seats)} for ${enough.price} a month`}.` };
    return buy ? { title: `${price} a month for each person`, act: `Pay for ${onButton(full ? seatsOf(want) : persons(people))}`,
      line: `${now}${sum ? `: ${sum} a month, plus tax where it applies.` : '. Tax is added where it applies.'}` } : undefined;
  }
  const title = held ? 'The subscription is not paid now' : until ? `Paid for ${persons(seats)} until ${day(until)}`
    : short > 0 ? `Paid for ${seats} of ${persons(people)}` : `Paid for ${persons(seats)}`;
  const words = (...lines: (string | false | undefined)[]): Words => ({ title, ...(lines.some(Boolean) && { line: lines.filter(Boolean).join(' ') }) });
  const there = store && THERE[store], later = next && `From ${day(next.at)} it is ${seatsOf(next.seats)}.`;
  const soon = next && short <= 0 && people > next.seats && `${persons(people - next.seats)} will have no seat then.`;
  const spare = !next && short <= 0 && (waits ? `${waits.length === 1 ? waits[0] : persons(waits.length)} can sign in now.` : short < 0 && `${persons(people)} now.`);
  const missing = short > 0 ? waits?.length === short ? `${areWaiting(waits)} for a seat.` : `${persons(short)} ${short === 1 ? 'has' : 'have'} no seat yet.`
    : full && (seats === 1 ? 'The seat is used.' : `All ${seats} seats are used.`);
  if (held && (web || store === here)) return { ...words(`See why in ${there}. Your seats show here when it is paid.`), ...(!web && { act: `Open ${there}` }) };
  if (web && store) return until ? words(`It is cancelled. Renew it in ${there}.`)
    : words(full && missing, later, soon, spare, !next && `Bought in ${there}.`, `${missing ? 'Add seats' : next ? 'Change it' : 'Change or cancel it'} in the phone app.`);
  if (web && manage) {
    const link = !payer && 'A new tab opens and emails a link to the person who paid.';
    if (until) return { ...words('It is cancelled and does not renew.', missing, link), act: 'Restart' };
    if (!missing) return { ...words(later, soon, spare, link), act: MANAGE, quiet: true };
    return { act: `Add ${onButton(seatsOf(want - seats))}`, ...(payer ? { ...words(missing, later, soon), more: MANAGE }
      : words(later, link, `They set the seats to ${want} there.`)) };
  }
  if (web || store !== here || !offers) return words(!held && missing, later, store !== here && (held || missing) && 'It can only be changed where it was bought.');
  if (!mine) return words(full && missing, later, `It was bought with another ${ACCOUNT[store!]}. Only that account can change it.`);
  if (until) return { ...words('It is cancelled and does not renew.'), act: 'Renew' };
  if (missing && enough && enough.seats > seats) return { act: `Add ${onButton(seatsOf(enough.seats - seats))}`, seats: true, ...(full && { more: CHANGE }),
    ...words(missing, later, soon, enough.seats > want && `The next size is ${seatsOf(enough.seats)}.`) };
  return { ...words(missing, later, soon, spare), ...(enough ? { act: CHANGE, seats: true } : { act: `Cancel in ${there}` }), quiet: true };
}

// Said before the last device leaves: the company goes, and its membership at the store does not. `mine`: this person can
// cancel it from here, or reach the page of the store. That page sends its link only to the payer.
export function stillPaid({ seats, until, manage, payer, store, held, mine }: Partial<Plan>, here?: 'web' | Phone): { note: string; mine?: boolean } {
  if (held) return { note: `The subscription is not cancelled. ${store === 'apple' ? 'The App Store' : 'Google Play'} can still charge for it.`, mine: store === here };
  if (!seats || until) return { note: until ? 'The subscription is already cancelled.' : '' };
  if (mine || here === 'web' && payer) return { note: 'You still pay for the subscription until you cancel it. Cancel it first.', mine: true };
  return here === 'web' && manage ? { note: 'The subscription goes on until the person who paid cancels it. If that was you, cancel it first.', mine: true }
    : { note: `The subscription goes on until the payer cancels it${here === 'web' && store ? ` in ${THERE[store]}` : ''}.` };
}
