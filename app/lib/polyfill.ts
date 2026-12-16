import * as ExpoCrypto from "expo-crypto";

// Hermes has no `crypto`. The tunnel asks it for random bytes, and each write for a new key.
const present = globalThis.crypto as Crypto | undefined;
if (!present?.getRandomValues || !present.randomUUID) {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {
      ...(present ?? {}),
      getRandomValues: present?.getRandomValues?.bind(present) ?? ExpoCrypto.getRandomValues,
      randomUUID: present?.randomUUID?.bind(present) ?? ExpoCrypto.randomUUID,
    },
  });
}
