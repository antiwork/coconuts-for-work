# Coconuts on Expo

`app/` is the app of Coconuts for iPhone, Android and the web, built with Expo (VISION.md, "What is decided", 11). It
replaces the app in `exact/`, which stays as it is until this app has what the steps below name. The service
(`backend/`), the relay (`relay/`), the links Worker (`links/`), the `coconuts` command and Coconut.app (`mac/`) do not
change for the move.

**Read this first: `main` got another `app/` while this one was built.** On 2026-12-16 the owner's own session put
a much smaller Expo app on `main` (`docs/app.md`: one file of screens, the crypto over the noble libraries, signed
updates over the air from a static folder, no router, no tests). This pull request was built beside it, in the same
folder, without knowing. The two must become one, and that is the owner's choice, not this file's. Section 12 says
what each has that the other lacks and proposes how to join them. Until then nothing here replaces what is on
`main`.

This file is the plan of the move and the inventory behind it. It says what `app/` has today, what the Exact app has
that `app/` must have or must not have, which native part each thing needs, and in which order the rest comes.

- Expo SDK 58 (`expo ~58.1.3`, React Native 0.88.2, React 19.3.0, `expo-router ~58.1.0`), the New Architecture, the
  React Compiler and typed routes on. Node 22.
- The native folders `app/ios` and `app/android` are made by `expo prebuild` and are not in the repository.
- A build with no company file is the made-up company of `company.example.json`: "Coconuts Dev",
  `com.acme.coconuts.dev` on an iPhone and `com.acme.coconuts.exact.dev` on Android, the scheme `coconut-dev`.

## Contents

1. What the app is
2. What `app/` has today
3. Run it, and test it against a scratch Mac
4. What carries over from `exact/`
5. The Exact app, screen by screen
6. Native capabilities
7. The company, the ids and what an update keeps
8. Tests and CI
9. The steps that follow
10. Open questions, with a recommendation for each
11. What a person must do
12. The two apps in `app/`
13. No Settings screen

## 1. What the app is

There is one thing in the app: a session with an agent (VISION.md, "What is decided", 3). The app is one screen, the
bento: a grid of the sessions of the member, each as a widget as tall as what it shows, in two columns on a phone and
more on a wide screen, set off from each other as on a pin board. A tap on a widget opens the same session, with its
turns. One field at the foot asks a question. A question does not open a chat: it is a new widget on the grid at
once, in the state "Working", and it fills in when the agent has answered. There is no tab bar, no list of chats and
no "new chat".

The words that a person meets in the whole app are those of VISION.md: **company**, **people**, **agent**,
**session**, **bento**, **widget**, **chat**, and **project** in one place (below). The app says none of: page, tab,
Library, Recent, All pages, chat list, thread, layout, take, private. (The service still names a page and a layout in
its routes. That is its matter, and the app does not show the words.)

Decided by the owner on 2026-12-16, and how the app follows each:

- **One agent, and an optional project.** There is no agent picker. Directly above the words of the Ask field is one
  small, quiet select with the dull placeholder "Project" and nothing chosen. Left as it is, the question goes
  straight to the agent with no project. A person can choose a project of the company and can clear the choice. A
  company with no projects shows no select. Not built yet: the ask route takes no project in the service of this
  pull request. Step 2.
- **"Add", never "take".** On the bento of another member the one action on a session is "Add": it puts the same
  live session on the own bento, which is also how a person follows the work of another.
- **The sessions that the company gives are pinned.** A member moves them and cannot remove them: the entry says
  `pinned`, and the app offers no "Remove" on it.
- **Nothing is private inside a company.** Each member can open each session as a chat and read it, whoever started
  it. The app shows no "Private chat" row and hides no title. Whether a member writes into the session of another
  is being decided with the service.

### What takes the place of each thing of the Exact app

| The Exact app | The Expo app |
|---|---|
| A tab of the company (Finance, Product, Support, Marketing) | A session of the company on the bento. The page that an agent saved for the people of the company is what that session shows, and the conversation of the member about it is its turns. |
| The list of chats | None. A chat is reached from its widget. The widget "Sessions" lists what the agents do now, and each row opens its session. |
| "New chat" (the compose button) | The Ask field. A question starts a session, and the session is a widget at once. |
| A notification | Opens the session that it is about, as a pushed screen over the bento. |
| The GitHub inbox as a list | The widget "Top priority" shows the one issue that matters most. A session that the member asks for ("What waits for me on GitHub?") shows the list, and stays on the bento while the member wants it. |
| Finding an old chat | A session that the member removed from the bento stays in the service. Asking for it ("the refund question of last week") is the way back in step 3. Until then it is lost from the app: this is the main thing that the bento gives up. |
| Layouts of the company, and choosing one | The company gives a few bentos, as its configuration, and a member starts from one (VISION.md, 2). The service keeps them as the layouts of today (`space_settings.py`): the order of a layout is the starting set of a bento. A member asks the agent to start again from another one, or the operator sets it (section 13). |
| Changing the own screen | A member moves and removes sessions with a long press and a drag, as on a Home Screen, and adds a session from the bento of another member ("Add"). The service keeps each bento (`backend/coconut/bento.py`). |
| The eye ("view as") | The name of the company at the top is a menu of the people of the company. Choosing a person shows the bento of that person under a bar that says whose it is ("Ben's bento · Done"), read only, with no Ask field, and with "Add" on each of its widgets. Anyone can look at anyone (VISION.md, 5). |
| Settings | None (the owner, 2026-12-16: "settings is gone bye bye since you can manage all via chat or CLI"). Section 13 says where each setting went, and which have no path yet. |
| The cost of a chat, and the AI spend section of Finance | Each widget says what its session cost, and so does the session when open (VISION.md, 6). What the agents spend by the hour and the day is one session of the company. |
| Home and Recent of the one bar layout | None. The bento is the one screen. |

