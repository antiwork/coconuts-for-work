import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { Pairing } from "./mac";

// The name of the secret is the one of the Exact app, so the plan of the move has one name (docs/expo.md, "Storage").
const KEY = "coconut-pairing";
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

// A browser has no Keychain: the web build keeps the pairing in the storage of its origin.
const web = Platform.OS === "web";

const valid = (value: unknown): value is Pairing => {
  const fields = ["route", "macKey", "macName", "deviceId", "token", "client", "privateKey", "publicKey"];
  return (
    typeof value === "object" &&
    value !== null &&
    fields.every((field) => typeof (value as Record<string, unknown>)[field] === "string")
  );
};

// Throws when the store does not answer: then nobody knows whether this phone is paired, and it is not "unpaired".
export const loadPairing = async (): Promise<Pairing | null> => {
  const kept = web ? globalThis.localStorage?.getItem(KEY) : await SecureStore.getItemAsync(KEY, OPTIONS);
  if (!kept) return null;
  try {
    const value = JSON.parse(kept) as unknown;
    return valid(value) ? value : null;
  } catch {
    return null;
  }
};

export const savePairing = async (pairing: Pairing): Promise<void> => {
  const value = JSON.stringify(pairing);
  if (web) globalThis.localStorage?.setItem(KEY, value);
  else await SecureStore.setItemAsync(KEY, value, OPTIONS);
};

export const forgetPairing = async (): Promise<void> => {
  if (web) globalThis.localStorage?.removeItem(KEY);
  else await SecureStore.deleteItemAsync(KEY, OPTIONS);
};
