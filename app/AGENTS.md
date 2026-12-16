# app/: the Coconuts app on Expo

The phone app for iPhone, Android and the web, on Expo (React Native). The plan, what is built and the inventory of what
is left: `docs/expo.md`. The rules of the repository (`AGENTS.md` at the root) hold here too.

- Expo changes with each SDK. Read the major version of `expo` in `package.json` and the docs of that version
  (`https://docs.expo.dev/versions/v<major>.0.0/`), not what you remember.
- Add a package with `npx expo install <package>`, so its version fits the SDK.
- Check with `npx tsc --noEmit`. Run it with `npx expo start` (`--web`, or `i` for the iOS simulator).
- `ios/` and `android/` are generated from `app.json` and config plugins: never edit them by hand, never commit them.
- The tunnel and the ciphers are `exact/tunnel.ts` and `exact/crypto.ts`, imported in place until `exact/` goes. Change
  them there, and keep the Exact app working while it ships.
- `src/mac.ts` is the connection to the Mac: pairing, requests, live updates. Screens read it and hold no network code.
- A development build may name another relay with `EXPO_PUBLIC_RELAY`; a release build reads only `extra.relay` of
  `app.json`.
