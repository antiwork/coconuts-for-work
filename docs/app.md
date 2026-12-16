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

- The sessions of the member: each conversation with the agent of the company (`GET .../directs/<agent>/threads`),
  with its last answer, what it cost this month (`.../spend`) and whether the agent works on it.
- The displays and the top priority that the service gives (`GET .../widgets`). A Mac of before that route shows the
  conversations alone.
- The bento of another member (`POST .../view-as`, `GET .../widgets?member=`), from the row of people at the top.
- The field at the bottom asks the agent. A question starts a session (`thread: "new"`), and its answer stays as a
  widget. There is no list of chats and no "new chat".
- A long press on the name of the company shows the build and unpairs the phone.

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

An update is a static folder in the Expo Updates protocol, signed with a key that is outside the repository. The
company file says where it is served and how it gets there (`app_updates`, docs/company.md). The app takes an update
when it opens and while it is open, and starts again with it at once. A change of native code needs a new build and
a new `runtimeVersion` in `app.config.ts`.

## Not there yet

Notifications, attachments, group chats, the GitHub inbox, Home Screen widgets, and moving, removing and taking a
session from the bento of another member. The service does not keep a bento yet: the order is the one of
`lib/data.ts`. The Exact app in `exact/` stays on phones until the owner says this app replaces it.
