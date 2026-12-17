import { BackgroundTaskResult, registerTaskAsync, unregisterTaskAsync } from 'expo-background-task';
import { defineTask } from 'expo-task-manager';
import { AppState, PixelRatio, Platform } from 'react-native';
import { homeScreen } from '../modules/coconut-widgets';
import { loadBento } from './data';
import { clearWidgets, publish, widgetRevision } from './home-screen';
import { Unpaired } from './mac';
import { allowWidgetRefresh, savedMac } from './store';

const task = 'coconut-widget-refresh';
export const widgetScale = () => Math.min(3, Math.max(1, Math.round(PixelRatio.get())));

// Give only iPhones with a pinned widget access after the first unlock.
export const checkWidgetAccess = async () => {
  if (Platform.OS !== 'ios' || !homeScreen?.configured) return;
  const pinned = await homeScreen.configured();
  if (AppState.currentState === 'active') allowWidgetRefresh(pinned.length > 0);
};

export const scheduleWidgets = async (paired: boolean): Promise<void> => {
  if (!homeScreen) return;
  if (paired) await registerTaskAsync(task, { minimumInterval: 15 });
  else await unregisterTaskAsync(task);
};

// The system decides when to wake the app. Never give a widget the pairing key.
async function refresh() {
  if (!homeScreen?.configured || AppState.currentState === 'active') return;
  const start = widgetRevision();
  const pinned = await homeScreen.configured();
  if (!pinned.length) return;
  const mac = await savedMac();
  if (!mac) return;
  try {
    const bento = await loadBento(mac, null);
    if (start === widgetRevision()) await publish(mac, bento, homeScreen, widgetScale(), pinned);
  } catch (error) {
    if (!(error instanceof Unpaired)) throw error;
    if (start === widgetRevision()) await clearWidgets(homeScreen);
  } finally {
    mac.close();
  }
}

if (homeScreen) {
  defineTask(task, async () => {
    try {
      await refresh();
      return BackgroundTaskResult.Success;
    } catch {
      // Keep the last snapshot when the Mac is offline or the key is locked.
      return BackgroundTaskResult.Failed;
    }
  });
}
