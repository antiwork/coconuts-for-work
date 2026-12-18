import { timingSafeEqual } from 'node:crypto';
import { hash, pairingAllowed, readBytes } from './tunnel.js';

const MIN_MESSAGE = 12 + 16 + 1; // ChaChaPoly nonce, tag, and at least one byte.
const MAX_MESSAGE = 4096;
const MAX_WAIT = 25;

const noStore = { 'Cache-Control': 'no-store' };

// Handles the rendezvous routes of the Worker. It returns null for any other path.
export async function handleRendezvous(request, env) {
  const match = /^\/v1\/rendezvous\/([a-f0-9]{64})(\/message)?$/.exec(new URL(request.url).pathname);
  if (!match) return null;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const box = () => env.RENDEZVOUS.get(env.RENDEZVOUS.idFromName(match[1]));
  if (match[2]) {
    if (!['HEAD', 'POST'].includes(request.method)) return new Response(null, { status: 405 });
    if (!await pairingAllowed(env, ip)) return new Response(null, { status: 429 });
    if (request.method === 'HEAD') return box().fetch('https://rendezvous/message', { method: 'HEAD' });
    const body = await readBytes(request, MAX_MESSAGE);
    if (body === null) return new Response(null, { status: 413 });
    if (body.length < MIN_MESSAGE) return new Response(null, { status: 400 });
    return box().fetch('https://rendezvous/message', { method: 'POST', body });
  }
  if (!['PUT', 'GET', 'DELETE'].includes(request.method)) return new Response(null, { status: 405 });
  const authorization = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization') || '');
  if (!authorization) return new Response(null, { status: 401 });
  const allowed = request.method === 'PUT' ? await pairingAllowed(env, ip, env.RENDEZVOUS_CREATE)
    : (await env.RENDEZVOUS_LIMIT.limit({ key: ip })).success;
  if (!allowed) return new Response(null, { status: 429 });
  const wait = Math.min(MAX_WAIT, Math.max(0, Math.floor(Number(new URL(request.url).searchParams.get('wait')) || 0)));
  const response = await box().fetch(`https://rendezvous/box?wait=${wait}`, {
    method: request.method, headers: { 'x-phone': hash(authorization[1]) },
  });
  const failed = response.status === 401 || (response.status === 404 && !response.headers.has('X-Coconuts-Expires'));
  if (failed && !await pairingAllowed(env, ip)) return new Response(null, { status: 429 });
  return response;
}

export class Rendezvous {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.seconds = Math.min(86400, Number(env.RENDEZVOUS_SECONDS) || 86400);
    // Open GET requests that wait for the message. They live only in memory: a waiting request keeps the object awake.
    this.waiters = new Set();
  }

  // Returns the live box, and removes an expired one.
  async box() {
    const box = await this.ctx.storage.get('box');
    if (box && box.expires <= Date.now()) { await this.clear(); return undefined; }
    return box;
  }

  async clear() {
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
    for (const wake of this.waiters) wake();
  }

  async alarm() { await this.clear(); }

  async fetch(request) {
    const url = new URL(request.url);
    // The body is read first. An input gate holds other events only while storage works, so the check and the write
    // below must have no other await between them, or two Macs could both see an empty box.
    const sent = request.method === 'POST' ? new Uint8Array(await request.arrayBuffer()) : null;
    const box = await this.box();
    if (box && !box.phone) return new Response(null, { status: request.method === 'PUT' ? 409 : 404, headers: noStore });
    const expires = box?.expires ?? Date.now() + this.seconds * 1000;
    const headers = { ...noStore, 'X-Coconuts-Expires': String(Math.floor(expires / 1000)) };
    if (url.pathname === '/message') {
      if (!box) return new Response(null, { status: 404, headers: noStore });
      if (box.message) return new Response(null, { status: 409, headers: noStore });
      if (sent) {
        await this.ctx.storage.put('box', { ...box, message: sent });
        for (const wake of this.waiters) wake();
      }
      return new Response(null, { status: 204, headers });
    }
    const phone = request.headers.get('x-phone');
    const owner = box && timingSafeEqual(Buffer.from(box.phone), Buffer.from(phone));
    if (request.method === 'PUT') {
      if (owner) return new Response(null, { headers });
      if (box) return new Response(null, { status: 409 });
      await this.ctx.storage.put('box', { phone, expires });
      await this.ctx.storage.setAlarm(expires);
      return new Response(null, { status: 201, headers });
    }
    if (!box) return new Response(null, { status: 404 });
    if (!owner) return new Response(null, { status: 401 });
    if (request.method === 'DELETE') {
      await this.ctx.storage.put('box', { expires });
      for (const wake of this.waiters) wake();
      return new Response(null, { status: 204 });
    }
    const message = box.message || await this.wait(Number(url.searchParams.get('wait')), box.expires);
    if (!message) return new Response(null, { status: (await this.box())?.phone ? 204 : 404, headers });
    return new Response(message, { headers: { ...headers, 'Content-Type': 'application/octet-stream' } });
  }

  // Waits for the message, at most for the given seconds and never past the expiry of the box.
  async wait(seconds, expires) {
    if (seconds > 0) {
      await new Promise(resolve => {
        const wake = () => { clearTimeout(timer); this.waiters.delete(wake); resolve(); };
        const timer = setTimeout(wake, Math.min(seconds * 1000, expires - Date.now()));
        this.waiters.add(wake);
      });
    }
    return (await this.box())?.message;
  }
}