Tabs "as today" were considered for the first screen of this app and dropped on 2026-12-16, when the owner made the
bento the only view: a tab bar and a list of chats put Coconuts beside every chat app, and Coconuts is for watching
the work of a company. Nothing in `app/` draws a tab bar, and no step below adds one.

## 2. What `app/` has today

The first slice: a phone pairs with a Mac, and the bento shows real data.

| Screen | Route of the app | Routes of the service | State |
|---|---|---|---|
| Launch | (the gate of `app/_layout.tsx`) | none | Reads the pairing from the secure storage. When the read fails it says so and offers "Try again". |
| Pair with your Mac | `/pair`, `/pair/<token>`, `/scan` | The relay: `PUT`, `GET ?wait=25` and `DELETE /v1/rendezvous/<id>`, `POST /v1/tunnels/<route>/client-ticket`, the socket `/v1/tunnels/<route>/client`. The Mac, through the tunnel: `POST /v1/pair`. | By the code and the sentence for the operator, by a pasted link, by a link that opens the app, and by the camera on a QR code. The words are those of the Exact app. |
| The bento | `/` | `GET /v1/team/rooms`, `GET /v1/team/rooms/<company>/widgets` | Sessions, Top priority, each session of the company with the first tile of its board, and each session that a member asked for with its state, its answer, who asked and what it cost. Pull to refresh. It reads again each 30 seconds, and each 3 seconds while a session works. |
| Ask | (the field of the bento) | `POST /v1/team/rooms/<company>/widgets` `{text, agent}` | A tile at once, then the session that the Mac answers with. A question that did not reach the Mac says why, and a tap sends it again. |
| A session | `/session/<id>` | `GET /v1/documents`, `GET /v1/documents/<id>/page` | What the session shows, whole, in a closed web view. Its turns are step 2: until then a session with nothing to show says so. |
| No connection | (a band of the bento) | the reads of the bento | When a read of the bento fails while the bento shows, a red band at the very top says "No connection to your Mac", and a tap reads again. The tiles stay. |

Not there yet, and named in the steps of section 9: the turns of a session, moving, removing and adding a
session, the project select, the bento of another member, notifications, the GitHub sign-in, the Home Screen widgets, the share target,
and the storage of the Exact app (section 7).

How it is built, where a choice was made:

- **Navigation** is a native stack (`expo-router`, `react-native-screens`): the large title of an iPhone, the back
  swipe, the back button and gesture of Android, the browser history on the web. The camera is a sheet.
  Which screens exist follows the pairing (`Stack.Protected`).
- **The grid** is `@shopify/flash-list` with `masonry`: cells are recycled, each is as tall as what it holds, and the
  count of columns follows the width and the text size (`columnsFor` in `lib/bento.ts`: at least 168 points for a
  column, one column for very large text, six at most). Before the Mac answers, the grid shows tiles of the same
  shapes, so nothing jumps.
- **A tile** is drawn with the parts of the platform from the data of the widget (the label, the number, the change,
  the bars, the rows of a list), not as a picture and not as a web view, so it follows dark mode and the text size.
  It gives under a finger (Reanimated, on the UI thread) with a light tap of the haptics.
- **Colors** are those of the system on an iPhone (`PlatformColor`: they follow dark mode, more contrast and each
  later iOS), and two palettes on Android and the web (`lib/theme.ts`).
- **The smallest target** is 44 points on an iPhone and 48 on Android (`TARGET`).
- **Reads** are `@tanstack/react-query`: one cache by the pairing, a retry, and a Mac that says that the phone is no
  longer paired ends the pairing.
- **A session's file** is HTML that the Mac bakes with its own policy. The view adds its walls: no origin, no cookie,
  no storage, no file access and no navigation (`components/display-view.tsx`). On the web it is a frame with
  `sandbox="allow-scripts"`.

Where `app/` follows the Expo app that the company of the owner already ships, and where it differs:

| | That app | `app/` | Why |
|---|---|---|---|
| Router, folders, file names, arrow functions, lint and format rules | `expo-router`, `app/` `components/` `lib/`, kebab-case, `expo lint`, Prettier | The same | One way to read both |
| Reads | `@tanstack/react-query` | The same | |
| Tests | `jest-expo`, `@testing-library/react-native`, Maestro | The same, with `@testing-library/react-native` 14 (the router of SDK 58.1 needs it) | |
| Native folders | Not in the repository | The same | |
| Builds | On a machine, with `xcodebuild` and Gradle. No EAS Build. | The same for now (section 10) | |
| Updates over the air | None | None for now (section 10) | |
| Styles | Tailwind classes (Uniwind) | `StyleSheet` and the colors of the system | The first slice has few styles, and `PlatformColor` gives an iPhone its own colors with no table. Moving to Uniwind later is mechanical. This is a choice to look at. |
| Ids | From the environment | From the company file (`scripts/company.py`) | Coconuts is for any company (VISION.md, 1) |

