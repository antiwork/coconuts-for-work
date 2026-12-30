import { fromBase64Url, text, toBase64Url, utf8 } from '../lib/tunnel';

// The App Store and Google Play. A server asks them about a purchase in the app `app`, with a key of its operator.

// What a store says of a membership. `ticket`: the name of the company that the app gave to the store. `live`: the month
// is paid. `held`: it is not, and the store still tries to take the money. `end`: the end of the month. `next`: the
// product of the month after it, and nothing when the payer cancelled. `confirm`: the store waits for a yes.
export interface Said { ticket?: string; product: string; live: boolean; held: boolean; end: number; next?: string; confirm?: () => Promise<void> }

const slow = () => AbortSignal.timeout(5000);

// The private key as GitHub gives it (PKCS #1), in the envelope that `importKey` takes (PKCS #8).
const wrapped = (der: Uint8Array) => {
  const long = (tag: number, parts: Uint8Array) => Uint8Array.from([tag, 0x82, parts.length >> 8, parts.length & 255, ...parts]);
  return long(0x30, Uint8Array.from([2, 1, 0, 0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0, ...long(4, der)]));
};
// `kid`: the ID of the key, when its owner has one.
export async function signed(alg: 'ES256' | 'RS256', kid: string | undefined, pem: string, claims: object) {
  const kind = { name: alg === 'ES256' ? 'ECDSA' : 'RSASSA-PKCS1-v1_5', namedCurve: 'P-256', hash: 'SHA-256' };
  const der = Uint8Array.from(atob(pem.replace(/-----.+?-----|\s|\\n/g, '')), (one) => one.charCodeAt(0)), raw = pem.includes('BEGIN RSA') ? wrapped(der) : der;
  const key = await crypto.subtle.importKey('pkcs8', raw, kind, false, ['sign']), at = Math.floor(Date.now() / 1000);
  const words = [{ alg, kid, typ: 'JWT' }, { iat: at, exp: at + 300, ...claims }].map((one) => toBase64Url(utf8(JSON.stringify(one)))).join('.');
  return `${words}.${toBase64Url(new Uint8Array(await crypto.subtle.sign(kind, key, utf8(words) as Uint8Array<ArrayBuffer>)))}`;
}

interface Statuses {
  errorCode?: number;
  data?: { lastTransactions: { originalTransactionId: string; status: number; signedTransactionInfo: string; signedRenewalInfo: string }[] }[];
}

// `test`: a purchase without money, in the sandbox of Apple or by a test account of Google.
export async function apple(app: string, id: string, secret: string, test: boolean): Promise<Said | undefined> {
  const { issuer, id: kid, key } = JSON.parse(secret) as Record<string, string>;
  const token = await signed('ES256', kid, key, { iss: issuer, aud: 'appstoreconnect-v1', bid: app });
  const response = await fetch(`https://api.storekit${test ? '-sandbox' : ''}.apple.com/inApps/v1/subscriptions/${encodeURIComponent(id)}`,
    { headers: { Authorization: 'Bearer ' + token }, signal: slow() });
  const { errorCode, data } = await response.json() as Statuses;
  if (errorCode === 4040010) return; // Apple has no such purchase.
  if (!response.ok || !data) throw new Error(`Apple answered ${response.status}.`);
  const found = data.flatMap((group) => group.lastTransactions).find((one) => one.originalTransactionId === id);
  if (!found) return;
  // Apple signs these for an app. A server gets them from Apple itself.
  const [now, then] = [found.signedTransactionInfo, found.signedRenewalInfo].map((one) => JSON.parse(text(fromBase64Url(one.split('.')[1])!)));
  return { ticket: now.appAccountToken?.toLowerCase(), product: now.productId, live: found.status === 1 || found.status === 4, held: found.status === 3,
    end: then.gracePeriodExpiresDate ?? now.expiresDate, next: then.autoRenewStatus === 1 ? then.autoRenewProductId : undefined };
}

interface Subscription {
  subscriptionState: string; acknowledgementState?: string; testPurchase?: object; externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  lineItems: { productId: string; expiryTime?: string }[];
}

export async function google(app: string, id: string, secret: string, test: boolean): Promise<Said | undefined> {
  const { client_email, private_key, private_key_id } = JSON.parse(secret) as Record<string, string>, tokens = 'https://oauth2.googleapis.com/token';
  const assertion = await signed('RS256', private_key_id, private_key, { iss: client_email, aud: tokens, scope: 'https://www.googleapis.com/auth/androidpublisher' });
  const { access_token } = await (await fetch(tokens, { method: 'POST', signal: slow(),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).json() as { access_token: string };
  const call = (path: string, method: string) => fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${app}/purchases/${path}`,
    { method, headers: { Authorization: 'Bearer ' + access_token }, signal: slow() });
  const response = await call('subscriptionsv2/tokens/' + encodeURIComponent(id), 'GET');
  if ([400, 404, 410].includes(response.status)) return; // Google has no such purchase.
  if (!response.ok) throw new Error(`Google answered ${response.status}.`);
  const { subscriptionState, acknowledgementState, testPurchase, externalAccountIdentifiers, lineItems } = await response.json() as Subscription;
  const is = (...states: string[]) => states.some((one) => subscriptionState === 'SUBSCRIPTION_STATE_' + one);
  const live = is('ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED'), held = is('ON_HOLD', 'PAUSED', 'PENDING');
  // Each change of the seats is a new purchase, and the old one is over at once. It never comes back.
  if (!(live || held) || !!testPurchase !== test) return;
  // Fewer seats begin with the next month. Until then they are an item without an end that the payer does not own yet, so
  // the server confirms the other one.
  const end = ({ expiryTime = '' }) => Date.parse(expiryTime) || 0, items = [...lineItems].sort((a, b) => end(b) - end(a)), [now] = items;
  return { ticket: externalAccountIdentifiers?.obfuscatedExternalAccountId, product: now.productId, live, held, end: end(now),
    next: is('CANCELED') ? undefined : (items.find((one) => !one.expiryTime) ?? now).productId,
    ...(live && acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING' && { confirm: async () => { // Or Google gives the money back after three days.
      const { ok, status } = await call(`subscriptions/${now.productId}/tokens/${encodeURIComponent(id)}:acknowledge`, 'POST');
      if (!ok) throw new Error(`Google answered ${status}.`);
    } }) };
}
