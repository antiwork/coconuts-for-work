// The notification service extension of the iPhone app, and the entitlements that it and App Attest need
// (docs/app.md, Notifications). `expo prebuild` runs this: it copies `notification-service/` into the native project,
// adds the target `CoconutNotificationService` with the bundle id of the app and `.notifications`, embeds it, and gives
// the app and the extension the one Keychain group of the app, so the extension reads the key that the app keeps
// (lib/notify.ts). The App ID and the profile of the extension must have Push Notifications and App Attest
// (developer.apple.com, Identifiers).
const { withDangerousMod, withEntitlementsPlist, withXcodeProject } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const NAME = 'CoconutNotificationService';
const SOURCES = ['NotificationService.swift', 'NotificationContent.swift', 'PushEnvelope.swift'];
// HPKE of CryptoKit needs iOS 17. An older iPhone shows the fixed text of the relay.
const TARGET = '17.0';

const group = (bundle) => `$(AppIdentifierPrefix)${bundle}`;

const plist = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>${NAME}</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key><string>$(PRODUCT_MODULE_NAME).NotificationService</string>
  </dict>
</dict>
</plist>
`;

const entitlements = (bundle) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>keychain-access-groups</key>
  <array><string>${group(bundle)}</string></array>
</dict>
</plist>
`;

const withFiles = (config) => withDangerousMod(config, ['ios', (config) => {
  const into = path.join(config.modRequest.platformProjectRoot, NAME);
  fs.mkdirSync(into, { recursive: true });
  for (const file of SOURCES) fs.copyFileSync(path.join(config.modRequest.projectRoot, 'notification-service', file), path.join(into, file));
  fs.writeFileSync(path.join(into, `${NAME}-Info.plist`), plist());
  fs.writeFileSync(path.join(into, `${NAME}.entitlements`), entitlements(config.ios.bundleIdentifier));
  return config;
}]);

// The app: the same Keychain group (its default one, so what it kept before stays readable). App Attest's
// environment comes from app.config.ts, with the APNs one.
const withAppEntitlements = (config) => withEntitlementsPlist(config, (config) => {
  const bundle = config.ios.bundleIdentifier;
  const groups = new Set(config.modResults['keychain-access-groups'] ?? []);
  groups.add(group(bundle));
  config.modResults['keychain-access-groups'] = [...groups];
  return config;
});

const withTarget = (config) => withXcodeProject(config, (config) => {
  const project = config.modResults;
  if (project.pbxTargetByName(NAME)) return config;
  const objects = project.hash.project.objects;
  objects.PBXTargetDependency = objects.PBXTargetDependency ?? {};
  objects.PBXContainerItemProxy = objects.PBXContainerItemProxy ?? {};

  const bundle = config.ios.bundleIdentifier;
  const files = [...SOURCES, `${NAME}-Info.plist`, `${NAME}.entitlements`];
  const made = project.addPbxGroup(files, NAME, NAME);
  const main = project.getFirstProject().firstProject.mainGroup;
  project.addToPbxGroup(made.uuid, main);

  const target = project.addTarget(NAME, 'app_extension', NAME, `${bundle}.notifications`);
  project.addBuildPhase(SOURCES, 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);

  const configurations = project.pbxXCBuildConfigurationSection();
  const app = project.getFirstTarget().firstTarget;
  const appList = project.pbxXCConfigurationList()[app.buildConfigurationList];
  const appSettings = appList.buildConfigurations.map((c) => configurations[c.value]?.buildSettings).find(Boolean) ?? {};
  for (const key of Object.keys(configurations)) {
    const settings = configurations[key].buildSettings;
    if (!settings || settings.PRODUCT_NAME !== `"${NAME}"`) continue;
    Object.assign(settings, {
      CODE_SIGN_ENTITLEMENTS: `${NAME}/${NAME}.entitlements`,
      CODE_SIGN_STYLE: 'Automatic',
      CURRENT_PROJECT_VERSION: appSettings.CURRENT_PROJECT_VERSION ?? '1',
      DEVELOPMENT_TEAM: appSettings.DEVELOPMENT_TEAM ?? config.ios.appleTeamId ?? '""',
      IPHONEOS_DEPLOYMENT_TARGET: TARGET,
      MARKETING_VERSION: appSettings.MARKETING_VERSION ?? config.version ?? '1.0.0',
      SWIFT_VERSION: '5.0',
      TARGETED_DEVICE_FAMILY: '"1,2"',
    });
  }
  return config;
});

module.exports = (config) => withTarget(withAppEntitlements(withFiles(config)));
