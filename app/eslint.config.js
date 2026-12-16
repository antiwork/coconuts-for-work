const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", "ios/*", "android/*", ".expo/*"],
    rules: {
      "object-shorthand": "error",
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
      "arrow-body-style": ["error", "as-needed"],
    },
  },
]);
