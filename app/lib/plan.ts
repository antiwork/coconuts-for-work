// What a company pays for its people, in words. A server that sells no plan gives the app no price, and then the app
// asks for nothing and says nothing.
import type { Mac } from './mac';

export interface Plan { price: string; people: number; seats: number; until?: number; buy?: string; manage?: string; payer?: boolean }
export interface Words { title: string; line?: string; act?: string; quiet?: boolean }
export const PRICE = process.env.EXPO_PUBLIC_COCONUTS_PRICE ?? '';

const persons = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

// Only a plain dollar price can be multiplied. Any other price stays as the deployment wrote it.
function total(price: string, count: number) {
  if (!/^\$\d+(\.\d{2})?$/.test(price)) return '';
  const sum = Math.round(Number(price.slice(1)) * 100) * count / 100;
  return '$' + sum.toLocaleString('en-US', { minimumFractionDigits: sum % 1 ? 2 : 0 });
}

// `null`: the server sells no plan.
export const readPlan = (mac: Mac): Promise<Plan | null> => !PRICE ? Promise.resolve(null)
  : mac.get<Plan>('/v1/plan').catch((error) => { if (error.status === 404) return null; throw error; });

// A payment that the server does not have yet. It outlives the panel, so a panel that opens again does not ask to pay again.
export const paid = new WeakMap<Mac, { sale: string; at: number }>();
export const waiting = (mac: Mac): Words | undefined => {
  const at = paid.get(mac)?.at;
  if (!at) return;
  return Date.now() - at < 60_000 ? { title: 'Paid. Adding your seats…', line: 'This can take a minute.' }
    : { title: 'Paid. Your seats are on their way.', line: 'They show here soon. Do not pay again.' };
};

// What the People panel opens with: the plan, or `null` for a payment that waits. A plan that came later would push
// "Copy link" away from under the pointer, so a slow answer shows only when the panel opens again.
export const opening = (mac: Mac): Promise<Plan | null | undefined> => paid.has(mac) ? Promise.resolve(null)
  : Promise.race([readPlan(mac).then((plan) => plan ?? undefined).catch(() => undefined), new Promise<undefined>((done) => setTimeout(done, 3000, undefined))]);

// What the person who can pay sees, and the one thing to do about it. A phone may not lead to a payment outside its own
// store, so it says only what is paid.
export function said({ price, people, seats, until, buy, manage }: Plan, web: boolean): Words | undefined {
  const sum = total(price, people), short = people - seats;
  if (!seats) return !web || !buy ? undefined : { title: `${price} a month for each person`, act: `Pay for ${people} ${people === 1 ? 'Person' : 'People'}`,
    line: `${persons(people)} now${sum ? `: ${sum} a month, plus tax where it applies.` : '. Tax is added where it applies.'}` };
  const title = until ? `Paid for ${persons(seats)} until ${day(until)}` : short > 0 ? `Paid for ${seats} of ${persons(people)}` : `Paid for ${persons(seats)}`;
  if (!web || !manage) return { title };
  if (until) return { title, line: 'It is cancelled and does not renew.', act: 'Restart' };
  if (short > 0) return { title, line: `Set the seats to ${people} on the page that opens. You see today’s charge there before you pay.`, act: `Add ${short} ${short === 1 ? 'Seat' : 'Seats'}` };
  return { title, ...(short < 0 && { line: `${persons(people)} now.` }), act: 'Change Seats or Cancel', quiet: true };
}

// Said before the last device leaves: the company goes, and its membership at the store does not. The first person gets the
// page of the store also when another person paid. That page sends its link only to the payer.
export function stillPaid(plan: Plan | null, web: boolean): { note: string; manage?: string } {
  if (!plan?.seats || plan.until) return { note: '' };
  if (!web || !plan.manage) return { note: 'The membership goes on until the payer cancels it.' };
  return { manage: plan.manage, note: plan.payer ? 'You still pay for the membership until you cancel it. Cancel it first.'
    : 'The membership goes on until the person who paid cancels it. If that was you, cancel it first.' };
}
