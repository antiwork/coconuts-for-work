// The tests against the scratch service (tests/scratch, `npm run test:scratch`): plain Node, with the real `fetch`
// and `WebSocket` of Node in place of the stand-ins of the React Native preset.
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/scratch/**/*.test.ts"],
  transform: { "\\.[jt]sx?$": ["babel-jest", { presets: ["babel-preset-expo"] }] },
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/$1" },
  modulePaths: ["<rootDir>/node_modules"],
};
