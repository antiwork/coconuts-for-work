import {
  PATIENCE,
  clientToken,
  connect,
  fromBase64Url,
  newKeys,
  pairingPsk,
  relayTicket,
  text,
  toBase64Url,
  utf8,
  type Keys,
  type Reply,
  type Setup,
  type Tunnel,
} from "./core";
import { REFUSED, socketLink, type SocketLink } from "./socket-link";

// What the phone keeps of its pairing, with the fields and the names that the Exact app keeps (`coconut-pairing`).
export type Pairing = {
  route: string;
  macKey: string;
  macName: string;
  deviceId: string;
  token: string;
  client: string;
  privateKey: string;
  publicKey: string;
};

export class Unpaired extends Error {
  constructor() {
    super("This phone is no longer paired with your Mac.");
  }
}

type Round = { tunnel: Tunnel; socket: SocketLink; ping: ReturnType<typeof setInterval> };

const socketUrl = (relay: string) => relay.replace(/^http/, "ws");

// One socket of the relay with its handshake done. The relay takes a socket without headers only with a socket ticket
// (docs/relay-transport.md), and a browser sets no header on a socket, so each platform asks for one.
const openRound = async (
  relay: string,
  route: string,
  authorization: string,
  keys: Keys,
  macKey: Uint8Array,
  psk: Uint8Array | null,
): Promise<Round> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PATIENCE);
  let minted: Response;
  try {
    minted = await fetch(`${relay}/v1/tunnels/${route}/client-ticket`, {
      method: "POST",
      headers: { Authorization: authorization },
      signal: controller.signal,
    });
  } catch {
    throw new Error("This phone is not online, or Coconuts cannot be reached. It tries again soon.");
  } finally {
    clearTimeout(timer);
  }
  if (minted.status === 401 || minted.status === 404) {
    if (psk) throw new Error("This code no longer works.");
    throw new Unpaired();
  }
  if (!minted.ok) {
    throw new Error(
      minted.status === 429
        ? "Coconuts is busy and tries again soon."
        : `Coconuts could not connect (error ${minted.status}). It tries again soon.`,
    );
  }
  const { ticket } = (await minted.json()) as { ticket: string };
  const socket = socketLink(new WebSocket(`${socketUrl(relay)}/v1/tunnels/${route}/client?ticket=${ticket}`));
  const patience = setTimeout(() => socket.close(), PATIENCE);
  try {
    await socket.opened;
    const tunnel = await connect(socket.link, keys, macKey, psk);
    const ping = setInterval(socket.ping, 20000);
    return { tunnel, socket, ping };
  } catch (error) {
    socket.close();
    if (socket.ended() === "This phone is no longer paired with your Mac.") throw new Unpaired();
    throw error instanceof Error ? error : new Error(REFUSED);
  } finally {
    clearTimeout(patience);
  }
};

const endRound = (round: Round) => {
  clearInterval(round.ping);
  round.socket.close();
};

const failureOf = (reply: Reply): string => {
  try {
    const body = JSON.parse(text(reply.body)) as { error?: string };
    if (body.error) return body.error;
  } catch {
    return `Your Mac answered with an error (${reply.status}).`;
  }
  return `Your Mac answered with an error (${reply.status}).`;
};

// Pairs this phone with the Mac of a setup (docs/relay-transport.md, "Pairing v2", steps 3 to 6): a session with the
// pre-shared key of the one-time secret, then `POST /v1/pair` through it. Each pairing makes a new key of the phone.
export const pairWith = async (relay: string, setup: Setup, deviceName: string): Promise<Pairing> => {
  const keys = await newKeys();
  const round = await openRound(
    relay,
    setup.route,
    `Ticket ${relayTicket(setup.secret)}`,
    keys,
    setup.macKey,
    pairingPsk(setup.secret),
  );
  try {
    const reply = await round.tunnel.request(
      "POST",
      "/v1/pair",
      { Accept: "application/json", "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      utf8(JSON.stringify({ code: setup.code, device_name: deviceName })),
    );
    if (reply.status !== 200) throw new Error(reply.status === 401 ? "This code no longer works." : failureOf(reply));
    const made = JSON.parse(text(reply.body)) as { token: string; device_id: string };
    return {
      route: setup.route,
      macKey: toBase64Url(setup.macKey),
      macName: setup.name,
      deviceId: made.device_id,
      token: made.token,
      client: clientToken(round.tunnel.session.handshakeHash),
      privateKey: toBase64Url(keys.privateKey),
      publicKey: toBase64Url(keys.publicKey),
    };
  } finally {
    endRound(round);
  }
};

// The Mac of a pairing: requests to its service through the tunnel, on one socket that opens when a request needs it.
export class Mac {
  private round: Promise<Round> | null = null;
  private closed = false;

  constructor(
    private relay: string,
    readonly pairing: Pairing,
  ) {}

  private open(): Promise<Round> {
    const { pairing } = this;
    const macKey = fromBase64Url(pairing.macKey);
    const privateKey = fromBase64Url(pairing.privateKey);
    const publicKey = fromBase64Url(pairing.publicKey);
    if (!macKey || !privateKey || !publicKey) return Promise.reject(new Unpaired());
    return openRound(this.relay, pairing.route, `Bearer ${pairing.client}`, { privateKey, publicKey }, macKey, null);
  }

  private async current(): Promise<Round> {
    if (this.closed) throw new Error("The connection to your Mac ended.");
    if (this.round) {
      const round = await this.round.catch(() => null);
      if (round && round.socket.link.open() && !round.tunnel.session.broken) return round;
      if (round) endRound(round);
      this.round = null;
    }
    this.round = this.open();
    try {
      return await this.round;
    } catch (error) {
      this.round = null;
      throw error;
    }
  }

  // A socket that ended while it was not in use fails the first request on it: that request runs once more, on a new
  // socket. A read is safe to repeat, and a write carries its `Idempotency-Key`.
  async request(method: string, path: string, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${this.pairing.token}`,
    };
    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      headers["Idempotency-Key"] = crypto.randomUUID();
    }
    const sent = body === undefined ? undefined : utf8(JSON.stringify(body));
    let reply: Reply;
    try {
      reply = await (await this.current()).tunnel.request(method, path, headers, sent);
    } catch (error) {
      if (error instanceof Unpaired || this.closed) throw error;
      const failed = await this.round?.catch(() => null);
      if (failed) endRound(failed);
      this.round = null;
      reply = await (await this.current()).tunnel.request(method, path, headers, sent);
    }
    if (reply.status === 401) throw new Unpaired();
    return reply;
  }

  async json<T>(path: string): Promise<T> {
    const reply = await this.request("GET", path);
    if (reply.status !== 200) throw new Error(failureOf(reply));
    return JSON.parse(text(reply.body)) as T;
  }

  async page(path: string): Promise<string> {
    const reply = await this.request("GET", path);
    if (reply.status !== 200) throw new Error(failureOf(reply));
    return text(reply.body);
  }

  close() {
    this.closed = true;
    const round = this.round;
    this.round = null;
    round?.then(endRound, () => undefined);
  }
}
