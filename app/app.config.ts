import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ExpoConfig } from 'expo/config';

const root = join(__dirname, '..');
// The same places as scripts/company.py source(): COCONUTS_COMPANY, company.json of the checkout, then the one of the Mac.
const places = process.env.COCONUTS_COMPANY
  ? [process.env.COCONUTS_COMPANY]
  : [join(root, 'company.json'), join(homedir(), '.config/coconuts/company.json')];
const named = places.find((path) => existsSync(path));
const company = JSON.parse(readFileSync(named ?? join(root, 'company.example.json'), 'utf8'));
const updates = company.app_updates as { url: string; certificate: string } | undefined;
const real = !String(company.relay.url).endsWith('.example');

let certificate: string | undefined;
if (real && updates) {
  mkdirSync(join(__dirname, '.company'), { recursive: true });
  certificate = './.company/certificate.pem';
  writeFileSync(join(__dirname, certificate), updates.certificate);
}

// Firebase gives each company its own google-services.json; the release build writes it here from a secret.
const firebase = process.env.COCONUTS_GOOGLE_SERVICES ?? join(__dirname, '.company', 'google-services.json');
// APNs: 'production' for TestFlight and the App Store, 'development' for a build by cable (scripts/app.py iphone), whose
// profile allows only that one. App Attest stays 'production' in both, as Apple allows, so the relay needs no
// development attestation.
const pushEnvironment = process.env.COCONUTS_PUSH_ENVIRONMENT === 'development' ? 'development' : 'production';

const config: ExpoConfig = {
  name: 'Coconuts',
  slug: 'coconuts',
  scheme: 'coconut',
  version: '1.0.0',
  runtimeVersion: '3',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: company.bundle_ids?.exact ?? 'com.acme.coconuts.exact',
    appleTeamId: company.apple_team_id,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    entitlements: { 'com.apple.developer.devicecheck.appattest-environment': 'production' },
  },
  android: {
    package: company.bundle_ids?.exact ?? 'com.acme.coconuts.exact',
    adaptiveIcon: { backgroundColor: '#FFFFFF', foregroundImage: './assets/icon.png' },
    ...(existsSync(firebase) ? { googleServicesFile: firebase } : {}),
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-secure-store',
    ['expo-camera', { cameraPermission: 'Coconuts reads the pairing code of your Mac.', recordAudioAndroid: false, microphonePermission: false }],
    ['expo-notifications', { mode: pushEnvironment, defaultChannel: 'messages' }],
    './plugins/notification-service.js',
    './plugins/home-screen.js',
    ...(String(company.relay.url).startsWith('http://') ? ['./plugins/scratch-cleartext.js'] : []),
  ],
  updates: real && updates
    ? { url: `${updates.url}/manifest`, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0, codeSigningCertificate: certificate, codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' } }
    : { enabled: false },
};

export default config;
