import { concat, random } from '../lib/crypto';
import { fromBase64Url, fromHex, toBase64Url, toHex } from '../lib/tunnel';
import { issuer, Refused, type Vault } from './access';
import type { Browser } from './pictures';

// The chat that gets pictures of the widgets of a person. The bot of the deployment sends them with Telegram. It reads
// nothing in a chat but the link that chooses it.

export interface Bot { TELEGRAM_BOT_TOKEN?: string; TELEGRAM_API?: string; BROWSER?: Browser }
// `times` are on the clock of `zone`. `code`: the hash of the link that chooses the chat, which works until `until`.
// `next`: when the pictures go out. `tries`: how often the company began to send them since the last regular time.
// `problem`: why the last ones did not go out.
export interface Chat { times: string[]; zone: string; id?: number; title?: string; code?: string; until?: number; next?: number; tries?: number; problem?: string }

const minute = 60_000, hour = 60 * minute, day = 24 * hour;
const MOST = 24; // Times of one day.

export function timesOf(given: unknown) {
  if (!Array.isArray(given) || given.length > MOST || !given.every((one) => typeof one === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(one)))
    throw new Refused(`Give times as a list of at most ${MOST} times, for example ["09:00", "17:30"].`);
  return [...new Set(given as string[])].sort();
}

export function zoneOf(given: unknown) {
  if (typeof given === 'string' && given.length <= 64) try { wallClock(given); return given; } catch { /* No clock has this name. */ }
  throw new Refused('Give time_zone as a name, for example America/New_York.');
}

// What the clocks of a time zone show, as if that was the time in UTC.
export const wallClock = (zone: string) => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  return (at: number) => {
    const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  };
};

// The next of the times of a chat. A time that the clocks skip in spring comes an hour early, and one that they show
// twice in autumn comes once.
export function nextOf({ times, zone }: Pick<Chat, 'times' | 'zone'>, after = Date.now()) {
  const wall = wallClock(zone), today = wall(after) - wall(after) % day;
  return Math.min(...[0, 1, 2].flatMap((days) => times.map((time) => {
    const [hours, minutes] = time.split(':').map(Number), shown = today + days * day + hours * hour + minutes * minute;
    const near = shown - (wall(shown) - shown);
    return shown - (wall(near) - near);
  })).filter((at) => at > after));
}

// The company tries three times, with a `wait` between, and then at the next of the times.
export const retry = (chat: Chat, tries: number, wait = 5 * minute) => Object.assign(chat, { tries, next: Math.min(nextOf(chat), tries < 3 ? Date.now() + wait : Infinity) });

// Telegram keeps what it gets, so mail addresses and account numbers stay out of the pictures, as far as this finds them.
// In a page they can be anywhere, also in a style. An image, a layer and the decimals of a drawing have long numbers too.
const hidden = (words: string) => words.split(/(base64,[\w+/=]+|z-index: ?\d+)/i).map((part, i) => i % 2 ? part
  : part.replace(/(?<![\w.%+-])[\w.%+-]+@[a-z\d-]+(\.[a-z\d-]+)+/gi, '[hidden]').replace(/\b(acct_\w+|[A-Z]{1,3}\d{6,}|(?<!\d\.)\d{9,})\b/g, '[hidden]')).join('');
export const masked = <T>(widgets: T): T => JSON.parse(JSON.stringify(widgets), (_, value) => typeof value === 'string' ? hidden(value) : value);

export const hook = (vault: Vault) => '/webhook/telegram/' + vault.proof('telegram', 'webhook'); // Only Telegram knows this path.

// `code`: why Telegram refused, so that the chat has nothing. `moved`: the new ID of a group.
export class Unsent extends Error { constructor(message: string, readonly code = 0, readonly moved?: number) { super(message); } }

export async function ask<T>(env: Bot, method: string, body: object = {}): Promise<T> {
  const form = body instanceof FormData;
  // The address has the token of the bot, so nobody gets the words of a call that failed.
  const { ok, result, error_code, description, parameters } = await fetch(`${env.TELEGRAM_API ?? 'https://api.telegram.org'}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', signal: AbortSignal.timeout(form ? minute : 8000), ...(form ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).then((answer) => answer.json()).catch(() => ({})) as Record<string, any>;
  if (!ok) throw new Unsent(error_code ? `Telegram did not take the pictures: ${description}` : 'Telegram did not answer, so the pictures may not have arrived.', error_code, parameters?.migrate_to_chat_id);
  return result;
}

// The name of the bot. From then on Telegram gives the start links to this server.
export async function bot(env: Bot, vault: Vault) {
  const url = issuer + hook(vault);
  try {
    const [{ username }, now] = await Promise.all([ask<{ username: string }>(env, 'getMe'), ask<{ url: string }>(env, 'getWebhookInfo')]);
    if (now.url !== url) await ask(env, 'setWebhook', { url, allowed_updates: ['message'] });
    return username;
  } catch { throw new Refused('The Telegram bot of this server does not answer. Try again in a minute.', 503); }
}

// A start link has room for 64 characters: the company, and 128 bits that nobody can guess.
export const startCode = (route: string) => toBase64Url(concat(fromHex(route)!, random(16)));
export const routeOf = (code: string) => toHex(fromBase64Url(code)!.slice(0, 32));

// One album has room for 10 pictures.
export async function send(env: Bot, id: number, pictures: ArrayBuffer[], caption: string) {
  for (let first = 0; first < pictures.length; first += 10) {
    const part = pictures.slice(first, first + 10), album = part.length > 1, words = first ? {} : { caption }, form = new FormData();
    const fields = album ? { media: JSON.stringify(part.map((_, i) => ({ type: 'photo', media: `attach://photo${i}`, ...(!i && words) }))) } : words;
    for (const [name, value] of Object.entries({ chat_id: String(id), ...fields })) form.set(name, value);
    part.forEach((picture, i) => form.set(album ? `photo${i}` : 'photo', new Blob([picture], { type: 'image/png' }), 'widgets.png'));
    await ask(env, album ? 'sendMediaGroup' : 'sendPhoto', form).catch((error) => { throw first ? new Unsent(`Telegram took only the first ${first} pictures.`) : error; });
  }
}
