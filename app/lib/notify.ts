// Notifications on an iPhone and on Android (docs/app.md, Notifications). The relay sends them through APNs and FCM;
// the Mac, or the company with no Mac, seals the words for this phone, and the relay never sees them (lib/push.ts, lib/push-envelope.ts).
// - iPhone: a visible alert that the notification service (`notification-service/`) opens before iOS shows it.
// - Android: a data message of high priority, opened here in a background task and shown as a local notification.
// expo-notifications gives the permission, the token of the device (never Expo's push service) and the tap.
import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { attest, resetAttestation } from '../modules/coconut-attest';
import { publicKeyOf, random, noPause } from './crypto';
import { RELAY, Unpaired, type Mac } from './mac';
import { forget } from './store';
import { checkWidgetAccess, refreshWidgets } from './widget-refresh';
import { openNotification } from './push-envelope';
import { sessionOf, navigateOf } from './push';
import { dropRoute, pushFault, registerPush, relayOrDirect, unregisterPush, type PushConfig, type PushEnvironment, type RelayDeps } from './push';

const TASK = 'coconut-notification';
const CHANNEL = 'messages';
// The item that the notification service reads too: it must stay readable while the phone is locked, after the first
// unlock, and keep this service name and key (notification-service/NotificationService.swift).
const ITEM = 'coconut-push';
const OPTIONS: SecureStore.SecureStoreOptions = { keychainService: ITEM, keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

// A Mac (the Mac Catalyst build, plugins/mac.js) has no App Attest, so the relay gives it no route: it gets no notifications.
export const native = (Platform.OS === 'ios' && !Platform.isMacCatalyst) || Platform.OS === 'android';
// From the native build, not the JS bundle: an over-the-air update reaches builds of both kinds.
const appId = (): string => Application.applicationId ?? '';
// The APNs environment of the build, from its provisioning profile: `development` for a build by cable. A build from
// the App Store has no profile in it and is `production`.
const environment = async (): Promise<PushEnvironment> =>
  Platform.OS === 'android' ? 'fcm' : (await Application.getIosPushNotificationServiceEnvironmentAsync()) === 'development' ? 'development' : 'production';

const getItem = (): string | null => SecureStore.getItem(ITEM, OPTIONS);
const setItem = (value: string): void => SecureStore.setItem(ITEM, value, OPTIONS);
// A registration can finish after the member unpairs, or after a different member pairs.
const revoked = new WeakSet<Mac>();
const writes = new Set<Promise<unknown>>();
const deps = (mac?: Mac): RelayDeps => ({
  relay: RELAY, appId: appId(), attest, resetAttestation, get: getItem, random,
  set: (value) => { if (mac && !revoked.has(mac)) setItem(value); },
  fetch: (url, init) => fetch(url, init),
  keys: async () => {
    const privateKey = random(32);
    return { privateKey, publicKey: await publicKeyOf(privateKey) };
  },
});

const show = async (data: string): Promise<void> => {
  const alert = await openNotification(data, getItem(), deviceOf(), Date.now(), noPause);
  if (alert === 'widgets') return refreshWidgets();
  if (!alert || Platform.OS !== 'android') return;
  await Notifications.scheduleNotificationAsync({
    identifier: alert.tag,
    content: { title: alert.title, body: alert.body, data: { navigate: alert.navigate } },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
  });
};
const deviceOf = (): string => {
  try {
    return (JSON.parse(getItem() ?? '') as { deviceId?: string }).deviceId ?? '';
  } catch {
    return '';
  }
};
// The data of a message, as push-envelope reads it: the map of the FCM message as one JSON text.
const dataOf = (value: unknown): string | null => {
  const given = value as { data?: unknown; dataString?: unknown } | null;
  if (typeof given?.dataString === 'string') return given.dataString;
  const map = (given?.data ?? given) as { dataString?: unknown; coconut_encrypted?: unknown } | null;
  if (typeof map?.dataString === 'string') return map.dataString;
  return typeof map?.coconut_encrypted === 'string' ? JSON.stringify(map) : null;
};

if (native) {
  TaskManager.defineTask<unknown>(TASK, async ({ data, error }) => {
    if (error) return;
    const found = dataOf(data);
    if (found) await show(found);
  });
  Notifications.registerTaskAsync(TASK).catch(() => undefined);
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

// Registers this phone with the relay and the company, once at each start of the bento and at each new token. A phone
// that refuses the alerts of a Mac, or a Mac before `device_id`, gets none, and the app works as before.
const subscriptions = new WeakMap<Mac, boolean>();
export const register = async (mac: Mac, changed?: Notifications.DevicePushToken, resume = false): Promise<string> => {
  if (!native) return '';
  const widgets = await checkWidgetAccess().catch(() => false);
  if (revoked.has(mac) || (resume && subscriptions.get(mac) === widgets)) return '';
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Messages', importance: Notifications.AndroidImportance.HIGH });
  }
  // A company with no Mac sends only quiet signals, which need no permission. A Mac also sends alerts: ask one time,
  // when the first widget is on the Home Screen.
  if (!mac.hosted) {
    let permission = await Notifications.getPermissionsAsync();
    if (widgets && !changed && permission.status === 'undetermined') permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return 'Notifications are off for Coconuts in Settings.';
  }
  const device = changed ?? await Notifications.getDevicePushTokenAsync();
  if (revoked.has(mac)) return '';
  const config = await mac.get<PushConfig & { device_id?: string }>('/v1/push/config');
  if (!config.device_id) return 'Your Mac does not send notifications to this app yet. Update Coconuts on the Mac.';
  const token = String(device.data);
  const env = await environment();
  if (revoked.has(mac)) return '';
  const route = await relayOrDirect(deps(mac), config.device_id, token, env, config, true, Date.now());
  if (revoked.has(mac)) return '';
  if (!route) return pushFault() || 'The relay gave no route.';
  const subscription = env === 'fcm' ? { android: { token, appId: appId() } } : { apple: { deviceToken: token, appId: appId() } };
  const write = registerPush((method, path, body) => mac.send(method, path, body), subscription, config, env, route, widgets);
  writes.add(write);
  try { await write; subscriptions.set(mac, widgets); } finally { writes.delete(write); }
  return '';
};

// New tokens: the phone registers again.
export const onToken = (mac: Mac): (() => void) => {
  if (!native) return () => undefined;
  // Asking Expo for a token inside this listener triggers the listener again.
  const heard = Notifications.addPushTokenListener((device) => {
    register(mac, device).catch(() => undefined);
  });
  return () => heard.remove();
};

export const onTap = (open: (id: string) => void): (() => void) => {
  if (!native) return () => undefined;
  const opened = (response: Notifications.NotificationResponse | null): void => {
    const id = sessionOf(navigateOf(response?.notification.request));
    if (id) {
      Notifications.clearLastNotificationResponse();
      open(id);
    }
  };
  opened(Notifications.getLastNotificationResponse());
  const heard = Notifications.addNotificationResponseReceivedListener(opened);
  // Android with the app open: the data message comes here, and is shown the same way.
  const received = Platform.OS === 'android'
    ? Notifications.addNotificationReceivedListener((notification) => {
      if (notification.request.trigger && (notification.request.trigger as { type?: string }).type === 'push') {
        const found = dataOf((notification.request.trigger as { remoteMessage?: unknown }).remoteMessage ?? notification.request.content.data);
        if (found) show(found).catch(() => undefined);
      }
    })
    : null;
  return () => {
    heard.remove();
    received?.remove();
  };
};

// Clear the key before the pairing. If storage fails, keep the same connection and notification route.
// `gone`: the company let this device go already, with its account.
export const disconnectPhone = async (mac: Mac, gone = false): Promise<void> => {
  // A company with no Mac first hears that the device leaves: its last one takes the data along. A device that it
  // already removed, or a company that is gone, answers Unpaired. A server that does not know the company answers 404.
  if (mac.hosted && !gone) await mac.send('DELETE', '/v1/device', {}).catch((error) => { if (!(error instanceof Unpaired) && error?.status !== 404) throw error; });
  const key = native ? getItem() : null;
  revoked.add(mac);
  try {
    if (key) setItem('');
    await forget();
  } catch (error) {
    revoked.delete(mac);
    if (key) setItem(key);
    throw error;
  }
  if (!native) return mac.close();
  // The pairing screen can open while the old Mac and the relay remove the route.
  Promise.all([
    dropRoute({ ...deps(), get: () => key }),
    Promise.allSettled(writes).then(() => unregisterPush((method, path, body) => mac.send(method, path, body))),
  ]).catch(() => undefined).finally(() => mac.close());
};
