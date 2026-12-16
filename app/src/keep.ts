// What the phone keeps across launches: the pairing, in the Keychain on iPhone and the Keystore on Android
// (expo-secure-store). The web has no such store, so a browser keeps it in localStorage, as a web app can.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export const keep = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string): Promise<void> {
    if (Platform.OS === 'web') return globalThis.localStorage?.setItem(key, value);
    await SecureStore.setItemAsync(key, value);
  },
  async forget(key: string): Promise<void> {
    if (Platform.OS === 'web') return globalThis.localStorage?.removeItem(key);
    await SecureStore.deleteItemAsync(key);
  },
};
