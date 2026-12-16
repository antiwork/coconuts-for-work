// The app reads the TypeScript of exact/ that it carries over (crypto.ts, tunnel.ts) where it stands, until exact/ is
// removed (docs/expo.md). Metro serves files outside the app only from the folders that it watches.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, '../exact')];
module.exports = config;
