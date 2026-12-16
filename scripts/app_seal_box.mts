// The Mac's half of a pairing code, for the scratch service only (scripts/app_scratch.py): it seals the setup that comes
// on standard input into the box of the code (docs/relay-transport.md, "Pairing code from the iPhone").
//
//   bun app_seal_box.mts <relay> <code>   < setup.json
import { readFileSync } from "node:fs";
import { concat, random, seal } from "../app/lib/crypto.ts";
import { boxOf, fromBase32, fromHex, utf8 } from "../app/lib/tunnel.ts";

const [relay, code] = process.argv.slice(2);
const bytes = fromBase32(code ?? "");
if (!relay || !bytes || bytes.length !== 16) throw new Error("Usage: app_seal_box.mts <relay> <code of 26 characters>");
const box = boxOf(bytes, "");
const nonce = random(12);
const sealed = concat(nonce, await seal(box.key, nonce, utf8(readFileSync(0, "utf8")), fromHex(box.id) as Uint8Array));
const answer = await fetch(`${relay}/v1/rendezvous/${box.id}/message`, {
  method: "POST",
  body: new Blob([sealed as Uint8Array<ArrayBuffer>]),
});
if (answer.status !== 204) throw new Error(`The relay refused the message (${answer.status}).`);
