import { hmac, noiseHkdf } from "../../exact/crypto.ts";
import { Handshake } from "../../exact/tunnel.ts";
import {
  boxOf,
  clientToken,
  concat,
  fromBase32,
  fromBase64Url,
  fromHex,
  open,
  openBox,
  pairingPsk,
  parseSetup,
  publicKeyOf,
  relayTicket,
  seal,
  sha256,
  toBase32,
  toBase64Url,
  toHex,
  utf8,
  x25519,
} from "@/lib/core";
import vectors from "./vectors.json";

// The logic that the Expo app takes from the Exact app as it is (lib/core.ts). These tests hold it to values from
// outside of it: the test vectors of the RFCs, the values that the Mac's own code derives (scripts/vectors.py), and
// the vector of docs/relay-transport.md. They pass before the files move to a shared package, and must pass after.
const SESSION = "06db604ad7ca82ad77585d1ed4d3b1dab97395f38ed2ef78b94783461a8fce8e";
const PAIRING = "7c8134f92f92cbe7d04789c52cbfce8dc2287679aa4e44a8ade1aec62da22889";
const hex = (value: string) => fromHex(value) as Uint8Array;

describe("the primitives, against the vectors of their RFCs", () => {
  it("SHA-256 (FIPS 180-4) and HMAC-SHA256 (RFC 4231, case 2)", () => {
    expect(toHex(sha256(utf8("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(toHex(hmac(utf8("Jefe"), utf8("what do ya want for nothing?")))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("X25519 (RFC 7748, 5.2 and 6.1)", async () => {
    const shared = await x25519(
      hex("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"),
      hex("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c"),
    );
    expect(toHex(shared)).toBe("c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552");
    const alice = hex("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
    expect(toHex(await publicKeyOf(alice))).toBe("8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
  });

  it("ChaCha20-Poly1305 (RFC 8439, 2.8.2), and a changed message does not open", async () => {
    const key = hex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
    const nonce = hex("070000004041424344454647");
    const ad = hex("50515253c0c1c2c3c4c5c6c7");
    const plain = utf8(
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
    );
    const sealed = await seal(key, nonce, plain, ad);
    expect(toHex(sealed.slice(0, 16))).toBe("d31a8d34648e60db7b86afbc53ef7ec2");
    expect(toHex(sealed.slice(-16))).toBe("1ae10b594f09e26a7e902ecbd0600691");
    expect(await open(key, nonce, sealed, ad)).toEqual(plain);
    sealed[3] ^= 1;
    expect(await open(key, nonce, sealed, ad)).toBeNull();
  });

  it("the key derivation of Noise gives two or three keys from one chaining key", () => {
    const [first, second] = noiseHkdf(new Uint8Array(32), utf8("input"), 2);
    const three = noiseHkdf(new Uint8Array(32), utf8("input"), 3);
    expect([toHex(three[0]), toHex(three[1])]).toEqual([toHex(first), toHex(second)]);
    expect(three[2]).toHaveLength(32);
  });
});

describe("a pairing, against what the Mac's own code derives", () => {
  const secret = fromBase64Url(vectors.setup.secret) as Uint8Array;

  it("reads the link that the Mac makes", () => {
    const setup = parseSetup(vectors.link);
    expect(setup).not.toBeNull();
    expect(setup?.relay).toBe(vectors.setup.relay);
    expect(setup?.route).toBe(vectors.setup.route);
    expect(toBase64Url(setup?.macKey as Uint8Array)).toBe(vectors.setup.mac_key);
    expect(setup?.code).toBe(vectors.setup.secret);
    expect(setup?.expires).toBe(vectors.setup.expires);
    expect(setup?.name).toBe(vectors.setup.name);
  });

  it("reads the same setup as JSON, which is what the Mac seals into the box of a code", () => {
    const fromLink = parseSetup(vectors.link);
    const fromJson = parseSetup(JSON.stringify(vectors.setup));
    expect(fromJson).toEqual(fromLink);
  });

  it("refuses a link that is damaged, of another version, or with a relay that is not https", () => {
    expect(parseSetup(vectors.link.slice(0, 120))).toBeNull();
    expect(parseSetup("coconut://pair/" + "b" + vectors.link.slice(16))).toBeNull();
    expect(parseSetup(JSON.stringify({ ...vectors.setup, relay: "http://127.0.0.1:8787" }))).toBeNull();
    expect(parseSetup(JSON.stringify({ ...vectors.setup, version: 1 }))).toBeNull();
    expect(parseSetup("https://example.com")).toBeNull();
  });

  it("derives the relay ticket, the pre-shared key and the client token of the relay", () => {
    expect(relayTicket(secret)).toBe(vectors.ticket);
    expect(toHex(sha256(utf8(relayTicket(secret))))).toBe(vectors.ticket_hash);
    expect(toHex(pairingPsk(secret))).toBe(vectors.psk);
    expect(clientToken(Uint8Array.from({ length: 32 }, (_, index) => index))).toBe(vectors.client);
  });

  it("derives the box of a pairing code (the vector of docs/relay-transport.md)", () => {
    const bytes = Uint8Array.from({ length: 16 }, (_, index) => index);
    expect(toBase32(bytes)).toBe(vectors.code);
    expect(fromBase32(vectors.code)).toEqual(bytes);
    const box = boxOf(bytes, "token");
    expect(box.code).toBe("aaaqeayeaudaocajbifqydiob4");
    expect(box.id).toBe("1d228ab884d178483a0e0e42db07204474f127216879f5b13ccca51c1a965173");
    expect(toHex(box.key)).toBe("f68c3bdb1899514c12a0964dd1ea608b89d66740c96cfa5f355beba30cc103d2");
  });

  it("opens the setup that a Mac sealed into the box, and no other message", async () => {
    const box = boxOf(fromBase32(vectors.code) as Uint8Array, "token");
    const nonce = hex("000102030405060708090a0b");
    const sealed = concat(nonce, await seal(box.key, nonce, utf8(JSON.stringify(vectors.setup)), hex(box.id)));
    expect((await openBox(box, sealed))?.route).toBe(vectors.setup.route);
    const other = boxOf(
      Uint8Array.from({ length: 16 }, () => 9),
      "token",
    );
    expect(await openBox(other, sealed)).toBeNull();
    expect(await openBox(box, sealed.slice(0, 28))).toBeNull();
  });
});

describe("the handshake of the tunnel", () => {
  // The first message of the phone, with fixed keys in place of random ones: 96 bytes for a session (`-> e, es, s,
  // ss`), and the same with the pre-shared key of a pairing. The values are those of the Exact app's code on
  // 2026-12-16: a change of the handshake changes them, and then the phones in use can no longer reach their Macs.
  const first = async (psk: Uint8Array | null) => {
    const real = globalThis.crypto.getRandomValues;
    let next = 1;
    globalThis.crypto.getRandomValues = ((array: Uint8Array) => array.fill(next++)) as typeof real;
    try {
      const privateKey = new Uint8Array(32).fill(7);
      const keys = { privateKey, publicKey: await publicKeyOf(privateKey) };
      const macKey = await publicKeyOf(new Uint8Array(32).fill(9));
      return await new Handshake(keys, macKey, psk).first();
    } finally {
      globalThis.crypto.getRandomValues = real;
    }
  };

  it("sends the same first message as the Exact app for a session and for a pairing", async () => {
    const session = await first(null);
    const pairing = await first(new Uint8Array(32).fill(3));
    expect(session).toHaveLength(96);
    expect(pairing).toHaveLength(96);
    expect(toHex(session.slice(0, 32))).toBe(toHex(pairing.slice(0, 32)));
    expect(toHex(sha256(session))).toBe(SESSION);
    expect(toHex(sha256(pairing))).toBe(PAIRING);
  });
});
