import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { onHomeScreen, type Bento } from './data';
import { direct, Mac, pairDevice, pairLink, RELAY, signedPairing, startCompany, type Pairing } from './mac';
import { boxOf, fromBase32, newBox, openBox, type Box, type Setup } from './tunnel';

const web = Platform.OS === 'web';

export const keep = async (key: string, value: string | null): Promise<void> => {
  if (web) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } else if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
};

export const kept = async (key: string): Promise<string | null> => (web ? localStorage.getItem(key) : SecureStore.getItemAsync(key));

// A synchronous update prevents an old read from restoring the key after unpairing.
export const setBackgroundAccess = (key: string, enabled: boolean): void => {
  const value = SecureStore.getItem(key);
  if (value) SecureStore.setItem(key, value, {
    keychainAccessible: enabled ? SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY : SecureStore.WHEN_UNLOCKED,
  });
};

export const SAVED = 'coconuts.pairing';
const PENDING = 'coconuts.code';
type Pending = { relay: string; code: string; token: string; expires: number; legacy: boolean };
export type Message = { url: string; expires: number; legacy: boolean };

async function stored<T>(key: string): Promise<T | null> {
  const text = await kept(key);
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

const boxRequest = (box: Box, method: string, signal?: AbortSignal, wait = false) =>
  fetch(RELAY + '/v1/rendezvous/' + box.id + (wait ? '?wait=25' : ''), {
    method, signal, headers: { Authorization: 'Bearer ' + box.token },
  });

async function pending() {
  const saved = await stored<Pending>(PENDING);
  if (saved && saved.relay === RELAY && pairLink(saved.code) && /^[a-f0-9]{64}$/.test(saved.token)
      && Number.isInteger(saved.expires) && saved.expires * 1000 > Date.now()) {
    return { box: boxOf(fromBase32(saved.code)!, saved.token), expires: saved.expires, legacy: saved.legacy };
  }
}

export async function forgetCode(code?: string) {
  const saved = await pending();
  if (code && saved?.box.code !== code) return;
  await keep(PENDING, null);
  if (saved) void boxRequest(saved.box, 'DELETE').catch(() => undefined);
}

async function phoneCode(signal: AbortSignal) {
  const saved = await pending();
  if (saved) return { ...saved, check: true };
  const box = newBox(), start = Math.floor(Date.now() / 1000);
  const made = await boxRequest(box, 'PUT', signal);
  if (!made.ok) throw new Error('Coconuts could not make a code. Trying again…');
  const deadline = Number(made.headers.get('X-Coconuts-Expires'));
  const expires = deadline || start + 600, legacy = !deadline;
  if (expires <= start) throw new Error('Check the date and time on this device.');
  if (!signal.aborted) await keep(PENDING, JSON.stringify({ relay: RELAY, code: box.code, token: box.token, expires, legacy }));
  return { box, expires, legacy, check: false };
}

export async function waitForMac(signal: AbortSignal, show: (message: Message) => void): Promise<Setup | null> {
  const { box, expires, legacy, check } = web && navigator.locks
    ? await navigator.locks.request(PENDING, { signal }, () => phoneCode(signal)) : await phoneCode(signal);
  const message = { url: pairLink(box.code), expires, legacy };
  let wait = !check;
  if (wait && !signal.aborted) show(message);
  while (!signal.aborted && Date.now() < expires * 1000) {
    const timeout = Math.min(wait ? 30000 : 5000, expires * 1000 - Date.now());
    let timer: ReturnType<typeof setTimeout>;
    const got = await Promise.race([
      boxRequest(box, 'GET', signal, wait).catch(() => null),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeout); }),
    ]).finally(() => clearTimeout(timer));
    if (signal.aborted || Date.now() >= expires * 1000 || got?.status === 404 || got?.status === 401) break;
    if (got?.status !== 200) {
      if (!wait) show(message);
      if (got?.status !== 204) throw new Error('Coconuts could not check the code. Trying again…');
      wait = true;
      continue;
    }
    const setup = await openBox(box, new Uint8Array(await got.arrayBuffer()));
    if (setup && setup.expires * 1000 > Date.now()) return setup;
    break;
  }
  if (!signal.aborted) await forgetCode(box.code);
  return null;
}

export const savedMac = async (): Promise<Mac | null> => {
  if (direct) return new Mac(null);
  const saved = await stored<Pairing>(SAVED);
  return saved ? new Mac(saved) : null;
};

export const allowWidgetRefresh = (enabled: boolean) => setBackgroundAccess(SAVED, enabled);

// What the app last read of the widgets on the Home Screen. A tap on one opens this copy, and the next read replaces it.
const COPY = 'coconuts.home';
let copied = '';
export const keepCopy = async (bento: Bento, choices: { id: string }[]): Promise<void> => {
  const sessions = onHomeScreen(bento.sessions, choices).map((s) => ({ ...s, data: undefined })); // The app shows no raw data.
  const text = JSON.stringify({ ...bento, people: [], sessions });
  if (text === copied) return;
  await keep(COPY, sessions.length ? text : null);
  copied = text;
};
export const keptCopy = (): Promise<Bento | null> => stored<Bento>(COPY);

export const forgetCopy = (): Promise<void> => {
  copied = '';
  return keep(COPY, null);
};

export const forget = async (): Promise<void> => {
  await forgetCopy();
  await keep(SAVED, null);
};

const opened = async (pairing: Pairing): Promise<Mac> => {
  await keep(SAVED, JSON.stringify(pairing));
  await forgetCode().catch(() => undefined);
  return new Mac(pairing);
};

// The secret of a sign-in that the phone app began (lib/hosted). The link at the end pairs only with it.
export const SIGNED = 'coconuts.signin';

export const pair = async (setup: Setup, device: string): Promise<Mac> => {
  const mac = await opened(await pairDevice(setup, device, undefined, undefined, await kept(SIGNED).catch(() => null)));
  await keep(SIGNED, null).catch(() => undefined);
  return mac;
};

export const enter = async (account: string, device: string): Promise<Mac> => opened(await signedPairing(account, device));

export const start = async (company: string, member: string, device: string): Promise<Mac> =>
  opened(await startCompany(company, member, device));
