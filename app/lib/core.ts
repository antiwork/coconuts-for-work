// The logic that the app shares with the Exact app, as it is in `exact/` (docs/expo.md, "What carries over"): the
// crypto, and the tunnel with its pairing values. The tests of `tests/core.test.ts` pin it.
export { concat, derive, open, publicKeyOf, random, seal, sha256, x25519 } from "../../exact/crypto.ts";
export {
  PATIENCE,
  boxOf,
  clientToken,
  connect,
  fromBase32,
  fromBase64Url,
  fromHex,
  newBox,
  newKeys,
  openBox,
  pairingPsk,
  parseSetup,
  relayTicket,
  text,
  toBase32,
  toBase64Url,
  toHex,
  utf8,
} from "../../exact/tunnel.ts";
export type { Box, Keys, Link, Reply, Setup, Tunnel } from "../../exact/tunnel.ts";