## 3. Run it, and test it against a scratch Mac

```
cd app
npm ci
npm test                 # jest: the crypto against vectors, the pairing values, the bento, the tiles
npm run lint && npm run typecheck
npm run test:scratch     # pairs with a scratch Mac and reads its bento (below)
npm run web              # the web, on a relay that allows it (section 10)
npx expo run:ios         # the iPhone simulator
npx expo run:android     # an Android emulator
```

`scripts/scratch.py` starts a whole Coconuts on this machine and nothing of a live one: the real service on a new
folder (the company Acme, the member Ann, the agent Juno), the real relay Worker (`wrangler dev`, on 127.0.0.1:8797)
and the real tunnel of the Mac (the Swift sidecar, built once). A small control server (127.0.0.1:8798) gives what
the operator of a Mac gives: `GET /link?member=Ann` is the link of `coconuts member invite`, and
`GET /code?code=<code>&member=Ann` is `coconuts member pair`. Start a build with
`COCONUTS_SCRATCH_RELAY=http://127.0.0.1:8797` to make it use that relay. Only a build of the made-up company takes
that variable, and it allows clear text to this machine only in such a build.

On a machine with a company file, set `COCONUTS_COMPANY=../company.example.json` for each command above, so that no
value of the company gets into a development build or a picture.

`.maestro/pair-and-bento.yaml` is the journey of a new phone: pair by a link, see the bento, ask, open a session, go
back to the bento.

## 4. What carries over from `exact/`

The protocol does not change, so the code that speaks it must not change either. `app/lib/core.ts` imports these
files of `exact/` as they are (Metro and jest read the folder, and no file of `exact/` is touched):

| File | What it is | Needs of the platform |
|---|---|---|
| `exact/crypto.ts` | SHA-256, HMAC, HKDF, ChaCha20-Poly1305, X25519, the Noise handshakes (`Noise_IKpsk2` for pairing, `Noise_IK` for a round) | `crypto.getRandomValues` (`expo-crypto`) |
| `exact/tunnel.ts` | The pairing link, the code and its box on the relay, the tickets, the frames of the tunnel | A `Link` (two functions over a socket), which `app/lib/socket-link.ts` gives from a `WebSocket` |

`app/tests/core.test.ts` pins them before and after any move: the RFC vectors of each primitive, the values that the
Mac derives for one pairing (`scripts/vectors.py` writes them from `scripts/pairing.py`, so the phone and the Mac are
checked against each other), a link of the Mac, the box of a code, and the hash of both handshakes. Step 8 moves the
two files into `app/` when `exact/` goes. The tests do not change then, which is the proof.

Carried over later, with the step that needs each: `exact/push.ts` and `exact/push-envelope.ts` (registering a phone
and opening a notification on Android, step 4). Not carried over: `exact/app.ts` (about 6,000 lines). It is the
state of the Exact app, bound to its answers, its store, its tabs and its chat list. Its rules of the protocol are
re-expressed as reads and writes in `app/lib/` (`mac.ts` is the round, the retry and the idempotency key), and its
screens are not ported: the bento replaces them. `exact/space-layouts.ts` and `exact/layout-map.ts` are not needed:
the service gives the bento.

## 5. The Exact app, screen by screen

What the Exact app has, and where it goes. "Step" is the step of section 9. "No" means that the Expo app will not
have it, and why is in section 1.

