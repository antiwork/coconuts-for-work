import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const config: ExpoConfig = {
  name: 'Coconuts',
  slug: 'coconuts',
  scheme: 'coconut',
  version: '1.0.0',
  runtimeVersion: '2',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: company.bundle_ids?.exact ?? 'com.acme.coconuts.exact',
    appleTeamId: company.apple_team_id,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: company.bundle_ids?.exact ?? 'com.acme.coconuts.exact',
    adaptiveIcon: { backgroundColor: '#FFFFFF', foregroundImage: './assets/icon.png' },
  },
  web: { favicon: './assets/favicon.png' },
  plugins: ['expo-secure-store', ['expo-camera', { cameraPermission: 'Coconuts reads the pairing code of your Mac.', recordAudioAndroid: false, microphonePermission: false }]],
  updates: real && updates
    ? { url: `${updates.url}/manifest`, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0, codeSigningCertificate: certificate, codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' } }
    : { enabled: false },
};

export default config;
