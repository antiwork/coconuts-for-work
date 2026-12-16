# Coconuts on Expo

The owner decided on 2026-12-16 to rebuild the phone app with Expo (React Native): "I'm not a fan of exact I think the
ui/ux is janky and don't trust it so we can go to expo. this will allow Android iOS and web". The work is issue #779.

`app/` is the Expo app for iPhone, Android and the web. `exact/` (`docs/exact.md`) stays until `app/` does all that it
does, and is removed after that, not before. The service on the Mac (`backend/`), the `coconuts` command, the relay
(`relay/`) and Coconut.app (`mac/`) do not change.

## What is in `app/` now (step 1)

- Expo SDK 58, React Native 0.88, React 19, TypeScript. `npx tsc --noEmit` checks it.
- **Pairing**, as Exact pairs: a one-time code (a rendezvous box on the relay that `coconuts member pair <code>` seals
  the setup into), or a pairing link `coconut://pair/<token>` of `coconuts member invite` pasted on the screen. Then
  Noise IKpsk2 with the ticket of the setup, `POST /v1/pair`, and the client token of the handshake. The pairing is kept
  under `coconut-pairing` in the same record as `exact/app.ts`: SecureStore on iPhone and Android, `localStorage` on
  the web. A 401 or the relay's `revoked` forgets it and shows the pairing screen.
- **Chats**, the one live screen: the company's name and the member's direct chats with the agents (name, last message,
  time, unread count, typing), from `GET /v1/team/rooms` with `X-Coconut-Team: direct`. It stays live with the long poll
  `GET /v1/updates?after=<cursor>&wait=20` and reads the chats again when the cursor moves, on `team_changed` and on
  `reset`. A lost connection retries from 1 to 30 seconds.
- The TypeScript that Exact already had is used, not rewritten: `exact/tunnel.ts` and `exact/crypto.ts` are imported in
  place (`metro.config.js` watches `../exact`, `tsconfig.json` includes the two files). They move into `app/` at step 8.
  `expo-crypto` gives `crypto.getRandomValues` on Hermes.
- The relay is `extra.relay` of `app.json` (the example company). A development build may point at another relay with
  `EXPO_PUBLIC_RELAY`; a release build never does. A setup that names another relay is refused, as in Exact.
- Ids: `com.acme.coconuts` on iPhone (`bundle_ids.phone`, the id of the app on TestFlight today) and
  `com.acme.coconuts.exact` on Android (`bundle_ids.exact`, the id of the Exact Android app), so a build installs as an
  update of the app people have. A build for a company writes its own ids and relay; that is step 7.

Run it: `cd app && npm ci && npx expo start` (`--web` for the browser, `i` for the iOS simulator).

The web build needs one change of the relay before it works in a normal browser: the relay sends no CORS headers, so a
browser refuses the requests of a page on another origin. Exact's web check had the same limit (docs/exact.md, "Live
data"). The socket is not affected. Until the relay answers `OPTIONS` and sends `Access-Control-Allow-Origin` for the
routes of a phone (`/v1/rendezvous/*`, `/v1/tunnels/*/client-ticket`), the web app is checked in Chromium without web
security.

### How step 1 was checked

A scratch service (`scripts/tests/e2e_support.py`) with the company Acme and its agent Juno, its tunnel sidecar
registered on a local relay (`wrangler dev` of `relay/`, behind an https tunnel, because a setup needs an https relay),
and a pairing link from `scripts/pairing.py`. The web build in Chrome (light and dark): the code screen, the link
pasted, the pairing, Chats with Juno, then a message of the member answered by the stand-in harness, which showed on
Chats with an unread count without a reload. Not checked: the iPhone simulator and a phone (Hermes rather than V8), and
the code path end to end (it needs the built `coconuts` command).

## Inventory of the Exact app

What `app/` must do before `exact/` goes. Each line names its section of `docs/exact.md` and the step of #779.

| Part | In Exact | Step |
|---|---|---|
| Pairing, the tunnel, the state and its updates, the cache for a launch without the Mac | `app.ts`, `tunnel.ts`, `crypto.ts` (Live data) | 1 (pairing, live updates); 2 (cache) |
| Chat, direct and group: rows, days, the New line, senders, quotes, photos and their viewer, background processes, Library pages, streaming, the working line, Stop, the queue, editing, model and effort, costs | `app.contract`, `parts.contract` (Photos, Group chats, Links in a chat) | 2 |
| Attachments and files, the Android `chat-file` module | `app.ts`, `modules` of `app.json` | 2 |
| The coconut that waits | `loader.contract` | 2 |
| The tab bar from the company's layouts, page tabs (HTML pages an agent writes), Library, All pages, Recent, Home | `space-layouts.ts` (The layouts of a company) | 3 |
| AI spend on Finance and its detail | `GET /v1/team/rooms/<room>/spend` | 3 |
| Settings, the company menu, seeing what another member sees | (What another member sees) | 3 |
| Notifications through the relay, the proof of the build (App Attest, Play Integrity), the iPhone notification service | `@exact/push`, `@exact/attestation`, `exact/notification-service/` | 4 |
| GitHub inbox and sign-in, the page of an issue | (Inbox) | 5 |
| The alert at the top of a tab | (The alert at the top) | 5 |
| The one bar and Ask, `POST /v1/decide` | `layout-map.ts` (One bar) | 5 |
| Share target (iPhone share extension, Android share) | `share_target` of `app.json` (Share sheet) | 5 |
| Home Screen widgets and the Live Activity | not built in Exact | 6 |
| Builds to TestFlight and Play Internal testing, signed updates, the fixture and the checks of the vision | `exact-testflight.yml`, `exact-updates.yml`, `updates/` (Build, Hot reload) | 7 |
| Remove `exact/`, its workflows, `scripts/exact-own-id.sh` | | 8 |

The Exact Mac build (`host.macos`, `exact-mac.yml`) has no Expo counterpart: Expo does not build for macOS. What happens to it
at step 8 is not settled here; Coconut.app (`mac/`) keeps the set-up window either way.

## Open questions for the owner

On #779. They do not block steps 1 to 6.

- Over-the-air updates: EAS Update, or the signed update server of this repository (`updates/`).
- Builds: EAS Build, or GitHub Actions as today.
- The Exact app on Android: from now on only small fixes go there.
