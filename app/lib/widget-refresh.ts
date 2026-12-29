import { BackgroundTaskResult, registerTaskAsync, unregisterTaskAsync } from 'expo-background-task';
import { defineTask } from 'expo-task-manager';
import { AppState, PixelRatio, Platform } from 'react-native';
import { homeScreen } from '../modules/coconut-widgets';
import { loadBento } from './data';
import { clearWidgets, publish, widgetRevision } from './home-screen';
import { Unpaired } from './mac';
import { allowWidgetRefresh, forgetCopy, savedMac } from './store';

const task = 'coconut-widget-refresh';
export const widgetScale = () => Math.min(3, Math.max(1, Math.round(PixelRatio.get())));

export const checkWidgetAccess = async () => {
  const pinned = (await homeScreen?.configured?.())?.length ?? 0;
  if (Platform.OS === 'ios' && AppState.currentState === 'active') allowWidgetRefresh(pinned > 0);
  return pinned > 0;
};

export const scheduleWidgets = async (paired: boolean): Promise<void> => {
  if (!homeScreen) return;
  if (paired) await registerTaskAsync(task, { minimumInterval: 15 });
  else await unregisterTaskAsync(task);
};

// The system decides when to wake the app. Never give a widget the pairing key.
export async function refreshWidgets() {
  if (!homeScreen?.configured || AppState.currentState === 'active') return;
  const start = widgetRevision();
  const pinned = await homeScreen.configured();
  if (!pinned.length) return;
  const mac = await savedMac();
  if (!mac) return;
  try {
    const bento = await loadBento(mac);
    if (start === widgetRevision()) await publish(mac, bento, homeScreen, widgetScale(), pinned);
  } catch (error) {
    if (!(error instanceof Unpaired)) throw error;
    if (start !== widgetRevision()) return;
    await clearWidgets(homeScreen);
    await forgetCopy();
  } finally {
    mac.close();
  }
}

if (homeScreen) {
  defineTask(task, async () => {
    try {
      await refreshWidgets();
      return BackgroundTaskResult.Success;
    } catch {
      // Keep the last snapshot when the Mac is offline or the key is locked.
      return BackgroundTaskResult.Failed;
    }
  });
}