| Screen or flow of the Exact app | Routes | Native part | In the Expo app | Step |
|---|---|---|---|---|
| Launch gate | none | secure storage | `app/_layout.tsx` | done |
| Pairing by code, link, opened link, QR | relay rendezvous and tickets, `POST /v1/pair` | clipboard, share sheet, camera, scheme | `/pair`, `/pair/<token>`, `/scan` | done |
| Connection round and retry | client ticket, socket | WebSocket, app state | `lib/mac.ts`: a round for each burst of reads, one retry. Reconnect on return to the front comes with the long poll. | done, long poll in 2 |
| Long poll (`GET /v1/updates`) | `GET /v1/updates`, `GET /v1/state` | none | The bento polls today. Step 2 takes the long poll for the turns of an open session. | 2 |
| Tab bar from the layout | `GET /v1/arrangement` | tab bar | No. The bento. | no |
| A page as a tab | `GET /v1/documents`, `.../page` | web view | A session of the company: its tile, and `/session/<id>` | done |
| Links in a page (`coconut://page`, `chat`, `ask`) | the send route | open URL | In a session: a link to another session opens it, `ask` puts the words into the field of the session | 2 |
| Page menu (pin, send a copy) | `PATCH /v1/documents/<id>` | share sheet | "Remove" (not on a pinned session) and "Send a copy" in the menu of a tile. | 3 |
| All pages | `GET /v1/documents` | none | No. Sessions of the company that are not on the bento are offered in "Add a session" (`layout: false` of the widgets answer). | 3 |
| Chat list | `GET /v1/team/rooms`, threads | swipe actions | No. The widget Sessions. | no |
| Compose button, "New chat" | `POST .../groups` | sheet | No. The Ask field. | no |
| A direct chat: transcript, composer, reply, reactions, read marks | `.../directs/<agent>/messages`, `/read`, `/reaction`, `/threads` | keyboard, long press menu | The turns of `/session/<id>`, under what the session shows | 2 |
| A group chat | `.../groups/<id>/...` | the same | A session with more people. The row of Sessions opens it. Making one from the phone is not planned: say so if it is wanted. | 2 (read and write), no (make) |
| Streaming of drafts | `drafts=1` on the long poll | none | In a session, always on | 2 |
| Attachments, send and receive | `POST .../files`, `GET .../files/<id>` | `expo-document-picker`, `expo-image-picker`, `expo-image-manipulator`, `expo-file-system` | In a session | 2 |
| HTML message in a chat | none | web view | The same closed view as a session's file | 2 |
| Link cards | `GET /v1/link`, GitHub | open URL | In a session | 2 |
| Cost of a chat | `.../usage` | sheet | On the tile (done for a session that a member asked for) and in the session | 2 |
| AI spend on Finance, and its detail | `GET .../spend` | chart | A session of the company. Its board is what an agent saves, so no native chart in the app. | 7 |
| Settings | several | open system settings | No screen. Section 13. | no |
| Layouts and choosing one | `GET`/`PUT /v1/arrangement` | none | Asked of the agent, or set by the operator (section 13) | 3 |
| People and their choices | `GET .../prefs`, `.../view-as` | none | The menu of people at the top of the bento | 3 |
| The eye | `POST .../view-as`, `GET .../widgets?member=` | none | The bento of another member, read only, with "Add" | 3 |
| Company switches | `GET .../settings` | none | Read with the bento: a switch hides what it names | 3 |
| GitHub sign-in (device flow) | GitHub, `PUT`/`DELETE /v1/device/github` | secure storage, browser | A question for the owner (section 13) | 7 |
| GitHub inbox and the issue screen (comment, close, approve, merge) | GitHub | none | "Top priority" opens the issue on GitHub today. The native issue screen is carried over only if the owner wants it: a session can show the list, and GitHub's own app acts on an issue. | 7, a decision |
| Top alert (not connected, no internet) | none | `expo-network` | A line over the grid, and the same in a session | 2 |
| Ask field and local search | `POST /v1/decide`, the send route | none | The Ask field asks. No search, and no sentence that changes a setting. | done, search no |
| Text size by a sentence | `PUT /v1/arrangement` | none | No. The app follows the text size of the system. | no |
| Chat color, rename | `PUT /v1/arrangement` | sheet | No. The color of a tile is the accent of what it shows. A session is named by its question, then by what the agent shows. | no |
| Notifications | `/v1/push/config`, `/v1/device/push`, relay `/v1/challenge` and `/v1/register` | APNs, FCM, a notification service extension, App Attest, Play Integrity | Section 6 | 4 |
| Unpair | `DELETE /v1/device/push`, relay `DELETE /v1/routes/<id>` | secure storage | Done for the pairing. The two deletes come with step 4. | done, 4 |
| One bar: Home and Recent | the same as chats and pages | menu | No. The bento. | no |
| Share target | `POST .../files`, the ask route | share extension, App Group | A share asks a question with the shared thing: a new session | 7 |
| Lock Screen widget (inbox count) | none | WidgetKit, App Group | The widgets of the bento on the Home Screen (section 6) | 6 |
| Updates over the air | AppDrop | update client | Section 10 | 8 |
| The Mac window of the Exact app | the same | macOS | The web build, in a browser on the Mac. Coconut.app keeps its one window for the set-up. | 8 |

What the Exact app worked around and this app does not need: its own tab bar and back bar on Android and the Mac,
the translation of safe areas, a list that drew every row, the 750 KB limit of one socket message, a frame that
could not be sandboxed on Android, and a kept picture of each page for Recent.

## 6. Native capabilities

