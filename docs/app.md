# The app

Make widgets in [Claude Code or Codex](mcp.md). They appear in your list as the agent works.
The app is that list, and a swipe to the side shows the list of the next person in your company. A tile shows the first view of a widget. Tap it to see the widget at full size, and go back to the list. Put a widget on your Home Screen with **Add to Home Screen**.
The app never calls a model. A scheduled refresh runs in the Claude Code or Codex of the company.
Everyone who added the widget gets the same update.

`app/` is the Expo app for iPhone, Android and the web, and the same app builds for the Mac to put widgets on its
desktop ([the Mac app](#the-mac-app-and-desktop-widgets)). A company lives on a server, the hosted one or one it
deploys ([company.md](company.md)).

| File | What |
|---|---|
| `App.tsx` | Pairing, the lists of widgets, the full-size widget, drag and the juggling loader |
| `lib/grid.ts`, `lib/tiles.tsx` | Where each tile goes in the grid; the first view of a widget on its tile, and the tiles of a full-size one |
| `lib/pager.tsx` | The lists of a company beside each other, and which one shows |
| `lib/invite.tsx` | The two steps in an invite and the command to pair a computer |
| `lib/approval.tsx` | Approving a connector on a paired phone or browser |
| `mcp.ts`, `lib/member.ts`, `../scripts/connect.py` | The member’s MCP server and installer |
| `connector/` | The server of the companies on the updates Worker: the companies, the MCP endpoint, OAuth and encrypted connector pairings |
| `lib/data.ts` | Widget data and requests to the service |
| `lib/glass.tsx` | The controls: Liquid Glass, or solid where there is none |
| `lib/hosted.tsx` | Starting a company, its people and devices |
| `lib/plan.ts`, `lib/checkout.tsx` | What a company pays for its people, in words; the checkout and the subscription in a sheet of the web app |
| `lib/purchases.ts`, `lib/seats.tsx`, `plugins/purchases.js` | Buying on a phone: the App Store and Google Play; the choice of seats; the lock of the Swift package in the iPhone build |
| `lib/mac.ts` | The pairing and the connection to the company, or through the relay to a Mac service installed before |
| `lib/tunnel.ts`, `lib/crypto.ts` | The phone's end of the tunnel (docs/relay-transport.md) |
| `lib/notify.ts` | Notifications: permission, the device token, the relay route, the Android data message, and the tap |
| `lib/push.ts`, `lib/push-envelope.ts` | The relay route and the registration with the company; sealing and opening alerts and Home Screen refreshes |
| `lib/page.tsx`, `lib/page-html.ts` | A widget of HTML: what a page can hold, and the closed frame that draws it |
| `modules/coconut-attest/` | App Attest (iOS) and Play Integrity (Android), the proof the relay asks for a route |
| `notification-service/`, `plugins/notification-service.js` | The iOS notification service extension that opens a sealed notification, and the plugin that adds it to the build |
| `lib/home-screen.ts`, `modules/coconut-widgets/` | Home Screen widgets: what each widget of the list shows, kept where the widgets read it; the key of the iPhone widgets; the Android widget |
| `home-screen/`, `plugins/home-screen.js` | The iOS widget extension, what it draws and reads, and the plugin that adds it and the App Group to the build |
| `plugins/mac.js` | The Mac build: the iPhone project with Mac Catalyst, for widgets on the desktop |
| `lib/updates.ts` | Expo checks on launch. The paired app checks again on resume |
| `app.config.ts` | The config of the build, from the company file (docs/company.md) |

## What it shows

- `GET /v1/bento` reads a member’s widgets in order. The app shows them as tiles in the three sizes of a Home
  Screen widget: small, medium and large. A phone is two small tiles wide, and a wide window four or six.
  Each widget says when it last updated. Pull down to refresh. Finance, Product, Support and
  Marketing are company widgets. You ask your agent for every other widget.
  Tap the red band to retry a lost connection.
- A tile shows only the [first view](mcp.md#the-first-view) of its widget. What does not fit is left out, and nothing scrolls.
  It has no buttons: it shows the first task and the first period. When not all parts of a number fit, a problem comes
  first and the last line says how many more there are.
- One color fills the whole widget, on its tile, opened and on the Home Screen (`colorOf` in `lib/data.ts`). The server keeps the color of a widget
  (`accent`). With an older server the ID of the widget chooses it. Bad news is red and never changes the
  color. A task list is gray. The words “Due soon” and “Late” have a yellow mark. A widget with no answer yet, and a
  page with no first view, stand on a plain card.
- A task says **Due soon** today and tomorrow, and **Late** after its day, by the clock of the phone.
- The open widget shows all rows and parts, and a control for the period. A task has no
  checkbox: a tap opens its address, and it leaves the list when the agent no longer sends it.
- When nothing keeps a widget current (`still`), the open widget says so below the time of its update.
- Your own list comes first. Swipe to the side for the next person, those with widgets of their own first. The title
  says whose list it is and the dots below it say which one of them. With more than nine people, a count such as
  “3 of 24” between two arrows stands in place of the dots. The dots are equal, and the solid one is
  the open list: it changes with the finger during a swipe. On a phone, a tap to the left or the right of it opens the
  list before or after, and a finger that moves along the dots goes through the lists. In a browser a click on a dot opens
  its list, and the left and right arrow keys do the same as a swipe. The app reads the list of a person when it comes near
  (`GET /v1/bento?member=<id>`). Each member has a page, but not a person of whom GitHub or
  Google said that they left. `signed_in` is false for a member with no device with the app.
- Tap a widget to open it at full size (`GET /v1/sessions/<id>`): the display, when it updated, who asked and
  the requests. A company widget also shows the vision and values. Go back with the control at the top left,
  the Android back button, a swipe from the left edge on iPhone or the browser’s back. The list is where you
  left it.
- A tap on a Home Screen widget opens the widget first, with no list before it. The phone shows the copy it kept at the
  last read, then the server’s answer replaces it. `lib/store.ts` keeps a copy of the widgets on the Home Screen only,
  in the secure store, and unpairing erases it. When the widget no longer exists, the app shows the list and says so.
- **Add to Home Screen** is the button of the full-size widget until the widget is on the Home Screen of this phone. It
  is always the first choice of the menu that a long press on a tile opens, for another size. **…** in the open widget has
  the same choices as that menu, and a screen reader has each of them as an action of the tile
  ([Home Screen widgets](#home-screen-widgets)).
- Ask for changes in your connected client. While your list has only the company’s widgets, the bottom of the list has
  **Connect Claude or ChatGPT**, or a request to try when your agent is connected (`GET /v1/people`, read once per
  start). **…** connects one at any time.
- Tiles render directly. For HTML, the app reads the page from `GET /v1/sessions/<id>/html` and draws it itself. A
  Mac service installed before sends a PNG from `GET /v1/sessions/<id>/picture`.
  A failed refresh keeps the last good display and its time. Ask the connected client to try again.
- A widget in the list of another person that is not in yours has **Add to My Widgets** in the same two places
  (`POST /v1/bento` with `add`). An MCP client does it with `bento` and `member`, then `add_widget`.
  Each list has its own order, and only its member changes it.
- Hold a widget of your list and move the finger to move the widget. The app scrolls at the edges. A phone gives a clear
  haptic when a hold begins, on every list, and a light one when the widget takes a new place.
  `PUT /v1/bento` saves the order across devices. The hold opens a menu at the widget, and a move of
  the finger closes it. The menu has: add to Home Screen, move to the top, or remove one you added
  (`DELETE /v1/bento/<id>`). Company widgets stay.
- The app has no size control. A size set with `resize_widget` decides the size of the tile. Without one, the first
  view decides it: a hero or bars make it medium, a list or a page with no first view large, and any other small.
- **…** at the top right of your own list opens the menu of the company: **Connect an Agent**, **Invite People**, **Add
  Another Device**, **Sign Out of** the company, which asks first, and the version. With a Mac service installed before it
  has **Connect an Agent** and **Unpair This Phone**.
- `lib/glass.tsx` draws the controls: back, **…**, the dots and the main button. They are Liquid Glass on iOS 26 and later,
  and solid elsewhere or with Reduce Transparency. Widgets are always solid. Menus are the system’s own on iPhone and
  Android (`@expo/ui/community/menu`). On iPhone a question and a message are the system’s own too, and longer steps come
  in its sheet, which a swipe down closes. A step inside a sheet, as the seats inside **People**, gives the sheet its title and
  a back button (`Steps` in `lib/seats.tsx`). The app draws one menu in a browser, where a right click opens it too and the arrow
  keys and Escape work, and on an iPhone for a widget of your own list, because a system menu there ends the drag.
- The app follows Apple’s Human Interface Guidelines. The words of buttons and menus are in title style, and those of
  headings and sentences are not. Text in a tile grows up to 1.4 times with the text size of the phone, and the open widget
  grows with all of it. With Increase Contrast the quiet words, lines and bars are stronger, and with Reduce Motion a widget fades in and out
  in place of growing from its tile.

The same app runs in a browser at the address of the updates (`app_updates.url`): `scripts/app.py update` puts it
there. A browser pairs as a phone does, and reaches the relay through `/relay` of that address. On the site of the
company, "Log in" goes to `/app`, a redirect to that address ([company.md](company.md), "The store links of the site").

## Start a company

Where the operator [turned it on](company.md#companies-on-the-server), the first screen starts a company
from its name and yours. Then **Connect Claude or ChatGPT** shows the address for your agent.
**…** has **Invite People**, **Add Another Device** and **Sign Out of** your company.

Where the operator set up [a sign-in](company.md#sign-in-with-an-account-of-the-company), the first screen
has **Continue with GitHub**, **Continue with Google** or both. The sign-in finds your company. With several, you choose
one. With none, you choose an address, and that starts the company of your organization. A personal Google account opens
[a company for you alone](company.md#a-personal-google-account), with no address, and the first sign-in asks before it
starts one. **Other Ways to Sign In** has the rest: the address of a company, an invite, a pairing link and a Mac. After
that each member of the organization comes in with no invite.
**Invite People** shows that address, and **Invite Someone** shares it. The people of a company are the people of
its organization: the app does not add or remove one. Who leaves the organization loses access. Where
the server [sells a plan](company.md#a-plan-for-the-server), the first person pays there too, and
[a new person can need a free seat](company.md#a-seat-for-a-new-person). A company without a
sign-in has one person, with as many devices as they need. Add a second one early.
The data of the company is erased when a person signs out of its last app device.
**Delete Account** in **…** says what goes and what stays, and then deletes your account ([company.md](company.md#delete-an-account)).
A company holds 500 widgets. A new one then replaces the oldest widget that is in no list.
It holds 100 million characters of HTML, and makes room for more in the same way.

## Pair

An invite from one of your devices ([install-and-update.md](install-and-update.md#devices-and-agents)) opens
the app: choose **Scan QR Code** or paste the link. The app and computer steps each work once for 24 hours. A
paired device can get a new computer link with `POST /v1/device/invite`.

The first screen, or its **Other Ways to Sign In**, still has **Pair with a Mac**, for a Mac service installed before. It gives a message to paste into a
coding agent on the Mac, `Set up Coconuts for me: https://<host>/setup#pair/<code>`. That installs the last release
of the retired service from its feed, which gets no updates, and pairs the phone through the relay. Its code works for
24 hours.

`python3 scripts/app_scratch.py --web --no-mac` runs the web app and a scratch server of the companies on this
computer. Open `http://127.0.0.1:8797` and choose **Start**.

## Tests

In `app/`, run `npm run typecheck` and `npm test`. Then run `npm run journey` in `app/`.

The hosted journey (`journey/hosted.test.ts`) starts a company in the app, connects Claude with OAuth, saves widgets,
pairs and unpairs devices, renews access, approves a ChatGPT connector on a paired device, sends pictures of the widgets
to a chat and checks that removing a device stops the next call. The test plays Telegram. `journey/signin.test.ts` signs
in with a GitHub and pays at a store, and the test plays both. The journeys need Chrome, Node 22, Python 3 and `npm ci` in `relay/` and `app/`, and run on Linux too. `SCRATCH_SERVICE=node` runs the
companies under Node.js alone in place of a local Worker. `journey/local.test.ts` starts a [company on this computer](company.md#a-company-on-your-own-computer),
stops the service and reads the widget again, with no browser. Use `JOURNEY_OUT` for the screenshot and the relay log of a failure and
`JOURNEY_VIDEO` for video.

## Store media

`python3 scripts/store_media.py --out out/store` makes the App Preview video and the screenshots for a store, from the
scratch company Acme and nothing else. It starts the scratch server (`scripts/app_scratch.py`) and Acme on it, with
Ann as its first member. Ann lets an agent in through the MCP connector of the server, the way she lets in Claude, and
the agent fills her list with made-up numbers. The script builds the release app for a simulator against that server,
and the app joins Acme with an invite of Ann. Then the simulator records one story, driven by Maestro. Ann sees a
widget arrive through MCP and opens it as the figures change.
The video is that recording, cut to the story and sized for an App Preview with a silent sound track. A story longer
than 30 seconds plays faster by what it takes, and by no more than half. `--kind ipad` does the same on an iPad.
It needs Xcode, Node 22, Maestro, ffmpeg and `npm ci` in `relay/` and `app/`. It sends nothing to a store. It
resets the keychain of the simulator, where the app keeps its pairing, so give it a simulator of its own with `--device`
when you keep something there. `--skip-build` keeps the app of the last run on the simulator.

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

With no company file the app is the example company and reaches no server. For work on the screens, run the scratch
server (`python3 scripts/app_scratch.py --web --no-mac`) and open its web app.

## Build and update

```
python3 scripts/app.py iphone     # a release build onto the iPhone on the cable
python3 scripts/app.py android    # a release build onto the Android phone on the cable
python3 scripts/app.py mac        # a build for this Mac, put in ~/Applications and opened
python3 scripts/app.py update     # an over-the-air update to each installed app
```

`android` needs the Android SDK (`ANDROID_HOME`, else `~/Library/Android/sdk`) and Java 17, and a phone with USB
debugging allowed; `ANDROID_SERIAL` chooses the phone when there are several. It builds the release variant for the ABI
of that phone, signed with the debug key of the project (a build for Google Play is signed elsewhere), and installs it
over the build that is there. Play Protect may ask to scan the app first: "Don't send" installs it. A phone that has
a build of the same package signed with another key refuses it: remove that app first.

To try both on a scratch company, with no data of a real one: start `python3 scripts/app_scratch.py --web --no-mac`, write a company
file whose relay is that relay (`http://127.0.0.1:8797`) and whose `app_updates.url` is another port of this Mac
(`http://127.0.0.1:8799`), with the certificate of a scratch key, and set `COCONUTS_COMPANY` to that file and `COCONUTS_APP_UPDATES_KEY` to the
key. `android` then allows http in the build and runs `adb reverse` for both ports, and `update` serves the update with
`wrangler dev` on its port in place of deploying it. The app takes only a certificate for code signing:

```
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 30 -subj /CN=scratch \
  -addext keyUsage=critical,digitalSignature -addext extendedKeyUsage=critical,codeSigning
```

After Expo exports the app, `scripts/connect.py` renders `updates/install.sh` and bundles the member’s MCP server.
At `app_updates.url`, `/setup` serves a page to browsers and plain instructions to agents.
The app Worker serves `/install` and `/mcp.cjs` with a `.sha256` for each. Setup verifies each download before running it.

An update is a Cloudflare Worker with static assets in the Expo Updates protocol, signed with a key that is outside
the repository. The company file names the Worker (`app_updates`, docs/company.md). Expo applies a downloaded update on the next launch.
After at least five minutes in the background, the app can also apply a pending update while the list shows.
An open widget, a request in flight, a menu, a drag or a manual refresh blocks the reload.
The app skips the reload if you touch the screen, open a widget or tap a notification.
It also skips the reload if the list takes two seconds or more to refresh.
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
For example, `expo-glass-effect` needs iOS runtime 6. `react-native-webview` and `expo-iap` are the exceptions: the app looks
for them first. An older build shows “Update Coconuts to see this widget.” in place of HTML, and sells no seats.

## Notifications

An open app uses `/v1/updates`. The company wakes its waiting requests when a widget or a list changes.
The app reads the latest list, including the widget that’s open, and writes the member’s
Home Screen snapshot. Dragging pauses these reads until drop.

For a phone with a Home Screen widget, the company also sends a quiet signal. It sends no alerts, so the app does not ask
for permission. A phone paired with a Mac gets alerts too: the app asks one time, when it opens after the first widget is on
the Home Screen.
The app checks the widget selection at launch and on return to the foreground. Open the app after
adding the first widget. A save, scheduled result or layout change queues one signal per affected
device, including members who added that widget. A phone that reads its list within the
first second cancels its pending signal. The company checks the pairing again before sending.

1. The app gets a device token and the company’s sender key and device ID from `GET /v1/push/config`.
   It proves its app and encryption key to the relay with App Attest or Play Integrity and registers
   its token, route and widget preference with the company using `PUT /v1/device/push`. Unpairing clears them.
2. The company seals only a refresh instruction and device ID. The relay sees that it’s a background
   update. It sends a [background push through APNs](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app)
   or a [normal priority data message through FCM](https://firebase.google.com/docs/cloud-messaging/android/message-priority).
   No widget name, contents or credentials go to either provider.
3. An [Expo background task](https://docs.expo.dev/push-notifications/what-you-need-to-know/#headless-background-notifications)
   verifies the sender, device and expiry and fetches the list from the company.
   Widget updates make no sound and show no banner. GitHub alerts still use the iPhone notification
   service extension or the Android notification channel.

The company groups bursts and waits at least 20 minutes between accepted background pushes on iPhone
and 15 seconds on Android. Delivery can be delayed or skipped. [WidgetKit](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date)
controls when the new timeline appears. Apple describes a typical daily budget of 40–70 refreshes
for a frequently viewed widget. Android may wait until the phone leaves Doze. The foreground
path and the periodic background task work independently of pushes.

The APNs environment comes from the build: `production` by default, `development` for a build by cable
(`scripts/app.py iphone` sets `COCONUTS_PUSH_ENVIRONMENT`). The app reads it from its provisioning profile.

Each company sets up its own identifiers and permissions.

- developer.apple.com, Identifiers: Push Notifications and App Attest on the app ID, and an app ID for
  `<bundle id>.notifications` (the extension) with a profile.
- Firebase: the Android app with the package of the build, and its `google-services.json` at
  `app/.company/google-services.json`, beside the company file, or at the path in `COCONUTS_GOOGLE_SERVICES`. A build
  without it gets no token on Android, and `scripts/app.py android` says so. Play Integrity: the Cloud project linked in the Play Console, and the relay's Android settings.

## Home Screen widgets

Hold the tile of a widget of your list and choose **Add to Home Screen**. The open widget has the same button until it
is on the Home Screen. The phone controls the
frame size and final placement. Tap a Home Screen widget to open it in the app
(`coconut://widget/<id>`). On iPhone, a row with an address opens that address from the medium and the large size.

The iPhone widget draws the first view itself (`home-screen/TileFace.swift`), as the tile of the list does: the color, the main
number or task, its chart, and the next numbers and rows that fit ([sizes](mcp.md#the-first-view)). It also has buttons
for the next page of a list and for the period. The Lock Screen has three sizes (`home-screen/LockFace.swift`), with no color and no
buttons, and iOS 27 or later adds an extra large size on the Home Screen. Android draws the same main thing with its chart, parts and rows. It has no
buttons and no Lock Screen widget, and it shows less of the tiles after the first.
No widget draws an HTML page. With no `first_view`, it shows the line of the page in large letters and its words as rows
([how](mcp.md#html)). The last line of the iPhone widget has the title and the time of the update, such as
“Finance · Updated 12:28”, with the weekday or the date when it is not of today. A title that stands above the number already is left out, and the
small size shows the time alone.

- On [iPhone or iPad](https://support.apple.com/en-us/118610), hold the Home Screen, tap **Edit**,
  **Add Widget**, find Coconuts and choose a size. iOS 18 or later then asks what the widget
  [shows](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget). A widget with no choice
  follows the first of your list. To change it later, or on iOS 17, hold the widget, then **Edit Widget** → **Shows**.
- On [Android 8 or later](https://developer.android.com/develop/ui/views/appwidgets/discoverability),
  supported launchers can ask you to confirm a pin. On success Coconuts assigns that widget
  to the selected widget. Otherwise hold the Home Screen, choose **Widgets**, drag Coconuts
  onto it and select the widget. Some launchers also support reconfiguration.
- Select **First on my list** to follow the first visible widget. An explicit selection stays put
  through reorders. Use `order` in your MCP client or drag in the app to change the default.

The app owns the pairing keys. Whenever the app reads your list, `lib/home-screen.ts` passes a
snapshot to `modules/coconut-widgets/`. It includes the title, a short line, the color, the tiles, the last successful update and
the pictures that a Mac service installed before drew for selected sizes, both appearances and the screen scale. The app fetches each
picture once per version. The system reads the snapshot from the App Group on iPhone or the app’s files on
Android. Removing a widget prompts the member to choose another. Unpairing clears the snapshot and images.

The iPhone widgets of a hosted company also read the list themselves (`home-screen/Reader.swift`), so they are current
while the app is closed:

- The app asks once for a key that opens only `GET /v1/home-screen` (`POST /v1/device/widget-key`). It keeps the key in
  the Keychain, where [the App Group is the access group](https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps),
  so only the app and the extension can read it. A widget never gets the key of the pairing. The key goes when the phone
  unpairs, joins another company or gets a 401, and the app then asks for a new one. A server with no such route, and a Mac
  paired before, leave the widgets with the snapshot.
- They ask for a read each 30 minutes, 48 a day, as WidgetKit gives a widget in use [40 to 70 reloads a
  day](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date). iOS can wait longer. One read
  serves all the widgets of the phone, and the last list to arrive stays, from the app or from a widget.
- The button reads at once. After a read that fails the numbers stay. When a person asked for it, the last line says
  “Could not refresh”. When the read brings nothing newer, the widget with that button says “Nothing new since 12:28”
  until the next read, because the time is that of the values and does not move. The small size has room for “Not updated”
  and “Nothing new”.

If you change a widget’s native code, rebuild the app for each affected platform. A build by cable
(`scripts/app.py iphone`, `-allowProvisioningUpdates`) registers the App Group and the App ID `<bundle id>.widgets`
itself. A release build needs both on developer.apple.com (Identifiers): App Groups with `group.<bundle id>` on the
app ID, and an app ID for `<bundle id>.widgets` with the same group and a profile.

The app registers a background task when a phone pairs. The system decides when to run it.
The task requests a minimum interval of 15 minutes. It asks nothing when the phone has no widgets.
If the company is out of reach or the phone cannot read its key, widgets keep the last snapshot.
On iPhone the app checks the widget selection when it opens or resumes. With a widget, the app can read the
pairing key after the first unlock on this device. Without a widget, the app requires an unlocked phone.
The next refresh loads the pictures for a new size or selection. Until then, the widget shows text.

## The Mac app and desktop widgets

```
python3 scripts/app.py mac
```

This builds the app for the Mac that runs it, puts it in `~/Applications` (or the folder in `COCONUTS_MAC_APPS`) and
opens it. It is the iPhone app built with [Mac Catalyst](https://developer.apple.com/mac-catalyst/), with the same
widget extension, so macOS 14 or later shows its widget on the desktop and in Notification Center. Sign in, start a
company or paste the link of an invite, as on a phone.

- Hold a widget of your list, or open it, and choose **Add to Desktop** for the steps: Control-click the desktop and
  choose **Edit Widgets**, find Coconuts, choose a size and drag it to the desktop or to Notification Center.
  Control-click the widget and choose **Edit "Coconuts"** to set what it shows.
- The widget reads the list itself, as on [iPhone](#home-screen-widgets): about every 30 minutes, also with the app closed.
- After a sign-in the browser opens a `coconut:` link. When another app on the Mac takes that link, such as an old build, the
  sign-in ends in that app. Remove the other app.
- The Mac gets no notifications: the relay asks for App Attest, and a Mac has none. There is no camera either, as
  expo-camera does not build for Mac Catalyst. Paste the link of an invite.

`COCONUTS_MAC=1` (set by the command) adds `plugins/mac.js` to the build: Mac Catalyst on the app and the widget
extension, the App Sandbox that macOS asks of a widget, React Native and Expo's modules built from source (the
precompiled ones have no Mac Catalyst part that builds and signs), no notification service, no expo-camera and no expo-iap,
so it sells no seats. The Mac app keeps the bundle ID of a build by cable
(`bundle_ids.exact`), its App Group `group.<bundle id>` and the widget extension `<bundle id>.widgets`.
It has an icon of its own, `assets/AppIcon.icon`, because macOS puts a square picture on a gray plate.

Xcode signs it with a Mac Catalyst development profile that it makes with `-allowProvisioningUpdates`: from an account
of the team in Xcode (Settings, Accounts), or from the App Store Connect API key when `COCONUTS_ASC_KEY`,
`COCONUTS_ASC_KEY_ID` and `COCONUTS_ASC_ISSUER` are set. The Mac must be a registered device of the team.

The Mac build is Mac Catalyst, a Mac app of its own that this command builds and installs. The iPad app on a Mac with
Apple silicon comes only from the App Store. There is no store build for the Mac yet.

Confirmed on a Mac with macOS 27, with a build signed for a team: a member signed in, put widgets on the desktop, and they updated
with the app closed. Not confirmed: a new company started in the Mac app.
