# The app

`app/` is the Coconuts app for iPhone, Android and the web, built with Expo (VISION.md, 11). It has one view: the
bento. A widget is a session with the agent, and a tap opens the same session as a chat (VISION.md, 3).

| File | What |
|---|---|
| `App.tsx` | The screens: pairing, the bento, a session as a chat, and the field that asks |
| `lib/data.ts` | What the bento and a chat show, read from the routes of the service |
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

- The bento of the member, in the order of the service (`GET .../widgets`): each session that a question started,
  with its answer, who asked, what it cost and whether the agent works on it; the sessions that the company gives,
  with their tiles; the top priority; what the agents spent today and in the last 7 days, with a bar for each
  day (a tap shows where it went); and what the agents work on now.
- A session or a page whose answer has no tiles (any HTML, such as a report) shows as a picture of the page, which
  the Mac draws (`GET .../widgets/picture`). When the Mac cannot draw it, the widget shows the line of the answer.
- The field at the bottom asks the agent (`POST .../widgets`). When the Mac of the company reaches GitHub repositories (those of
  its GitHub sign-in), the field has a select under the words: it says "Select repository" with an up and down chevron
  until the member chooses one, and it opens the pop-up of the platform at the control (`app/lib/popup.tsx`): the menu
  of a `<select>` in a browser, a SwiftUI menu on an iPhone and a Material menu on Android, the last two from
  `@expo/ui`. A question with a repository starts its session in a checkout of it. The answer stays as a widget. There is no list of chats and no "new chat".
- A tap opens the session as a chat. The member who asked writes in it; each other member reads it.
- The row of people at the top shows the bento of another member. A long press on a widget there adds the session to
  the own bento.
- On the own bento a long press lifts a widget, and a drag moves it to the place of the widget under the finger: down,
  it comes after that one; up, before it. Near the top or the bottom of the screen the bento scrolls. The new order goes
  to the service (`PUT .../widgets`), so it is the same after a restart and on each device of the member. A session that
  the company gives moves too. The phone tracks the drag on the UI thread. It gives haptic feedback when
  the member lifts or moves a widget. Nearby widgets move into place after the drop. Reduce Motion disables the animation. A long press without a drag opens the menu: move the session to the top, or remove one
  that the member added.
- A Mac of before these routes shows the conversations with the agent, and a question starts one.
- A red band at the very top says that the Mac is not reachable, else the top priority of the company. A tap tries
  again, or opens the priority.
- The main screen has no title: it shows content only. A long press on the empty space under the widgets shows the
  build and unpairs the phone.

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

`npm run typecheck` and `npm test` in `app/` (the job `expo` of `tests.yml`): the crypto and the pairing against
vectors that the Exact app gave, the first message of the handshake, a link of the Mac, what the bento shows of an
answer of the service, the ask (a widget, or a message in a new thread when the Mac has no widgets), and
notifications: a notification sealed by the Mac's own sealer (`scripts/push-encrypt.swift`) opens on Android, a changed
one does not, the tap finds its session, and the relay route is proven with App Attest or Play Integrity over the exact
payload.

`npm run journey` in `app/` (the job `journey` of `tests.yml`) starts a scratch Mac and the web build of the app, and
in Chrome pairs by a link and by the code of the phone, sees the bento, asks the agent, opens the session of the
question and goes back. It also drags a session to another place and finds the order on the service, after a reload
and on a second device of the member. `JOURNEY_VIDEO=<folder>` keeps a video of each page. It needs a Mac with Xcode, Node and Google Chrome, and `npm ci` in `relay/`. The screens of a
failed run are in `JOURNEY_OUT`. Not covered: an iPhone simulator and an Android emulator, the camera and the copy.

## Run it

It needs Node 22.

```
cd app && npm install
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
An open chat, a draft, a send, a menu, a drag or a manual refresh blocks the reload.
The app skips the reload if you touch the screen, open a widget or tap a notification.
It also skips the reload if the bento takes two seconds or more to refresh.
When native code changes, increase `runtimeVersion` in `app.config.ts` for each affected platform and build it again.
For example, `expo-glass-effect` needs iOS runtime 6. Android stays on runtime 5.

## Notifications

A new message of an agent reaches the phone while the app is closed, and a tap opens its session. The words go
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
5. A tap gives the app the chat of the notification (`/chat/dm-<chat>[-<thread>]`), and the bento opens the session of
   that chat.

The APNs environment comes from the build: `production` by default, `development` for a build by cable
(`scripts/app.py iphone` sets `COCONUTS_PUSH_ENVIRONMENT`). The app reads it from its provisioning profile.

What a build needs, once for each company (docs/expo.md, section 11):

- developer.apple.com, Identifiers: Push Notifications and App Attest on the app ID, and an app ID for
  `<bundle id>.notifications` (the extension) with a profile.
- Firebase: the Android app with the package of the build, and its `google-services.json` at
  `app/.company/google-services.json` (or the path in `COCONUTS_GOOGLE_SERVICES`). A build without it gets no token on
  Android. Play Integrity: the Cloud project linked in the Play Console, and the relay's Android settings.

## Home Screen widgets

Each thing of the own bento can go on the Home Screen of an iPhone or an Android phone: a session, a page of any HTML
(such as a report), the top priority, what the agents spent, and what they work on now. The person adds a Coconuts
widget (small, medium or large) and picks the thing it shows: "Edit Widget" on an iPhone, the list that opens on
Android (again on a long press). A tap opens the thing in the app (`coconut://widget/<id>`).

A Home Screen widget cannot run a web view and cannot reach the Mac: the tunnel and its keys are in the app. So each
time the app reads the own bento (on opening, on a change, on a pull), `lib/home-screen.ts` gives the native side what
each thing shows: its title, a line (the words of the answer or its first tiles), its time, and for a page the pictures
that the Mac draws (`GET .../widgets/picture`) in each pinned size and both appearances, at the scale of the screen. A picture is
fetched once for each version of the page. `modules/coconut-widgets/` keeps them (`widgets/widgets.json` and the PNGs)
in the App Group `group.<bundle id>` on an iPhone and in the files of the app on Android, drops what the bento no longer
holds, and asks the system to draw the widgets again. Each widget shows when its data changed. Active sessions shows when the Mac last checked. A tap opens the only
active session or lets the member pick one. When the last session ends, the widget says “No active sessions”.
Unpairing clears the saved text and pictures. A thing that leaves the bento leaves its widget with a line that
says to choose another.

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

## Not there yet

Not planned (the owner, 2026-12-16): attachments, group
chats and writing in the session of another member. Coconuts is for making widgets and for watching the business and
its agents, not a chat app. The Exact app that this app replaces is gone from the repository since 2026-12-16; phones
that have it keep it until they install this one, and pair again.
