import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExpoConfig } from 'expo/config';

const root = join(__dirname, '..');
const named = process.env.COCONUTS_COMPANY ?? join(root, 'company.json');
const company = JSON.parse(readFileSync(existsSync(named) ? named : join(root, 'company.example.json'), 'utf8'));
const updates = company.app_updates as { url: string; certificate: string } | undefined;
const real = !String(company.relay.url).endsWith('.example');

let certificate: string | undefined;
if (real && updates) {
  mkdirSync(join(__dirname, '.company'), { recursive: true });
  certificate = './.company/certificate.pem';
  writeFileSync(join(__dirname, certificate), updates.certificate);
}

// Firebase gives each company its own google-services.json; the release build writes it here from a secret. A Mac keeps
// it beside its company file (~/.config/coconuts/google-services.json), and a build by cable takes it from there.
const firebase =
  process.env.COCONUTS_GOOGLE_SERVICES ??
  [join(__dirname, '.company', 'google-services.json'), join(dirname(named), 'google-services.json')].find(existsSync) ??
  '';
// APNs: 'production' for a build of the App Store, 'development' for a build by cable (scripts/app.py iphone), whose
// profile allows only that one. App Attest stays 'production' in both, as Apple allows, so the relay needs no
// development attestation.
// A build for a store (scripts/app.py ipa, store, aab, play) is the app of the store record: the bundle ID `phone` of the company
// file, with the version and the build number (Android: the version code) that the script gives. A build by cable keeps the ID `exact`.
const store = process.env.COCONUTS_STORE === '1';
const bundle = (store ? company.bundle_ids?.phone : company.bundle_ids?.exact) ?? 'com.acme.coconuts.exact';
const pushEnvironment = process.env.COCONUTS_PUSH_ENVIRONMENT === 'development' ? 'development' : 'production';
// The Mac build (scripts/app.py mac): the same app with Mac Catalyst, for widgets on the desktop of a Mac (plugins/mac.js).
// A Mac has no App Attest, so the relay gives it no notifications: it has no notification service and no App Attest.
const mac = process.env.COCONUTS_MAC === '1';

const config: ExpoConfig = {
  name: 'Coconuts',
  slug: 'coconuts',
  scheme: 'coconut',
  version: (store && process.env.COCONUTS_STORE_VERSION) || '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    runtimeVersion: '9',
    bundleIdentifier: bundle,
    ...(store && process.env.COCONUTS_STORE_BUILD ? { buildNumber: process.env.COCONUTS_STORE_BUILD } : {}),
    appleTeamId: company.apple_team_id,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    // macOS puts a square picture on a gray plate. An Icon Composer file fills the shape, in each icon style.
    ...(mac ? { icon: './assets/AppIcon.icon' } : {}),
    entitlements: mac ? {} : { 'com.apple.developer.devicecheck.appattest-environment': 'production' },
  },
  android: {
    runtimeVersion: '8',
    package: bundle,
    ...(store && process.env.COCONUTS_STORE_VERSION_CODE ? { versionCode: Number(process.env.COCONUTS_STORE_VERSION_CODE) } : {}),
    adaptiveIcon: { backgroundColor: '#FFFFFF', foregroundImage: './assets/icon.png' },
    ...(existsSync(firebase) ? { googleServicesFile: firebase } : {}),
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-secure-store',
    'expo-background-task',
    ['expo-camera', { cameraPermission: 'Coconuts reads the QR code of an invite.', recordAudioAndroid: false, microphonePermission: false }],
    ...(mac ? [] : [
      ['expo-notifications', { mode: pushEnvironment, defaultChannel: 'messages', enableBackgroundRemoteNotifications: true }],
      './plugins/notification-service.js',
      './plugins/purchases.js',
    ]),
    ['./plugins/home-screen.js', { mac }],
    ...(mac ? ['./plugins/mac.js'] : []),
    ...(String(company.relay.url).startsWith('http://') ? ['./plugins/scratch-cleartext.js'] : []),
  ],
  updates: real && updates
    ? { url: `${updates.url}/manifest`, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0, codeSigningCertificate: certificate, codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' } }
    : { enabled: false },
};

export default config;
