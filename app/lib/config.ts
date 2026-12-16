import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as { relay?: string };

// The relay of the company that built this app (app.config.ts). A phone reaches this relay and no other.
export const RELAY = extra.relay ?? "";
