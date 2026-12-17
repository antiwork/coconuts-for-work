# The app

Ask a question and the answer stays as a widget. **Ask** creates a working
widget on the bento at once. Open it to see the display at full size, its last update and who asked. **Reply** updates the same widget. The agent can leave a line below the
display. Earlier requests sit below it.

The [MCP server](mcp.md) also lets Claude Code or Codex save a widget directly on a member’s bento.
It runs with the company’s access on the company’s Mac. A connected client can refresh the widget on
a schedule. Everyone who added it gets the same update.

`app/` is the Expo app for iPhone, Android and the web.

| File | What |
|---|---|
| `App.tsx` | Pairing, bento, full-size widget, drag, fields and the juggling loader |
| `lib/data.ts` | Session data and requests to the service |
| `lib/mac.ts` | The pairing and the connection to the Mac through the relay |
| `lib/tunnel.ts`, `lib/crypto.ts` | The phone's end of the tunnel (docs/relay-transport.md) |
| `lib/notify.ts` | Notifications: permission, the device token, the relay route, the Android data message, and the tap |
| `lib/push.ts`, `lib/push-envelope.ts` | The relay route and the registration with the Mac; opening a sealed notification on Android |
| `modules/coconut-attest/` | App Attest (iOS) and Play Integrity (Android), the proof the relay asks for a route |
| `notification-service/`, `plugins/notification-service.js` | The iOS notification service extension that opens a sealed notification, and the plugin that adds it to the build |
| `lib/home-screen.ts`, `modules/coconut-widgets/` | Home Screen widgets: what each thing of the bento shows, kept where the widgets read it; the Android widget |
| `home-screen/`, `plugins/home-screen.js` | The iOS widget extension, and the plugin that adds it and the App Group to the build |
| `lib/updates.ts` | Expo checks on launch. The paired app checks again on resume |
| `app.config.ts` | The config of the build, from the company file (docs/company.md) |

## What it shows

- `GET /v1/bento` reads the member’s ordered sessions. Finance, Product, Support and Marketing are company
  sessions. Active sessions shows work in progress. The app shows no cost: an agent reads the usage with
  `spend` through MCP ([mcp.md](mcp.md)). The top band links
  to the top priority when there is one, or lets you retry a lost connection.
- Under the question, tap **Select repository** to choose a GitHub repository.
  Choose **No repository** to clear it. If the Mac lists none, only the field and send button appear.
  It opens the pop-up of the platform (`app/lib/popup.tsx`): a select in a browser, a SwiftUI menu on
  iPhone and a Material menu on Android.
- `GET /v1/team/rooms/<company>/repos` lists the company’s repositories. `POST /v1/bento` with
  `text` and an optional `repo` (`owner/name`) creates the widget. The session keeps that choice
  for changes and refreshes. `GET /v1/sessions/<id>` opens a member’s session
  with its recent questions and answers. The same path takes a change with `POST` and `text`.
- Tiles render directly. For HTML, the Mac sends a PNG from `GET /v1/sessions/<id>/picture`.
  A failed refresh keeps the last good display and its time. The member who asked can try again.
- Tap another member’s name to see their bento. Use **Add to my bento** to keep a session by ID
  (`POST /v1/bento` with `add`). Each bento has its own order.
- On your bento, hold and drag a widget to move it. The app scrolls at the edges and gives haptic
  feedback on the phone. `PUT /v1/bento` saves the order across devices. A long press without a
  drag opens the menu. You can move any widget to the top and remove one you added
  (`DELETE /v1/bento/<id>`). Company widgets stay.
- Hold the empty space below the widgets to see the build or unpair the phone.

The same app runs in a browser at the address of the updates (`app_updates.url`): `scripts/app.py update` puts it
there. A browser pairs as a phone does, and reaches the relay through `/relay` of that address.

## Pair

The pairing screen has three ways. The camera reads the QR code that `coconuts member invite <name>` prints on the
Mac (the camera of the phone itself also opens the app with it: the code is a `coconut://pair/` link). The command
`coconuts member pair <code> <name>` stands on the screen, and a tap copies it. A pairing link can be pasted.

`python3 scripts/app_scratch.py` starts a scratch Mac on this machine: the real service, the real relay Worker
(`wrangler dev`) and the real Swift tunnel, with the company Acme. `curl '127.0.0.1:8798/link?member=Ann'` gives a
pairing link and `curl '127.0.0.1:8798/code?code=<code>&member=Ann'` answers a code. An app built with
`EXPO_PUBLIC_COCONUTS_RELAY=http://127.0.0.1:8797` pairs with it. A browser reaches that relay only through `/relay`
of the address of the page (the relay answers no page of another address): `app/journey/web.test.ts` serves the web
build with that path.

## Tests

`npm run typecheck` and `npm test` in `app/` check the Expo client, pairing, encrypted notifications,
the bento and the Home Screen data. `npm run journey` pairs a browser with a scratch Mac using the real
local relay and Swift tunnel. It checks requests with and without a repository, the working widget, the display and a change. It also
checks that dragging survives a reload and another device. It needs Xcode, Chrome, Node 22 and
`npm ci` in `relay/` and `app/`. Use `JOURNEY_OUT` for failure screenshots and `JOURNEY_VIDEO` for video.

