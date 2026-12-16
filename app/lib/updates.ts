import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState } from 'react-native';

let checking = false;
let downloaded: string | undefined;

const take = async (): Promise<void> => {
  if (!Updates.isEnabled || checking) return;
  checking = true;
  try {
    const update = await Updates.checkForUpdateAsync();
    if (update.isAvailable && update.manifest.id !== downloaded) {
      // Expo applies the download on the next launch.
      const result = await Updates.fetchUpdateAsync();
      if (result.isNew) downloaded = result.manifest.id;
    }
  } catch {
    return;
  } finally {
    checking = false;
  }
};

export const useUpdates = (): void => {
  useEffect(() => {
    take();
    const timer = setInterval(take, 30000);
    const heard = AppState.addEventListener('change', (state) => {
      if (state === 'active') take();
    });
    return () => {
      clearInterval(timer);
      heard.remove();
    };
  }, []);
};

export const build = (): string => {
  const at = Updates.createdAt ? Updates.createdAt.toISOString().slice(0, 16).replace('T', ' ') : 'dev';
  return `${Updates.runtimeVersion ?? ''} · ${Updates.isEmbeddedLaunch ? 'built in' : 'update'} ${at} UTC`;
};
