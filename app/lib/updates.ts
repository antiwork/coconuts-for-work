import * as Notifications from 'expo-notifications';
import * as Updates from 'expo-updates';
import { useEffect, useEffectEvent, useRef } from 'react';
import { AppState, Linking } from 'react-native';
import type { Bento } from './data';

const fiveMinutes = 5 * 60 * 1000;

// Both native APIs keep old taps. Only a change during this trip to the background matters.
const lastTap = async () => {
  const notification = Notifications.getLastNotificationResponse()?.notification.request.identifier;
  return JSON.stringify([notification, await Linking.getInitialURL()]);
};

export const useUpdates = (idle: Bento | null) => {
  const { isUpdatePending, downloadedUpdate, isChecking, isDownloading } = Updates.useUpdates();
  const away = useRef<number | null>(null);
  const previous = useRef<Promise<string | null> | null>(null);
  const waiting = useRef<{ before: Bento; at: number } | null>(null);
  const cancel = () => {
    away.current = null;
    waiting.current = null;
  };

  const resume = useEffectEvent(async (elapsed: number) => {
    if (isChecking || isDownloading) return;
    if (isUpdatePending && idle && elapsed >= fiveMinutes) {
      waiting.current = { before: idle, at: Date.now() };
      return;
    }
    try {
      const update = await Updates.checkForUpdateAsync();
      if (update.isAvailable && update.manifest.id !== downloadedUpdate?.updateId) await Updates.fetchUpdateAsync();
    } catch {
      // Keep the current version offline. The next resume checks again.
    }
  });

  useEffect(() => {
    if (!Updates.isEnabled) return;
    const heard = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        waiting.current = null;
        away.current = Date.now();
        previous.current = lastTap().catch(() => null);
      }
      if (state === 'active' && away.current !== null) {
        resume(Date.now() - away.current);
        away.current = null;
      }
    });
    // A tap can arrive before the app becomes active or while it reads the bento.
    const link = Linking.addEventListener('url', cancel);
    const tap = Notifications.addNotificationResponseReceivedListener(cancel);
    return () => {
      cancel();
      heard.remove();
      link.remove();
      tap.remove();
    };
  }, []);

  useEffect(() => {
    const pending = waiting.current;
    if (!pending || pending.before === idle) return;
    if (!idle || !isUpdatePending) return cancel();
    Promise.all([previous.current, lastTap()]).then(([before, after]) => {
      if (waiting.current !== pending) return;
      cancel();
      if (before !== after) return;
      if (AppState.currentState === 'active' && Date.now() - pending.at < 2000) return Updates.reloadAsync();
    }).catch(() => undefined);
  }, [idle, isUpdatePending]);

  return cancel;
};

export const build = (): string => {
  const at = Updates.createdAt ? Updates.createdAt.toISOString().slice(0, 16).replace('T', ' ') : 'dev';
  return `${Updates.runtimeVersion ?? ''} · ${Updates.isEmbeddedLaunch ? 'built in' : 'update'} ${at} UTC`;
};
