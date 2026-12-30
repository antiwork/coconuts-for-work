import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { site } from './scratch';

// The store that sells the plan (docs/company.md), as a test plays it for `--checkout`. It sells one membership.
// `silent`: the checkout never says that it is ready, as in a browser that blocks a part of it, and the store opens no page
// of the membership for the app. `session`: the opening of that page that still counts. `until`: cancelled, and paid until then.
export const store = { silent: false, company: '', payer: '', seats: 0, until: '', session: '' };

// A page that the app shows in a frame. Each button gives its name and the seats to the address of the page, and the page
// tells the answer. `expired`: from the start.
const framed = (title: string, seats: number, expired: boolean, ...buttons: string[]) => `<!doctype html><title>${title}</title>
<input aria-label="Seats" value="${seats}">${buttons.map((name) => `<button>${name}</button>`).join('')}<script>
  const address = new URL(location), buttons = document.querySelectorAll('button'), tell = (message) => parent.postMessage(message, '*');
  const wear = ({ theme }) => { document.body.className = theme; };
  if (address.hash) wear(JSON.parse(decodeURIComponent(address.hash.slice('#appearance='.length))));
  onmessage = ({ data }) => { if (data.type === 'appearance') wear(data.appearance); };
  tell({ type: 'loaded' });
  if (${expired}) tell({ type: 'expired' });
  tell({ type: 'height', height: 300 });
  if (!${store.silent}) tell({ type: 'ready' });
  for (const button of buttons) button.onclick = async () => {
    for (const each of buttons) each.disabled = true;
    address.searchParams.set('quantity', document.querySelector('input').value);
    address.searchParams.set('press', button.textContent);
    const answer = await (await fetch(address, { method: 'POST' })).json();
    tell(answer);
    if (answer.type === 'expired') return tell({ type: 'ready' }); // The words that say so are complete too.
    for (const each of buttons) each.disabled = false;
  };
</script>`;

// False: the request is not for the store.
export async function sells(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  const { pathname, searchParams } = new URL(request.url!, site), called = `${request.method} ${pathname}`;
  const page = (html: string) => { response.writeHead(200, { 'Content-Type': 'text/html' }).end(html); return true; };
  const answer = (body: object) => { response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)); return true; };
  const quantity = Number(searchParams.get('quantity'));
  if (called === 'GET /checkout') return page(framed('Checkout', quantity, false, 'Pay'));
  if (called === 'POST /checkout') {
    Object.assign(store, { company: searchParams.get('company'), payer: searchParams.get('payer'), seats: quantity, until: '' });
    // A checkout in the app tells the app. For a checkout in a tab, the store tells the server.
    if (!searchParams.has('embed')) await fetch(site + '/webhook/sale', { method: 'POST', body: new URLSearchParams({ sale_id: 'sale', 'url_params[company]': store.company }) });
    return answer({ type: 'purchase', sales: [{ id: 'sale', permalink: 'plan' }] });
  }
  const session = searchParams.get('manage_session'), press = searchParams.get('press');
  // Outside of the app, the store first asks who the person is.
  if (called === 'GET /subscriptions/membership/manage') return page(session
    ? framed('Membership', quantity || store.seats, session !== store.session, 'Save', 'New card', store.until ? 'Restart membership' : 'Cancel membership')
    : '<!doctype html><title>Membership</title>');
  if (called === 'POST /subscriptions/membership/manage') {
    if (session !== store.session) return answer({ type: 'expired' });
    if (press === 'Save') store.seats = quantity;
    if (press?.endsWith('membership')) store.until = press === 'Cancel membership' ? '2099-01-15T12:00:00Z' : '';
    return answer({ type: press === 'Cancel membership' ? 'cancelled' : 'updated' });
  }
  if (request.headers.authorization !== 'Bearer scratch') return false;
  if (called === 'GET /api/v2/sales/sale') return answer({ success: true, sale: {
    product_permalink: 'plan', subscription_id: 'membership', url_params: { company: store.company, payer: store.payer } } });
  if (called === 'GET /api/v2/subscribers/membership') return answer({ success: true, subscriber: { quantity: store.seats, cancelled_at: store.until || null } });
  if (called === 'POST /api/v2/subscribers/membership/manage_session') return answer(store.silent ? { success: false } : { success: true,
    manage_session: { url: `http://${request.headers.host}/subscriptions/membership/manage?manage_session=${store.session = randomUUID()}` } });
  return false;
}