## Store media

`python3 scripts/store_media.py --out out/store` makes the App Preview video and the screenshots for a store, from the
scratch company Acme and nothing else. It starts a scratch Mac (`scripts/app_scratch.py`), fills Ann’s bento with
made-up numbers, builds the release app for a simulator and pairs it. Then the simulator records one story, driven by
Maestro: Ann asks a question, the agent works, the answer lands as a widget, she opens it and asks for a change.
The video is that recording, cut to the story and sized for an App Preview with a silent sound track. A story longer
than 30 seconds plays faster by what it takes, and by no more than half. `--kind ipad` does the same on an iPad.
It needs Xcode, Node 22, Maestro, ffmpeg and `npm ci` in `relay/` and `app/`. It sends nothing to a store.

`--kind android` does the same for Google Play on an Android emulator that runs (`--device` takes its serial): it
builds the release app with `scripts/app.py android` under a package of its own, so the run clears no other app. It
needs the Android SDK and Java 17 in place of Xcode. Google Play takes a phone screenshot of 9:16, so a higher one gets
its own background on both sides, and only Apple limits the video to 30 seconds.

## Run it

It needs Node 22.

```
cd app && npm ci
python3 ../scripts/app.py env     # the relay of the company file, for the bundle
npx expo start
```

With no company file the app reaches no Mac. For work on the screens without a relay, start a scratch service
(`scripts/tests/e2e_support.py`) and set `COCONUTS_APP_DIRECT="http://127.0.0.1:<tunnel port>|<peer>|<token>"` before
`app.py env`: the app then talks to that service directly, as that phone.

## Build and update

```
python3 scripts/app.py iphone     # a release build onto the iPhone on the cable
python3 scripts/app.py android    # a release build onto the Android phone on the cable
python3 scripts/app.py update     # an over-the-air update to each installed app
```

`android` needs the Android SDK (`ANDROID_HOME`, else `~/Library/Android/sdk`) and Java 17, and a phone with USB
debugging allowed; `ANDROID_SERIAL` chooses the phone when there are several. It builds the release variant for the ABI
of that phone, signed with the debug key of the project (a build for Google Play is signed elsewhere), and installs it
over the build that is there. Play Protect may ask to scan the app first: "Don't send" installs it. A phone that has
a build of the same package signed with another key refuses it: remove that app first.

To try both on a scratch company, with no data of a real one: start `python3 scripts/app_scratch.py`, write a company
file whose relay is that relay (`http://127.0.0.1:8797`) and whose `app_updates.url` is another port of this Mac
(`http://127.0.0.1:8799`), with the certificate of a scratch key, and set `COCONUTS_COMPANY` to that file and `COCONUTS_APP_UPDATES_KEY` to the
key. `android` then allows http in the build and runs `adb reverse` for both ports, and `update` serves the update with
`wrangler dev` on its port in place of deploying it. The app takes only a certificate for code signing:

```
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 30 -subj /CN=scratch \
  -addext keyUsage=critical,digitalSignature -addext extendedKeyUsage=critical,codeSigning
```

An update is a Cloudflare Worker with static assets in the Expo Updates protocol, signed with a key that is outside
the repository. The company file names the Worker (`app_updates`, docs/company.md). Expo applies a downloaded update on the next launch.
After at least five minutes in the background, the app can also apply a pending update on the member’s own bento.
An open session, unsent text, a request in flight, a menu, a drag or a manual refresh blocks the reload.
The app skips the reload if you touch the screen, open a widget or tap a notification.
It also skips the reload if the bento takes two seconds or more to refresh.
### A build for the App Store

```
python3 scripts/app.py ipa        # app/ios/build/store/Coconuts.ipa, signed for the App Store
python3 scripts/app.py store      # the same, then the upload to App Store Connect
```

A store build is the app of the store record: the bundle ID `bundle_ids.phone` of the company file (a build by cable
keeps `bundle_ids.exact`, so both can be on one phone). Its version is the date of the day and its build number is the
minute. It needs an App Store Connect API key: `COCONUTS_ASC_KEY` (the .p8 file), `COCONUTS_ASC_KEY_ID` and
`COCONUTS_ASC_ISSUER`. With an Admin key Xcode makes the store profiles itself. With another key, make an App Store
profile for the app, for `<bundle ID>.widgets` and for `<bundle ID>.notifications`, each with the distribution
certificate of this Mac, install them, and name them: `COCONUTS_STORE_PROFILES="<bundle ID>=<profile name>,..."`.
`store` uploads the build and stops. The listing, the screenshots and the video (`scripts/store_media.py`) and the
submission for review are steps of a person in App Store Connect. A reviewer gets into the app through the review Mac
(docs/review-instance.md). A store build takes the same over-the-air updates as a build by cable.

### A build for Google Play

