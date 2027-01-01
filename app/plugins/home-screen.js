// The Home Screen widget of the iPhone app (docs/app.md, Home Screen widgets). `expo prebuild` runs this: it copies
// `home-screen/` into the native project, adds the widget extension `CoconutHomeScreen` with the bundle id of the app and
// `.widgets`, embeds it, and gives the app and the extension one App Group, `group.<bundle id>`, where the app keeps what
// each widget shows (modules/coconut-widgets). Both Info.plists name the group in `CoconutAppGroup`. A build by cable
// (`-allowProvisioningUpdates`) registers the group and the App ID of the extension itself; a release build needs them
// on developer.apple.com (Identifiers). The widget of Android lives in modules/coconut-widgets/android, and only a tap on
// it needs something here (TAP, below).
// With `{ mac: true }` (the Mac build, plugins/mac.js) the extension builds for Mac Catalyst too, in the App Sandbox that
// macOS asks of each widget.
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withMainActivity, withXcodeProject } = require('expo/config-plugins');
const fs = require('node:fs');
const { catalyst } = require('./mac');
const path = require('node:path');

const NAME = 'CoconutHomeScreen';
const SOURCES = ['CoconutWidget.swift', 'TileFace.swift', 'LockFace.swift', 'Shapes.swift', 'Buttons.swift', 'Paint.swift', 'Reader.swift', 'WidgetChoice.swift'];
// AppIntentConfiguration, the way a person picks what a widget shows, needs iOS 17.
const TARGET = '17.0';

const appGroup = (bundle) => `group.${bundle}`;

const plist = (bundle) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>Coconuts</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
  <key>CoconutAppGroup</key><string>${appGroup(bundle)}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`;

const entitlements = (bundle, mac) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array><string>${appGroup(bundle)}</string></array>${mac ? `
  <key>com.apple.security.app-sandbox</key><true/>
  <key>com.apple.security.network.client</key><true/>` : ''}
</dict>
</plist>
`;

const withFiles = (config, mac) => withDangerousMod(config, ['ios', (config) => {
  const into = path.join(config.modRequest.platformProjectRoot, NAME);
  fs.mkdirSync(into, { recursive: true });
  for (const file of SOURCES) {
    const source = file === 'WidgetChoice.swift' ? 'modules/coconut-widgets/ios' : 'home-screen';
    fs.copyFileSync(path.join(config.modRequest.projectRoot, source, file), path.join(into, file));
  }
  fs.writeFileSync(path.join(into, `${NAME}-Info.plist`), plist(config.ios.bundleIdentifier));
  fs.writeFileSync(path.join(into, `${NAME}.entitlements`), entitlements(config.ios.bundleIdentifier, mac));
  return config;
}]);

const withAppGroup = (config) => withEntitlementsPlist(config, (config) => {
  const groups = new Set(config.modResults['com.apple.security.application-groups'] ?? []);
  groups.add(appGroup(config.ios.bundleIdentifier));
  config.modResults['com.apple.security.application-groups'] = [...groups];
  return config;
});

const withAppInfo = (config) => withInfoPlist(config, (config) => {
  config.modResults.CoconutAppGroup = appGroup(config.ios.bundleIdentifier);
  return config;
});

const withTarget = (config, mac) => withXcodeProject(config, (config) => {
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

  const target = project.addTarget(NAME, 'app_extension', NAME, `${bundle}.widgets`);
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
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
    });
    if (mac) catalyst(settings);
  }
  return config;
});

// Android can end the app and keep its activity among the recent ones. The next tap on a widget then makes the activity
// again with the link of its first start, and hands over the link of the tap before React Native and Expo take one, so the
// app would open the list, or the widget that had started it first. Until the activity is in front, the link of the tap
// takes the place of the first one, where `Linking.getInitialURL()` reads it. JavaScript hears each later link itself.
const ACTIVITY = 'class MainActivity : ReactActivity() {\n';
const TAP = `  // The link of a tap that starts an ended app again: app/plugins/home-screen.js.
  private var shown = false

  override fun onNewIntent(intent: android.content.Intent) {
    if (!shown) setIntent(intent)
    super.onNewIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    shown = true
  }

`;

const withTap = (config) => withMainActivity(config, (config) => {
  const { contents } = config.modResults;
  if (contents.includes(TAP)) return config;
  if (!contents.includes(ACTIVITY)) throw new Error(`MainActivity.kt has no "${ACTIVITY.trim()}" now. Put TAP in its class another way in app/plugins/home-screen.js.`);
  config.modResults.contents = contents.replace(ACTIVITY, ACTIVITY + TAP);
  return config;
});

module.exports = (config, { mac = false } = {}) => withTap(withTarget(withAppInfo(withAppGroup(withFiles(config, mac))), mac));
