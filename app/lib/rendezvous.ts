import { newBox, type Box, type Setup } from "./core";
import { openSetup } from "./setup";

// The box of a pairing code on the relay (docs/relay-transport.md, "Pairing code from the iPhone"). The relay keeps
// it for 10 minutes, and sees only its ID and what the Mac sealed.
const ask = (relay: string, box: Box, method: string, path = "") =>
  fetch(`${relay}/v1/rendezvous/${box.id}${path}`, { method, headers: { Authorization: `Bearer ${box.token}` } });

export type Made = { box: Box; error: "" } | { box: null; error: string };

export const makeBox = async (relay: string): Promise<Made> => {
  const box = newBox();
  try {
    const made = await ask(relay, box, "PUT");
    if (made.status === 201 || made.status === 200) return { box, error: "" };
    return {
      box: null,
      error:
        made.status === 429
          ? "Coconuts is busy. Wait one minute, then make a new code."
          : `Coconuts could not make a code (error ${made.status}).`,
    };
  } catch {
    return { box: null, error: "This phone is not online. Check the connection, then make a new code." };
  }
};

export type Waited =
  { status: "waiting" | "expired" } | { status: "error"; error: string } | { status: "ready"; setup: Setup };

// Waits up to 25 seconds for the setup that the Mac seals into the box, then opens it and removes the box.
export const waitForSetup = async (relay: string, box: Box, now: () => number): Promise<Waited> => {
  try {
    const got = await ask(relay, box, "GET", "?wait=25");
    if (got.status === 204) return { status: "waiting" };
    if (got.status === 404) return { status: "expired" };
    if (got.status !== 200)
      return { status: "error", error: `Coconuts could not check the code (error ${got.status}).` };
    const read = await openSetup(box, new Uint8Array(await got.arrayBuffer()), relay, now());
    await ask(relay, box, "DELETE").catch(() => undefined);
    return read.setup ? { status: "ready", setup: read.setup } : { status: "error", error: read.error };
  } catch {
    return { status: "waiting" };
  }
};

export const dropBox = (relay: string, box: Box) =>
  ask(relay, box, "DELETE").then(
    () => undefined,
    () => undefined,
  );

// What the person sends to the one who runs the Mac: the whole sentence, so a paste into any chat says what to do.
export const pairCommand = (code: string) => `pair ${code}`;
export const pairSentence = (code: string) =>
  `Pair my phone with Coconuts on this Mac: run \`coconuts member pair ${code} <my name>\`, with my name in place of <my name>.`;
