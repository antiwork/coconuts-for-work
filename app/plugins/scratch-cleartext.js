// A scratch company has its relay and its updates on this Mac, over http, and a phone on the cable reaches them through
// `adb reverse` (scripts/app.py android). A release build of Android refuses http unless the manifest allows it, so
// app.config.ts adds this plugin only when the relay of the company is http: never for a company with a real relay.
const { withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) => withAndroidManifest(config, (mod) => {
  mod.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
  return mod;
});
