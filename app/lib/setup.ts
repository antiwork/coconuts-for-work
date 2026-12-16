import { fromBase32, fromHex, open, parseSetup, text, toBase32, utf8, type Box, type Setup } from "./core";

const PREFIX = "coconut://pair/";
const STAND_IN = "https://scratch.invalid";

// A relay on this machine, which only a build of the example company can name (app.config.ts): the scratch service of
// `scripts/scratch.py`. `parseSetup` takes an https relay only, as a phone of a person must.
export const isScratchRelay = (relay: string) => /^http:\/\/(127\.0\.0\.1|localhost|10\.0\.2\.2):\d{1,5}$/.test(relay);

const withStandIn = (input: string, relay: string): string | null => {
  const value = input.trim();
  if (value.toLowerCase().startsWith(PREFIX)) {
    const data = fromBase32(value.slice(PREFIX.length).split(/[?#]/)[0]);
    if (!data || data.length < 103) return null;
    const end = 103 + ((data[101] << 8) | data[102]);
    if (data.length < end || text(data.slice(103, end)) !== relay) return null;
    const named = utf8(STAND_IN);
    const out = new Uint8Array(103 + named.length + data.length - end);
    out.set(data.slice(0, 101));
    out[101] = named.length >> 8;
    out[102] = named.length & 255;
    out.set(named, 103);
    out.set(data.slice(end), 103 + named.length);
    return PREFIX + toBase32(out);
  }
  try {
    const fields = JSON.parse(value) as Record<string, unknown>;
    return fields.relay === relay ? JSON.stringify({ ...fields, relay: STAND_IN }) : null;
  } catch {
    return null;
  }
};

export type SetupRead = { setup: Setup; error: "" } | { setup: null; error: string };

// A pairing link of the Mac, or the setup of a pairing code: refused with the words of the Exact app when it is no
// link, names another relay or ended. `now` is the clock of the phone in milliseconds.
export const readSetup = (input: string, relay: string, now: number): SetupRead => {
  const refused = (error: string): SetupRead => ({ setup: null, error });
  let setup = parseSetup(input);
  if (!setup && isScratchRelay(relay)) {
    const moved = withStandIn(input, relay);
    const parsed = moved ? parseSetup(moved) : null;
    setup = parsed ? { ...parsed, relay } : null;
  }
  if (!setup) return refused("This is not a pairing link. Copy the whole link from your Mac.");
  if (setup.relay !== relay) return refused("This Mac uses another Coconuts server, which this app cannot reach.");
  if (setup.expires * 1000 < now) return refused("This link ended. Make a new one on your Mac.");
  return { setup, error: "" };
};

// The setup that the Mac sealed into the box of a pairing code: nonce (12 bytes) | ciphertext | tag, with the ID of
// the box as additional data (`openBox` of the tunnel, with the checks of `readSetup`).
export const openSetup = async (box: Box, sealed: Uint8Array, relay: string, now: number): Promise<SetupRead> => {
  const id = fromHex(box.id);
  const plain = id && sealed.length >= 29 ? await open(box.key, sealed.subarray(0, 12), sealed.subarray(12), id) : null;
  if (!plain) return { setup: null, error: "The answer from your Mac did not open. Make a new code." };
  const read = readSetup(text(plain), relay, now);
  return read.setup || !read.error.startsWith("This is not")
    ? read
    : { setup: null, error: "The answer from your Mac did not open. Make a new code." };
};
