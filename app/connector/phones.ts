import { publicKeyOf, sha256 } from '../lib/crypto';
import { RELAY } from '../lib/mac';
import { sealNotification } from '../lib/push-envelope';
import { fromBase64Url, toHex, utf8 } from '../lib/tunnel';
import { Refused } from './access';

// The message that tells a phone to refresh its Home Screen. A Mac service installed before it was retired sends the same one.
export interface Relay { fetch(request: Request): Promise<Response> }
interface Route { route_id: string; send_token: string; public_key: string }
export interface Phone { token: string; environment: 'fcm' | 'development' | 'production'; widgets: boolean; relay: Route }
// `due` is when the phone hears of a change, and `after` when it can hear of the next one.
export interface Pending { due?: number; tries?: number; after?: number }

const second = 1000, SETTLE = second, LIFETIME = 300, TRIES = 2;

export const setup = async (id: string, sender: string) => ({ configured: true, relay_url: RELAY, fcm: true, device_id: id,
  sender_public_key: btoa(String.fromCharCode(...await publicKeyOf(fromBase64Url(sender)!))) });

export function phone(body: Record<string, unknown>): Phone {
  const { token, environment, enabled, widgets = false, relay } = body, route = relay as Route | undefined, fcm = environment === 'fcm';
  if (typeof token !== 'string' || !(fcm ? /^[!-~]{32,1024}$/ : /^(?:[0-9a-f]{2}){16,256}$/i).test(token) || !['fcm', 'development', 'production'].includes(String(environment))
    || enabled !== true || typeof widgets !== 'boolean') throw new Refused('Supply the token of the phone, its environment and a notification preference.');
  if (!route || Object.keys(route).sort().join() !== 'public_key,route_id,send_token' || ![route.route_id, route.send_token].every((one) => /^[a-f0-9]{64}$/.test(one))
    || !/^[A-Za-z0-9+/]{43}=$/.test(route.public_key)) throw new Refused('Register this phone with Coconuts notifications first.');
  return { token: fcm ? token : token.toLowerCase(), environment: environment as Phone['environment'], widgets, relay: route };
}

export const soon = ({ due, after = 0 }: Pending) => due ?? Math.max(Date.now() + SETTLE, after);

async function send(relay: Relay, { relay: route }: Phone, id: string, sender: string) {
  const notification = crypto.randomUUID(), expires = Math.floor(Date.now() / second) + LIFETIME;
  try {
    const envelope = await sealNotification({ coconut: { version: 1, device_id: id, kind: 'widgets' } }, route.public_key, fromBase64Url(sender)!, notification, expires);
    const response = await relay.fetch(new Request(`${RELAY}/v1/routes/${route.route_id}/send`, { method: 'POST', signal: AbortSignal.timeout(15 * second),
      headers: { Authorization: 'Bearer ' + route.send_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope, id: notification, collapse_id: toHex(sha256(utf8(id + ':widgets'))), expires, widgets: true }) }));
    const { status, reason } = response.ok ? await response.json() as { status: number; reason: string } : { status: response.status, reason: '' };
    return { status, reason };
  } catch { return { status: 0, reason: '' }; }
}

// What the phone waits for after one message. Nothing: the relay does not know this phone any more.
export async function notify(relay: Relay, to: Phone, id: string, sender: string, tries = 0): Promise<Pending | null> {
  const { status, reason } = await send(relay, to, id, sender);
  if ([401, 410].includes(status) || (status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic'].includes(reason))) return null;
  if (status === 200) return { after: Date.now() + (to.environment === 'fcm' ? 15 : 1200) * second };
  return [0, 403, 429, 500, 503].includes(status) && tries < TRIES ? { due: Date.now() + 30 * 2 ** tries * second, tries: tries + 1 } : {};
}
