import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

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
