const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

const config = getDefaultConfig(__dirname);

// The logic that the app shares with the Exact app is in `exact/` (lib/core.ts, docs/expo.md "What carries over").
// Those files are outside this project, so Metro watches them and resolves what they need from here.
config.watchFolders = [path.resolve(__dirname, "../exact")];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];
config.resolver.blockList = [/\/exact\/\.exact\/.*/, /\/exact\/node_modules\/.*/];

module.exports = config;
