import { boxOf, concat, fromBase32, fromHex, openBox, seal, utf8 } from "@/lib/core";
import { isScratchRelay, openSetup, readSetup } from "@/lib/setup";
import vectors from "./vectors.json";

const RELAY = vectors.setup.relay;
const BEFORE = (vectors.setup.expires - 60) * 1000;
const SCRATCH = "http://127.0.0.1:8787";

describe("a pairing link, as the pairing screen reads it", () => {
  it("takes a link of the relay of this app that has not ended", () => {
    const read = readSetup(`  ${vectors.link}\n`, RELAY, BEFORE);
    expect(read.error).toBe("");
    expect(read.setup?.name).toBe("Mac of Acme");
  });

  it("says why it takes no other text, no other relay and no link that ended", () => {
    expect(readSetup("hello", RELAY, BEFORE).error).toBe(
      "This is not a pairing link. Copy the whole link from your Mac.",
    );
    expect(readSetup(vectors.link, "https://relay.other.example", BEFORE).error).toBe(
      "This Mac uses another Coconuts server, which this app cannot reach.",
    );
    expect(readSetup(vectors.link, RELAY, (vectors.setup.expires + 1) * 1000).error).toBe(
      "This link ended. Make a new one on your Mac.",
    );
  });

  it("a relay on this machine is the scratch service only: an app of a deployment refuses its links", () => {
    const local = JSON.stringify({ ...vectors.setup, relay: SCRATCH });
    expect(isScratchRelay(SCRATCH)).toBe(true);
    expect(isScratchRelay("http://relay.example:8787")).toBe(false);
    expect(isScratchRelay(RELAY)).toBe(false);
    expect(readSetup(local, RELAY, BEFORE).setup).toBeNull();
    const read = readSetup(local, SCRATCH, BEFORE);
    expect(read.setup?.relay).toBe(SCRATCH);
    expect(read.setup?.route).toBe(vectors.setup.route);
    expect(
      readSetup(JSON.stringify({ ...vectors.setup, relay: "http://127.0.0.1:9" }), SCRATCH, BEFORE).setup,
    ).toBeNull();
  });
});

describe("the answer of the Mac to a pairing code", () => {
  const box = boxOf(fromBase32(vectors.code) as Uint8Array, "token");
  const nonce = new Uint8Array(12).fill(5);
  const sealedOf = async (text: string) =>
    concat(nonce, await seal(box.key, nonce, utf8(text), fromHex(box.id) as Uint8Array));

  it("opens to the same setup as the tunnel's own `openBox`", async () => {
    const sealed = await sealedOf(JSON.stringify(vectors.setup));
    const read = await openSetup(box, sealed, RELAY, BEFORE);
    expect(read.setup).toEqual(await openBox(box, sealed));
  });

  it("says that the answer did not open when it is cut, changed or no setup", async () => {
    const sealed = await sealedOf(JSON.stringify(vectors.setup));
    const closed = "The answer from your Mac did not open. Make a new code.";
    expect((await openSetup(box, sealed.slice(0, 20), RELAY, BEFORE)).error).toBe(closed);
    sealed[20] ^= 1;
    expect((await openSetup(box, sealed, RELAY, BEFORE)).error).toBe(closed);
    expect((await openSetup(box, await sealedOf("{}"), RELAY, BEFORE)).error).toBe(closed);
  });

  it("refuses a setup of another relay", async () => {
    const sealed = await sealedOf(JSON.stringify({ ...vectors.setup, relay: "https://relay.other.example" }));
    expect((await openSetup(box, sealed, RELAY, BEFORE)).error).toBe(
      "This Mac uses another Coconuts server, which this app cannot reach.",
    );
  });
});
