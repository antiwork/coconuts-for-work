import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { direct, Mac, pairDevice, type Pairing } from './mac';
import type { Setup } from './tunnel';

const web = Platform.OS === 'web';

export const keep = async (key: string, value: string | null): Promise<void> => {
  if (web) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } else if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
};

export const kept = async (key: string): Promise<string | null> => (web ? localStorage.getItem(key) : SecureStore.getItemAsync(key));

// A synchronous update prevents an old read from restoring the key after unpairing.
export const setBackgroundAccess = (key: string, enabled: boolean): void => {
  const value = SecureStore.getItem(key);
  if (value) SecureStore.setItem(key, value, {
    keychainAccessible: enabled ? SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY : SecureStore.WHEN_UNLOCKED,
  });
};

const SAVED = 'coconuts.pairing';

export const savedMac = async (): Promise<Mac | null> => {
  if (direct) return new Mac(null);
  const saved = await kept(SAVED);
  if (!saved) return null;
  try {
    return new Mac(JSON.parse(saved) as Pairing);
  } catch {
    return null;
  }
};

export const allowWidgetRefresh = (enabled: boolean) => setBackgroundAccess(SAVED, enabled);

export const forget = (): Promise<void> => keep(SAVED, null);

export const pair = async (setup: Setup, device: string): Promise<Mac> => {
  const pairing = await pairDevice(setup, device);
  await keep(SAVED, JSON.stringify(pairing));
  return new Mac(pairing);
};