```
python3 scripts/app.py aab        # app/android/build/store/Coconuts.aab, signed with the upload key
python3 scripts/app.py play       # the same, then the upload to the internal testing track
```

A Play build has the package `bundle_ids.phone` and the version of a store build. Its version code is the minute since
2026-01-01 UTC: Play takes no version code above 2100000000, so the build number of the iPhone cannot be one. It is
signed with the upload key of the app: `COCONUTS_UPLOAD_KEYSTORE` (the keystore file) and
`COCONUTS_UPLOAD_KEYSTORE_PASSWORD`, with `COCONUTS_UPLOAD_KEY_ALIAS` (default `upload`) and
`COCONUTS_UPLOAD_KEY_PASSWORD` (default the store password) when they differ. `aab` stops when the bundle is not signed
with that key, and when `google-services.json` has no Android app for the package. `play` needs the JSON key of a
service account that may release the app in the Play Console, in `COCONUTS_PLAY_KEY`. It uploads the bundle to the
internal testing track and stops; while the Play app has never been published, Play takes the release only as a draft,
which a person rolls out in the Play Console. Play signs what it gives to phones with its own key: that certificate,
not the upload key, is the relay's `ANDROID_CERT_SHA256`. Keystores, service account keys, `google-services.json` and
`.aab` files stay out of git (`.gitignore`).

When native code changes, increase `runtimeVersion` in `app.config.ts` for each affected platform and build it again.
For example, `expo-glass-effect` needs iOS runtime 6. Android stays on runtime 5.

## Notifications

When an agent answers a member, a notification reaches the phone while the app is closed, and a tap opens its session. The words go
end to end: the Mac seals each notification to a key that only this phone has (`backend/coconut/push_relay.py`), and the
relay (`relay/`) only forwards it to Apple or Google.

1. After pairing, the app asks for permission, takes the device token (`expo-notifications`), and asks the Mac for its
   push config (`GET /v1/push/config`: the relay, the Mac's sender key, and the ID of this phone).
2. It asks the relay for a route: a challenge, then a proof over the payload (the token, the environment, the app ID
   and the phone's X25519 key), App Attest on an iPhone and Play Integrity on Android (`modules/coconut-attest/`).
3. It gives the Mac the token and the route (`PUT /v1/device/push`). Unpairing deletes both.
4. iPhone: APNs wakes the notification service extension (`notification-service/`), which opens the envelope with the
   key that the app kept in the Keychain group of the app, and shows the words. A notification that does not open keeps
   the relay's fixed text ("Open Coconuts to read this update."). Android: FCM wakes the app with a data message, and a background task opens it and shows it on
   the channel `messages`.
5. A tap opens the session on the refreshed bento using `/session/<encoded ID>`. The app checks the
   device ID. Scheduled refreshes update the display silently.

The APNs environment comes from the build: `production` by default, `development` for a build by cable
(`scripts/app.py iphone` sets `COCONUTS_PUSH_ENVIRONMENT`). The app reads it from its provisioning profile.

Each company sets up its own identifiers and permissions.

- developer.apple.com, Identifiers: Push Notifications and App Attest on the app ID, and an app ID for
  `<bundle id>.notifications` (the extension) with a profile.
- Firebase: the Android app with the package of the build, and its `google-services.json` at
  `app/.company/google-services.json`, beside the company file, or at the path in `COCONUTS_GOOGLE_SERVICES`. A build
  without it gets no token on Android, and `scripts/app.py android` says so. Play Integrity: the Cloud project linked in the Play Console, and the relay's Android settings.

## Home Screen widgets

Add a small, medium or large Coconuts widget. Pick a session from your bento using **Edit Widget** on
iPhone or the list on Android. A tap opens the session in the app (`coconut://widget/<id>`).

The app owns the tunnel and pairing keys. Whenever the app reads your bento, `lib/home-screen.ts` passes a
snapshot to `modules/coconut-widgets/`. It includes the title, a short line or tile values, the last successful update and
the pictures the Mac drew for selected sizes, both appearances and the screen scale. The app fetches each
picture once per version. The system reads the snapshot from the App Group on iPhone or the app’s files on
Android. Removing a session prompts the member to choose another. Unpairing clears the snapshot and images.

If you change a widget’s native code, rebuild the app for each affected platform. A build by cable
(`scripts/app.py iphone`, `-allowProvisioningUpdates`) registers the App Group and the App ID `<bundle id>.widgets`
itself. A release build needs both on developer.apple.com (Identifiers): App Groups with `group.<bundle id>` on the
app ID, and an app ID for `<bundle id>.widgets` with the same group and a profile.

The app registers a background task when a phone pairs. The system decides when to run it.
The task requests a minimum interval of 15 minutes. It skips the Mac when the phone has no widgets.
If the Mac is offline or the phone cannot read its key, widgets keep the last snapshot.
On iPhone the app checks the widget selection when it opens or resumes. With a widget, the app can read the
pairing key after the first unlock on this device. Without a widget, the app requires an unlocked phone.
The next refresh loads the pictures for a new size or selection. Until then, the widget shows text.
