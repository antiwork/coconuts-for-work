// expo-iap takes a Swift package, which Xcode gets from GitHub while it builds. This puts the lock of that package in the
// project, so each build has the same code, also on a Mac where Xcode may not choose a version.
const { withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const PIN = { version: '4.5.3', revision: '3e9f9c9ab8a433f69e088726aecd97ab61feb502' };

module.exports = (config) => withDangerousMod(config, ['ios', (config) => {
  const { apple } = require('expo-iap/openiap-versions.json');
  if (apple !== PIN.version) throw new Error(`expo-iap takes openiap ${apple} now. Put that version and its revision in app/plugins/purchases.js.`);
  const { platformProjectRoot, projectName } = config.modRequest;
  const into = path.join(platformProjectRoot, `${projectName}.xcworkspace`, 'xcshareddata', 'swiftpm');
  fs.mkdirSync(into, { recursive: true });
  fs.writeFileSync(path.join(into, 'Package.resolved'), JSON.stringify({ version: 2,
    pins: [{ identity: 'openiap', kind: 'remoteSourceControl', location: 'https://github.com/hyodotdev/openiap.git', state: PIN }] }, null, 2) + '\n');
  return config;
}]);
