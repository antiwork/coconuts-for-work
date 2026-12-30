import type { IncomingMessage, ServerResponse } from 'node:http';
import { site } from './scratch';

// The store that sells the plan (docs/company.md), as a test plays it for `--checkout`. It sells one membership.
// `silent`: the form never says that it is ready, as in a browser that blocks a part of it.
export const store = { silent: false, company: '', payer: '', seats: 0 };

const checkout = (silent: boolean) => `<!doctype html><title>Checkout</title><input aria-label="Seats"><button>Pay</button><script>
  const address = new URL(location), seats = document.querySelector('input'), tell = (message) => parent.postMessage(message, '*');
  const wear = ({ theme }) => { document.body.className = theme; };
  seats.value = address.searchParams.get('quantity');
  if (address.hash) wear(JSON.parse(decodeURIComponent(address.hash.slice('#appearance='.length))));
  onmessage = ({ data }) => { if (data.type === 'appearance') wear(data.appearance); };
  tell({ type: 'loaded' });
  tell({ type: 'height', height: 300 });
  if (!${silent}) tell({ type: 'ready' });
  document.querySelector('button').onclick = async () => {
    address.searchParams.set('quantity', seats.value);
    tell({ type: 'purchase', sales: await (await fetch(address, { method: 'POST' })).json() });
  };
</script>`;

// False: the request is not for the store.
export async function sells(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  const { pathname, searchParams } = new URL(request.url!, site), called = `${request.method} ${pathname}`;
  const answer = (type: string, body: string) => { response.writeHead(200, { 'Content-Type': type }).end(body); return true; };
  if (called === 'GET /checkout') return answer('text/html', checkout(store.silent));
  if (called === 'GET /subscriptions/membership/manage') return answer('text/html', '<!doctype html><title>Membership</title>');
  if (called === 'POST /checkout') {
    Object.assign(store, { company: searchParams.get('company'), payer: searchParams.get('payer'), seats: Number(searchParams.get('quantity')) });
    // A checkout in the app tells the app. For a checkout in a tab, the store tells the server.
    if (!searchParams.has('embed')) await fetch(site + '/webhook/sale', { method: 'POST', body: new URLSearchParams({ sale_id: 'sale', 'url_params[company]': store.company }) });
    return answer('application/json', JSON.stringify([{ id: 'sale', permalink: 'plan' }]));
  }
  if (called === 'GET /api/v2/sales/sale' && request.headers.authorization === 'Bearer scratch') return answer('application/json', JSON.stringify({ success: true, sale: {
    product_permalink: 'plan', subscription_id: 'membership', url_params: { company: store.company, payer: store.payer } } }));
  if (called === 'GET /api/v2/subscribers/membership') return answer('application/json', JSON.stringify({ success: true, subscriber: { quantity: store.seats } }));
  return false;
}