| Capability | Package, version | State | Notes |
|---|---|---|---|
| Secure storage of the pairing | `expo-secure-store ~58.0.4` | done | Keychain, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`; the Keystore on Android. The web has no such store: `localStorage`, and section 10 asks whether the web is paired at all. It does not read what the Exact app stored (section 7). |
| Crypto | `exact/crypto.ts` in TypeScript, `expo-crypto ~58.0.9` for random bytes | done | No native crypto, so one implementation on three platforms, pinned by vectors. A round costs a few milliseconds. |
| Camera and QR | `expo-camera ~58.0.15` (`CameraView`, `barcodeScannerSettings`) | done | The permission sentence is in `app.config.ts`. Not offered on the web. |
| Links that open the app | `expo-router` with the scheme of `app.config.ts` (`coconut` in a release, `coconut-dev` else) | done for `pair` | Universal links of the links Worker (`/i/*`) need the associated domain and, for Android, an `assetlinks.json` that the Worker does not serve yet: step 4. |
| Clipboard, share sheet | `expo-clipboard ~58.0.4`, `Share` of React Native | done | |
| Haptics | `expo-haptics ~58.0.8` | done | A selection tap on a tile. Lift and drop in step 3. |
| The closed web view | `react-native-webview 14.0.1` | done | Section 2. The file carries `default-src 'none'` and a script that removes WebRTC (`backend/coconut/page_index.py`). An HTML file of a session sets its own look: the app adds no style. |
| Grid | `@shopify/flash-list ~2.3.2` | done | Drag to reorder in step 3 needs a sortable grid: `react-native-sortables` over Reanimated is the candidate, checked for a masonry of 60 tiles before it is taken. |
| Motion | `react-native-reanimated 4.7.1` | done | The move from a tile to its session as one shape (the zoom transition of the iPhone stack, a shared element on Android) is step 2, with the session screen that it opens. |
| Notifications | A native part of our own, not `expo-notifications` alone | step 4 | See below. |
| Build proof | A small native module of our own for App Attest and Play Integrity | step 4 | The relay checks both (`relay/`). `expo-app-integrity` gives the calls. The module must read the key that the Exact app kept (section 7). |
| Network state | `expo-network` | step 2 | |
| Files and photos | `expo-document-picker`, `expo-image-picker`, `expo-image-manipulator`, `expo-file-system` | step 2 | The limits of the service stay: 4 MB a file. |
| Home Screen widgets | `expo-widgets` on an iPhone (WidgetKit), a Glance widget on Android by a config plugin | step 6 | The seam is ready: the widgets answer is one list for the grid and the Home Screen, with sizes (`small`, `medium`, `large`) and a picture route for a session with no tiles. The widget reads through the App Group that the app writes. |
| Share target | A share extension by a config plugin | step 7 | |
| Updates over the air | Section 10 | step 8 | |

**Notifications: why not `expo-notifications` alone.** The relay sends an iPhone a visible alert with
`mutable-content` and a sealed envelope (HPKE with X25519, HKDF-SHA256 and ChaCha20-Poly1305), and a notification
service extension opens it with a key from the Keychain before iOS shows it (`exact/notification-service/`). The
relay never sees the words. An extension is native code in its own target with its own access to the Keychain group:
`expo-notifications` has no such part. So step 4 keeps the Swift extension as it is and adds it with a config plugin,
and uses `expo-notifications` for what it does well: the permission, the device token (`getDevicePushTokenAsync`: the
relay talks to APNs and FCM itself, never through Expo's push service), and the tap on a notification. Android gets
data messages of high priority, opened in TypeScript (`exact/push-envelope.ts`) in a background task and shown as a
local notification. The risk is the time that Android gives a background task: measure it on a slow phone before the
step is called done.

## 7. The company, the ids and what an update keeps

`app/app.config.ts` reads the company file through `scripts/company.py`, as each other build of the repository does.
It holds no value of a company.

| Build | Name | iPhone bundle id | Android package | Scheme |
|---|---|---|---|---|
| Development (the default) | Coconuts Dev | `<bundle_ids.phone>.dev` | `<bundle_ids.exact>.dev` | `coconut-dev` |
| Release (`COCONUTS_APP_VARIANT=release`) | Coconuts | `<bundle_ids.phone>` | `<bundle_ids.exact>` | `coconut` |

A release keeps the ids of the installed apps, so the Expo app is an update of the app that people have, and not a
second app. A development build has its own ids and never collides with it. A release of the made-up company is
refused.

**Does an update keep the pairing? Not by itself.** This is the largest risk of the move, so it is stated plainly:

- **iPhone.** The Exact app keeps its secrets as generic passwords with the service set to the bundle id, the
  account set to the name (`coconut-pairing`, `coconut-push`, `coconut-needs-you`, `coconut-github`), and the access
  group `<team>.<bundle id>`. `expo-secure-store` writes its own items: the service has `:no-auth` at its end. So it
  does not find what the Exact app stored, though the same app id and the same team could read it.
- **Android.** The Exact app keeps each secret as a file, sealed with AES-256-GCM under a key of the Android Keystore
  with the alias `exact.secrets.v1.<hash of the folder>`. `expo-secure-store` uses its own shared preferences and its
  own alias.
- **Build proof.** The Exact app keeps the id of its App Attest key in a file of its Application Support folder
  (`exact-attestation-keys.json`). Without it the relay refuses the phone (401), and the phone registers as new: a new
  route for its notifications, and the old one is left behind.
- **Signing.** An update installs only with the same signing: the same Apple team and app id, and on Android the same
  keystore that signed the installed APK. The Android app is built on a machine with that keystore and sent to
  people as a file. It is not in Play. Lose the keystore and each person installs again, which also clears the
  pairing.

So step 5 is a small native module, `coconuts-carried-storage`, that reads the secrets of the Exact app once, on the
first launch of the update: on an iPhone four Keychain reads with the old service, on Android the same decrypt with
the same alias and the read of the attestation file. It writes them to the new store and leaves the old ones for one
release, as the way back. It has a test on each platform that installs the Exact build, pairs, installs the Expo
build over it, and reads the bento with no pairing screen.

The other way is that each person pairs again. There is a precedent: the move from the Swift apps to Exact made each
tester pair again. It costs each person a minute and the operator one command a person, and it drops step 5.
Section 10 asks.

Existing pairings on the Mac side are not at risk in either way: a pairing is a row of the service and a route of
the relay, and neither knows what the app is built with.

## 8. Tests and CI

| Kind | Where | What it protects | Runs |
|---|---|---|---|
| Unit | `app/tests/*.test.ts` | The crypto against vectors, the values of a pairing against those of the Mac, the setup link, the socket link, the model of the bento | `npm test`, about 2 seconds |
| Component | `app/tests/*.test.tsx` | What a tile and the Ask field show and do, in jest with `@testing-library/react-native` | the same |
| Against a scratch Mac | `app/tests/scratch/` | Pairing by link and by code through the real relay, the real tunnel and the real service; the bento; Ask; a session's file; a used link is refused; a stranger is told that it is not paired | `npm run test:scratch`, about 40 seconds with the start. On a Mac only: the tunnel is Swift. |
| Journey | `app/.maestro/` | The whole way of a new phone on a simulator or an emulator | by hand for now |
| Web | the same journey in a browser | the web build | step 8 |

In CI, the job `expo` of `.github/workflows/tests.yml` runs on each pull request: `npm ci`, the lint, the types and
jest, on Linux, with no secret. It takes about one minute.

Planned, in the order of their worth:

1. The tests against a scratch Mac on the Mac runner of the job `command`, which already builds Swift (about 3
   minutes more, step 2).
2. The Maestro journey on an Android emulator on Linux, against a release APK built in the job (about 15 minutes,
   only when `app/` changes; the tunnel of the scratch Mac must first run on Linux, or the job runs on a Mac
   runner). Step 3.
3. The same on an iPhone simulator, on the Mac runner (about 20 minutes with the build). Step 4, when the native
   parts of our own arrive and a build can break in a way that jest does not see.

`scripts/tests/test_e2e_contract.py` reads `exact/app.ts` to check that the app calls each route that a core flow
needs. When `exact/` goes it must read `app/lib/` in its place: step 8.

## 9. The steps that follow

Sizes: S is about a day of an agent with review, M about three days, L about a week. "Parity" for a step means that
a person who used the Exact app for the thing of that step loses nothing that section 1 does not name as given up,
on an iPhone, on Android and on the web, in light and in dark, at the largest text size.

| Step | What | Size | Done when | Risk |
|---|---|---|---|---|
| 2 | **A session, open.** The project select over the Ask field. The turns of the person and the agent under what the session shows: read, write, streaming, replies, reactions, files and photos, link cards, cost, the long poll, the line for "not connected". The tile grows into the session as one shape. | L | A person asks, sees the tile fill, opens it, and changes it by a turn; the same for a session of the company and for a group. | The keyboard and the list of turns on three platforms. The move from tile to session must be the platform's own or it will feel made. |
| 3 | **The own bento.** Long press to lift, drag to move, remove (not a pinned session), "Add"; the menu of people and the bento of another member; "Add a session" from those of the company; start again from a bento of the company; a way back to a session that was removed. Routes: `PUT`, `DELETE` and `POST {"add"}` of `/v1/team/rooms/<company>/widgets`, `?member=`, `view-as`. | M | Each change is on the service and on a second phone of the member within a read. | A drag in a masonry grid with tiles of different heights. |
| 4 | **Notifications and build proof.** The extension, the tokens, the tap that opens its session, App Attest and Play Integrity, universal links. | L | A turn of an agent reaches a locked iPhone and a locked Android phone as words that the relay never saw, and a tap opens the session. | Section 6. Needs the Apple and Google consoles (section 11). |
| 5 | **Carry the storage over.** Section 7. | M, or none | The Exact build updated to the Expo build opens on the bento. | The largest of the move. One decision removes the step. |
| 6 | **Home Screen widgets.** The widgets of the bento outside the app, on both phones. | M | A widget of each size shows a session and opens it. | The picture route needs Coconut.app on the Mac. |
| 7 | **The rest.** What section 13 leaves open, the share target, the vision and the values of the company, the spend session, and the issue screen if it is wanted. | L | Section 5 has no open row. | Scope: each row is a question of "is it still wanted". |
| 8 | **Release, and `exact/` goes.** Builds in CI, TestFlight, the Android file or Play, the web on a host, updates, the tests of the contract on `app/`, the two carried files moved into `app/`, `docs/exact.md` and the rules of AGENTS.md that speak of Exact. | M | Each person has the Expo app as an update, and the repository has no `exact/`. | Signing (section 7). |

Steps 2 and 3 are the product and come first. Steps 4, 5 and 6 need a person in a console and can run beside them.
Step 5 must be decided before the first release build goes to a person who has the Exact app.

## 10. Open questions, with a recommendation for each

1. **Updates over the air.** Decided on `main` while this was written: the app there takes signed updates in the
   Expo Updates protocol from a static folder that the company serves (`scripts/app.py update`, `docs/app.md`), with
   no Expo account. That is the "server of our own" of the three ways (the others: EAS Update, hosted and paid by
   user; or none, as the other Expo app of the owner's company does). It is the right one for "many times a day"
   with nothing outside the company. What it still needs is in section 12. This pull request adds no update client.
2. **Builds: EAS Build or GitHub Actions.** The Exact app is built for TestFlight in Actions with the certificate
   and the profiles as secrets, and for Android on a machine. EAS Build would hold the credentials and build in
   Expo's cloud for a price by build. **Recommendation: Actions.** The secrets, the runner and the workflow exist,
   the other Expo app of the owner's company builds without EAS, and a build is `expo prebuild` and then the same
   `xcodebuild` and Gradle. Measured on this machine: about 6 minutes for a first iPhone build, about 2 for Android.
3. **Do people pair again, or is the storage carried over** (section 7)? **Recommendation: carry it over**, if the
   count of people with the app is more than a handful: a person who opens an update to a pairing screen reads it
   as "the app lost my company". If it is a handful, pair again and drop step 5.
4. **The web and the relay.** A browser needs the relay to allow its origin (CORS), and the relay sends no such
   header today. The checks of this pull request ran the web build in a browser with that rule off. Allowing an
   origin is a change to the relay and its deployment. Where does the web app live, and is a browser paired like a
   phone (its key then sits in `localStorage`, which is weaker than a Keychain)? **Recommendation:** one origin of
   the company's own, named in the company file, allowed by the relay, and a pairing that ends when the browser
   closes, until someone asks for more.
5. **The native issue screen** (section 5): keep it, or let "Top priority" open GitHub? **Recommendation:** open
   GitHub, and let a session show the list. Acting on an issue from Coconuts is the GitHub alternative of 2027.
6. **Making a group from the phone.** The Exact app can. The bento has no place for it. **Recommendation:** not in
   the app. The operator makes a group with the command.
7. **Styles: `StyleSheet` or Uniwind** (section 2). **Recommendation:** decide before step 2, since step 2 writes
   the most styles. Uniwind if one look across the two Expo apps matters, `StyleSheet` if not.

## 11. What a person must do

Nothing for this pull request. For the steps that follow:

| For | What | Where |
|---|---|---|
| Step 4, iPhone | Add the capabilities App Attest, Push Notifications and App Groups to the app id, and make a profile for the notification extension `<bundle id>.notifications` | https://developer.apple.com/account/resources/identifiers/list |
| Step 4, iPhone | The key for APNs that the relay holds stays. Nothing to do unless it was revoked. | https://developer.apple.com/account/resources/authkeys/list |
| Step 4, Android | Add the Android app with the package of the release to the Firebase project, download `google-services.json`, and keep it as a secret of the repository | https://console.firebase.google.com/ → Project settings → Your apps |
| Step 4, Android | Play Integrity: link the Cloud project, and tell the relay the digest of the signing certificate | https://play.google.com/console → the app → Test and release → App integrity |
| Step 5 and 8, Android | Confirm where the keystore that signed the installed Android app is, and add it as a secret for the build in Actions | the settings of this repository on GitHub: Secrets and variables, Actions |
| Step 6, iPhone | A profile for the widget extension `<bundle id>.widgets` | https://developer.apple.com/account/resources/profiles/list |
| Step 8, the web | Choose the host name of the web app and add it to the company file and to the origins that the relay allows | the DNS of the company, and `docs/company.md` |

## 12. The two apps in `app/`

| | The app on `main` (`docs/app.md`) | The app of this pull request |
|---|---|---|
| Size | About 1,700 lines, one file of screens | About 2,600 lines of app and 800 of tests |
| Pairing | The code, and a pasted link | The code with the sentence to copy or share, a pasted link, a link that opens the app, the camera on a QR code |
| Checked against a real relay | No (it says so): a direct connection to a scratch service | Yes: the relay Worker, the Swift tunnel and the service, in tests and on an iPhone simulator, an Android emulator and the web |
| The bento | A list of conversations with the widgets answer where there is one | The widgets answer alone, as a masonry grid that recycles its cells |
| Ask | A message with `thread: "new"` | The ask route of the bento (`POST .../widgets`): the session is a widget at once |
| A session, open | The chat, in a sheet: read and write | What the session shows, whole, in a pushed screen. No turns yet. |
| The bento of another member | Yes | No (step 3) |
| Unpair, and the build | A long press on the name of the company | No path (section 13) |
| Cost | Of the month, on each session | Of the session, on a session that a member asked for |
| Updates over the air | Yes, signed | No |
| Crypto | The noble libraries, checked once against `exact/crypto.ts` | `exact/crypto.ts` as it is, pinned by vectors in jest |
| Navigation | One screen and a sheet, by hand | The native stack of the platform, by `expo-router` |
| Android | Not checked | Built and run on an emulator |
| Tests, lint, CI | None | jest, the scratch Mac, a Maestro journey, lint, types, a job of `tests.yml` |

The owner asked the app on `main` for "way less baggage", and it has what a person on an iPhone needs today: a
chat that works, the bento of another member, and updates within a minute. This one has what makes the app safe to
change and native to use. Neither should be thrown away, and the two should not live side by side.

**Proposal: `main` stays the app, and this pull request is taken apart into small ones onto it, in this order.**

1. The scratch Mac (`app/scripts/scratch.py`) and the tests of the pairing against it, pointed at `lib/mac.ts` of
   `main`. It answers what `main` says it did not check. With it, the vectors for `lib/crypto.ts`, so the noble code
   stays checked after the day `exact/` goes. S.
2. The lint, the types, jest and the job `expo` of `tests.yml`. S.
3. Ask through `POST .../widgets`, and the tiles drawn from the widgets answer (the board of a session, its state,
   who asked, its cost). S.
4. The grid as a masonry that recycles, and the pushed screen of the platform in place of the sheet. This brings
   `expo-router`, `flash-list`, `reanimated` and `screens`: it is the baggage, and it is what makes the app feel like
   the phone it runs on. The owner should see both builds before this one is taken. M.
5. Pairing by an opened link and by QR. S.
6. The Maestro journey. S.

This file then replaces sections 2 and 3 with what `main` has, and keeps the inventory, the risks and the steps.

## 13. No Settings screen

The app has no Settings screen and no button that leads to one (the owner, 2026-12-16). A setting is asked of the
agent in a session, set by the operator with the `coconuts` command, left to the Settings app of the phone, put on
the bento itself, or gone. The service first, then the command, then the app holds: where the agent changes
something, it does so through the command or the route that the table names.

| What Settings of the Exact app holds | What it becomes |
|---|---|
| The name of the Mac, and Connected or Not connected | **On the bento**, and only when it is broken: the red band "No connection to your Mac" at the very top (built). The name of the Mac is on the pairing screen while pairing. |
| Unpair this iPhone | **The command**, for the operator: `coconuts member remove <phone ID>`. The phone then learns from the Mac that it is no longer paired and shows the pairing screen (built: `Unpaired` in `lib/mac.ts`). **No path from the phone itself: a question, below.** |
| GitHub sign-in and sign out | **No path yet: a question, below.** |
| Turn on notifications | **The system's prompt**, once, after the first session that the person asks for, and not at launch (step 4). After a refusal: the Settings app of the phone. |
| "Notifications do not reach this phone", Try again | **Gone as a row.** The app registers again by itself each time it comes to the front (step 4). A session can say why: the agent reads `coconuts member`, which lists each phone. |
| Work hours and pause of notifications (a file of the member, `notifications.json`, `push_schedule.py`) | **Asked of the agent** ("pause notifications until 3"). No command changes this for a member today: it needs `coconuts member notifications <member> ...` first. Named here as work of step 4. |
| Text size | **The Settings app of the phone.** The app follows the text size of the system and has no size of its own. `text` of `member prefs` goes. |
| Streaming of drafts | **Gone.** Always on. |
| Layout: choose one | **Asked of the agent** ("give me the support bento"), or **the command**: `coconuts member layout <member> <layout ID>`. |
| The eye of a layout row (preview) | **Gone.** |
| People, and what each chose | **On the bento**: the control at the top of the grid switches to the bento of another member (step 3). For the operator: `coconuts member prefs`. |
| The eye (view as a member) | **On the bento**, the same control. Who looked at whom stays known: `coconuts member views`. |
| Chats, All pages (the rows of a layout without Chat) | **Gone.** |
| Colors of chats, pins | **Gone.** The place on the bento is the pin (`PUT .../widgets`), and the color of a widget is that of what it shows. |
| Main agent | **Gone.** A company has one agent. |
| Deleted chats, Restore | **Asked of the agent** ("bring back the refund question"): a session that left the bento is added again (`POST .../widgets {"add"}`, `coconuts member widgets add`). |
| The version, the build and the update | **No path yet: a question, below.** |

Questions for the owner, because each needs a control on the phone or a decision to do without:

1. **Unpairing from the phone.** A person who gives a phone away, or who paired with the wrong Mac, cannot forget
   the pairing without the operator, short of deleting the app. A work app can live with "ask the operator", and a
   lost phone is the operator's to remove anyway. If a control on the phone is wanted, the smallest one is a long
   press on the name of the company, as the app on `main` has it.
2. **The GitHub sign-in.** The Mac reads the top priority and the inbox of a member from GitHub as that member, with
   a token that the phone hands to it after a sign-in on the phone (`PUT /v1/device/github`,
   `team_phone_github.py`). Without a sign-in on the phone the Mac has no token of the member, and "Top priority"
   says "Sign in to GitHub". Ways without a screen: the agent starts the sign-in from a session and the widget
   shows the code to type at GitHub (the service would hold the device flow: a new route); or the operator signs a
   member in on the Mac with the command (`gh` knows one person only, so this fits a company of one). The first
   keeps "each person is themselves on GitHub" and is the recommendation.
3. **The version for a report of a fault.** With no screen, the build is nowhere. Ways: the agent says it (the app
   sends its version with each ask, and "which version do I have" answers from that), or it stands small under the
   pairing screen and in the band of "No connection". The first costs one header and is the recommendation.
