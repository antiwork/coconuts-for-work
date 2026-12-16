# The app

`app/` is the Coconuts app for iPhone, Android and the web, built with Expo (VISION.md, 11). It has one view: the
bento. A widget is a session with the agent, and a tap opens the same session as a chat (VISION.md, 3).

| File | What |
|---|---|
| `App.tsx` | The screens: pairing, the bento, a session as a chat, and the field that asks |
| `lib/data.ts` | What the bento and a chat show, read from the routes of the service |
| `lib/mac.ts` | The pairing and the connection to the Mac through the relay |
| `lib/tunnel.ts`, `lib/crypto.ts` | The phone's end of the tunnel (docs/relay-transport.md) |
| `lib/updates.ts` | Takes an over-the-air update when the app opens, and every 30 seconds while it is open |
| `app.config.ts` | The config of the build, from the company file (docs/company.md) |

## What it shows

- The bento of the member, in the order of the service (`GET .../widgets`): each session that a question started,
  with its answer, who asked, what it cost and whether the agent works on it; the sessions that the company gives,
  with their tiles; the top priority; and what the agents work on now.
- The field at the bottom asks the agent (`POST .../widgets`), in a project of the company when one is chosen above
  it. The answer stays as a widget. There is no list of chats and no "new chat".
- A tap opens the session as a chat. The member who asked writes in it; each other member reads it.
- The row of people at the top shows the bento of another member. A long press on a widget there adds the session to
  the own bento; on the own bento it moves the session to the top, or removes one that the member added.
- A Mac of before these routes shows the conversations with the agent, and a question starts one.
- A red band at the very top says that the Mac is not reachable, else the top priority of the company. A tap tries
  again, or opens the priority.
- A long press on the name of the company shows the build and unpairs the phone.

The same app runs in a browser at the address of the updates (`app_updates.url`): `scripts/app.py update` puts it
there. A browser pairs as a phone does, and reaches the relay through `/relay` of that address.

## Pair

The pairing screen has three ways. The camera reads the QR code that `coconuts member invite <name>` prints on the
Mac (the camera of the phone itself also opens the app with it: the code is a `coconut://pair/` link). The command
`coconuts member pair <code> <name>` stands on the screen, and a tap copies it. A pairing link can be pasted.

`python3 scripts/app_scratch.py` starts a scratch Mac on this machine: the real service, the real relay Worker
(`wrangler dev`) and the real Swift tunnel, with the company Acme. `curl '127.0.0.1:8798/link?member=Ann'` gives a
pairing link and `curl '127.0.0.1:8798/code?code=<code>&member=Ann'` answers a code. An app built with
`EXPO_PUBLIC_COCONUTS_RELAY=http://127.0.0.1:8797` pairs with it.

## Tests

`npm run typecheck` and `npm test` in `app/` (the job `expo` of `tests.yml`): the crypto and the pairing against
vectors that the Exact app gave, the first message of the handshake, a link of the Mac, what the bento shows of an
answer of the service, and the ask (a widget, or a message in a new thread when the Mac has no widgets).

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
python3 scripts/app.py update     # an over-the-air update to each installed app
```

An update is a Cloudflare Worker with static assets in the Expo Updates protocol, signed with a key that is outside
the repository. The company file names the Worker (`app_updates`, docs/company.md). The app takes an update
when it opens and while it is open, and starts again with it at once. A change of native code needs a new build and
a new `runtimeVersion` in `app.config.ts`.

## A phone that had the Exact app

The build has the same bundle and package ids as the Exact app, so it installs as an update of it, and the phone stays
paired. At the first start with nothing paired, `lib/carry.ts` reads the pairing that the Exact app kept
(`coconut-pairing`) through the native module `modules/exact-secrets`, keeps it as this app's pairing, and removes the
old one. On iPhone the Exact app kept it in the Keychain under the bundle id; on Android in
`files/data/exact/<app id>/secrets-encrypted/`, sealed with an Android Keystore key of the app, which the module opens
as the Exact host does. The module also reads the App Attest key ids of the Exact app (`attestationKeys`), for when
notifications come to this app. The pairings on the Mac do not change.

## Not there yet

Notifications, attachments, group chats, the GitHub inbox, Home Screen widgets, and a move to any place of the
bento. The Exact app in `exact/` stays on phones until the owner says this app replaces it.
