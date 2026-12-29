// The Mac build of the app (docs/app.md, "The Mac app and desktop widgets"). `scripts/app.py mac` sets COCONUTS_MAC=1,
// and app.config.ts adds this plugin only then. The iPhone project builds for the Mac with Mac Catalyst, so the widget
// extension of plugins/home-screen.js goes into the widget gallery of the Mac: on the desktop and in Notification Center.
// It is a Mac app of its own, which a script builds and installs. The iPad app on a Mac comes only from the App Store.
//
// - The Mac build compiles React Native and Expo's modules from source. Expo's precompiled modules have no Mac Catalyst
//   part, and the one of React Native's frameworks has a layout that codesign refuses ("bundle format is ambiguous").
// - React Native's Mac Catalyst settings go on in the Podfile, and the pods take the iOS version of the app.
// - expo-camera and expo-iap are left out (LEFT_OUT, below).
// - Reanimated 4.7 needs a shim to build for Mac Catalyst (SHIM, below).
// - The app runs in the App Sandbox, as each app of a Mac with a widget does, and may reach the network.
const { withDangerousMod, withEntitlementsPlist, withPodfile, withPodfileProperties, withXcodeProject } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const CATALYST = ':mac_catalyst_enabled => false';
const SHIMS = 'MacCatalyst';
const HOOK = 'post_install do |installer|';
const MODULES = '  use_expo_modules!\n';
// expo-camera does not build for Mac Catalyst (VisionKit's scanner is not on a Mac). The app takes a pasted invite there.
// A Mac app that a script installs has no store, so expo-iap has nothing to sell.
const LEFT_OUT = ['expo-camera', 'expo-iap'];
// Most pods ask for iOS 15.1. Mac Catalyst has no version of macOS for it, so Xcode takes macOS 10.15, which it no longer
// builds for. On a Mac the pods take the iOS version of the app.
const PODS = `
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |setting|
        setting.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = podfile_properties['ios.deploymentTarget'] || '16.4'
      end
    end
    installer.pods_project.targets.select { |target| target.name == 'RNReanimated' }.each do |target|
      target.build_configurations.each do |setting|
        setting.build_settings['HEADER_SEARCH_PATHS'] = ['"$(PODS_ROOT)/../${SHIMS}"', '$(inherited)']
      end
    end`;
// Reanimated 4.7 imports AppKit wherever the header exists, and a build for Mac Catalyst sees it: its Rect and Point then
// clash with those of React Native. An empty AppKit.h, found first, keeps it to UIKit. Reanimated 4.8 asks TARGET_OS_OSX
// instead; this goes when Expo takes that version.
const SHIM = '// Empty: Reanimated takes UIKit on Mac Catalyst (plugins/mac.js).\n';

const catalyst = (settings) => Object.assign(settings, {
  SUPPORTS_MACCATALYST: 'YES',
  SUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD: 'NO',
  // The Mac app keeps the bundle ID of the iPhone app, so one App ID, App Group and store record serve both.
  DERIVE_MACCATALYST_PRODUCT_BUNDLE_IDENTIFIER: 'NO',
});

const withShim = (config) => withDangerousMod(config, ['ios', (config) => {
  const into = path.join(config.modRequest.platformProjectRoot, SHIMS, 'AppKit');
  fs.mkdirSync(into, { recursive: true });
  fs.writeFileSync(path.join(into, 'AppKit.h'), SHIM);
  return config;
}]);

const withSource = (config) => withPodfileProperties(config, (config) => {
  config.modResults.EXPO_USE_PRECOMPILED_MODULES = 'false';
  config.modResults['ios.buildReactNativeFromSource'] = 'true';
  return config;
});

const withCatalystPods = (config) => withPodfile(config, (config) => {
  for (const line of [CATALYST, HOOK, MODULES]) {
    if (!config.modResults.contents.includes(line)) throw new Error(`The Podfile has no "${line}".`);
  }
  config.modResults.contents = config.modResults.contents
    .replace(CATALYST, ':mac_catalyst_enabled => true')
    .replace(HOOK, HOOK + PODS)
    .replace(MODULES, `  use_expo_modules!({ exclude: ${JSON.stringify(LEFT_OUT)} })\n`);
  return config;
});

const withSandbox = (config) => withEntitlementsPlist(config, (config) => {
  Object.assign(config.modResults, {
    'com.apple.security.app-sandbox': true,
    'com.apple.security.network.client': true,
  });
  return config;
});

const withApp = (config) => withXcodeProject(config, (config) => {
  const project = config.modResults;
  const configurations = project.pbxXCBuildConfigurationSection();
  const app = project.getFirstTarget().firstTarget;
  for (const { value } of project.pbxXCConfigurationList()[app.buildConfigurationList].buildConfigurations) {
    catalyst(configurations[value].buildSettings);
  }
  return config;
});

module.exports = (config) => withApp(withSandbox(withShim(withCatalystPods(withSource(config)))));
module.exports.catalyst = catalyst;
