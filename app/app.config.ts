import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import type { ExpoConfig } from "expo/config";

// Each value of a deployment comes from its company file, through `scripts/company.py`, as for each other part of
// Coconuts (docs/company.md). A clone without a company file builds the example company "Acme".
const root = resolve(__dirname, "..");
const company = JSON.parse(
  execFileSync(
    "python3",
    [
      "-c",
      "import json, sys; sys.path.insert(0, sys.argv[1]); import company; print(json.dumps(dict(company.values(company.load()))))",
      resolve(root, "scripts"),
    ],
    { encoding: "utf8" },
  ),
) as Record<string, string>;

// A build of the example company reaches no relay of a deployment, so only it can name a relay on this machine: the
// scratch service of `scripts/scratch.py`.
const example = new URL(company.relay_url).hostname.endsWith(".example");
const scratch = process.env.COCONUTS_SCRATCH_RELAY ?? "";
if (scratch && !example) throw new Error("COCONUTS_SCRATCH_RELAY is for a build of the example company only.");

// A release build has the ids of the installed apps, so it installs as their update: the iPhone app of the App Store
// (`bundle_ids.phone`) and the Android app (`bundle_ids.exact`). Each other build is a development build with its own
// ids, which installs beside them (docs/expo.md, "Ids and signing").
const release = process.env.COCONUTS_APP_VARIANT === "release";
if (release && example) throw new Error("A release build needs the company file of a deployment (docs/company.md).");
const suffix = release ? "" : ".dev";
const icon = "../exact/assets/icon-1024.png";

const config: ExpoConfig = {
  name: release ? "Coconuts" : "Coconuts Dev",
  slug: "coconuts",
  version: "1.0.0",
  orientation: "default",
  icon,
  scheme: release ? "coconut" : "coconut-dev",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: company.phone_id + suffix,
    appleTeamId: release ? company.apple_team_id : undefined,
    supportsTablet: true,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSCameraUsageDescription: "Reads the pairing QR code from your Mac to pair this iPhone.",
      ...(scratch ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {}),
    },
  },
  android: {
    package: company.exact_id + suffix,
    predictiveBackGestureEnabled: true,
    permissions: ["android.permission.CAMERA"],
  },
  web: { output: "single", bundler: "metro" },
  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      { image: icon, imageWidth: 120, backgroundColor: "#ffffff", dark: { backgroundColor: "#000000" } },
    ],
    "expo-secure-store",
    [
      "expo-camera",
      { cameraPermission: "Reads the pairing QR code from your Mac to pair this phone.", recordAudioAndroid: false },
    ],
    ...(scratch ? [["expo-build-properties", { android: { usesCleartextTraffic: true } }] as [string, unknown]] : []),
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: { relay: scratch || company.relay_url, linksHost: company.links_host ?? "" },
};

export default config;
