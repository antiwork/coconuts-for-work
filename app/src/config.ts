// The relay of the company that built this app. A pairing setup that names another relay is refused, as in exact/app.ts.
// `extra.relay` of app.json holds the example company; a build for a company writes its relay there. A development
// build may point at another relay with EXPO_PUBLIC_RELAY (a local relay for QA); a release build never does.
import Constants from 'expo-constants';

const built = String((Constants.expoConfig?.extra as { relay?: string } | undefined)?.relay ?? '');
const local = __DEV__ ? process.env.EXPO_PUBLIC_RELAY ?? '' : '';

export const RELAY = local || built;
export const RELAY_SOCKET = RELAY.replace(/^http/, 'ws');
