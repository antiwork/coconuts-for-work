# The review Mac

App Review has only an iPhone. Coconuts needs a Mac. So we run one Mac for the reviewers: the review Mac. A reviewer
opens a web page, enters a password, and gets a pairing link. The iPhone then pairs with the review Mac as with any
Mac.

The owner decided this on 2026-12-10:

- The review Mac is a second Coconuts service on a Mac that we run, under its own macOS user.
- No model runs on it. Its desk answers each question of a reviewer with a sample widget, and the line under the
  widget says that it is a sample. (Until 2026-12-16 a real model with no tools answered in a chat. The app has no chat
  now, and the agent of a company is Claude Code or Codex on the Mac of that company.)
- Only App Review uses it. The password is in the sign-in information of the submission in App Store Connect. It is
  in no file of this repository.
- One exception to the rule that the relay sees no secret: the pairing link of the review company passes the relay in
  plain text. See [The exception](#the-exception).

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| The page | `links/src/worker.js`, `https://coconuts.acme.example/review` | Asks for the password. Shows the link as a button "Open Coconuts" and as text. |
| The desk of the relay | `relay/src/review.js`, routes `/v1/review/*` | Checks the password. Holds the request until the review Mac answers. Keeps the limits. |
| The desk of the Mac | `scripts/review_desk.py` | Asks the relay for requests. Makes a direct phone link with `coconuts pair-link`. Saves the sample widgets, answers each question with a sample, removes old members. |

The pairing itself did not change. Each reviewer iPhone gets an ordinary one-time link (`coconut://pair/<token>`,
one use, ten minutes) and becomes a new member of the review company, with a bento of its own.

The review Mac has no open port. Its desk asks the relay with a long poll, as the relay sidecar does.

## Limits

| Limit | Value | Where |
| --- | --- | --- |
| Requests for a link from one IP | 5 a minute, right or wrong password | `REVIEW_LINKS` in `relay/wrangler.toml`, `REVIEW_PAGE` in `links/wrangler.toml` |
| Links in all | 30 an hour, 200 a day | `REVIEW_HOURLY`, `REVIEW_DAILY` (variables of the relay), else the defaults in `relay/src/review.js` |
| Open requests | 8 | `MAX_QUEUE` in `relay/src/review.js` |
| Wait for the review Mac | 20 seconds | `ANSWER_SECONDS` |
| Members at one time | 20 | `max_members` in `desk.json` |
| A member without a question | removed after 48 hours | `expire_hours` |
| A member that never paired | removed after 60 minutes | `unpaired_minutes` |

The relay sidecar of one Mac keeps 31 phones (`team_phone_admin.RELAY_PHONES`). Keep `max_members` well under it.

## Set it up

The commands below use these names. Change them in one place if you choose others.

```sh
REVIEW_USER=coconutreview
REVIEW_HOME=/Users/$REVIEW_USER
INSTALL=$REVIEW_HOME/Coconut
DATA=$INSTALL/.runtime/host
DESK=$REVIEW_HOME/review-desk
COMPANY="App Review"
AGENT_HOME="$REVIEW_HOME/coconuts/app-review"
HELPERS=$REVIEW_HOME/Library/Coconuts/Contents/Helpers
PYTHON=/opt/homebrew/bin/python3     # Python 3.11 or later
as_review_user() {
  sudo -u "$REVIEW_USER" -H env COCONUT_INSTALL_DIR="$INSTALL" "$@"
}
```

What was checked: on 2026-12-17 the desk ran against a scratch service of this repository
(`scripts/tests/test_review_desk.py`): the sample widgets came on the bento of a paired phone, and a question got the
sample answer. On 2026-12-10 the steps 2 to 7 ran on a Mac with the desk of that day. Not checked with the desk of
today: the steps below on a Mac, and a real iPhone (step 9). Check those when you do them.

### 1. The macOS user

```sh
sudo sysadminctl -addUser "$REVIEW_USER" -fullName "Coconuts Review" -password -
```

`-password -` asks for the password. Do not make the user an admin. The user needs no login at the screen: launchd
starts its two programs (steps 4 and 8).

The Mac must stay awake and on the network. Turn off sleep in System Settings, Energy. After a restart, a Mac with
FileVault waits for a person to unlock the disk.

### 2. The source

The review service runs from a Git checkout in the home of the review user. It does not update by itself. That is
on purpose: the Mac that App Review uses changes only when a person changes it.

```sh
sudo -u $REVIEW_USER -H git clone https://github.com/antiwork/coconuts-for-work.git "$INSTALL"
```

A checkout has no company file, so it is the example company and reaches no relay. Give the checkout the company
file of the deployment before the service starts, and before each `git pull` of a checkout from before the company
file ([company.md](company.md)):

```sh
sudo -u $REVIEW_USER -H cp company.json "$INSTALL/company.json"
sudo -u $REVIEW_USER -H $PYTHON "$INSTALL/scripts/company.py" check    # names the company and the file
```

Use a verified [command archive](../mac/README.md#updates) for the same deployment. Put it where the review
account can read it, for example at `$REVIEW_HOME/Coconuts.zip`. Unpack it under that account. Skip
`coconuts install` because the review service runs under its own launch daemon.

```sh
sudo -u $REVIEW_USER -H ditto -x -k "$REVIEW_HOME/Coconuts.zip" "$REVIEW_HOME/Library"
as_review_user "$HELPERS/coconuts" version
as_review_user test -x "$HELPERS/team-helper"
as_review_user test -x "$HELPERS/tunnel-sidecar"
```

### 3. The relay route and the phones

The review account has no login item. Set up its relay route and turn on its phones before the first start.

```sh
as_review_user COCONUT_SIDECAR=$HELPERS/tunnel-sidecar $PYTHON "$INSTALL/scripts/tunnel.py" route --data-dir "$DATA"
sudo -u $REVIEW_USER -H sh -c "umask 077; : > '$DATA/team-phones'"
```

The first command registers a relay route of its own (`$DATA/tunnel/route.json`) and builds the push helper
(`$DATA/push/push-encrypt`), which needs the Command Line Tools. Without the helper the phones work, with no
notifications: the command says so. The second command turns the phones on.

### 4. The service

The Coconuts of this Mac uses the ports 8960 and 8961. The review service takes 8980 and 8981. Check that nothing
uses them: `lsof -nP -iTCP:8980 -iTCP:8981 -sTCP:LISTEN`.

Try the service with the data folder, ports and command helpers of the review account.

```sh
as_review_user COCONUT_TUNNEL_PORT=8981 COCONUT_SIDECAR=$HELPERS/tunnel-sidecar COCONUT_TEAM_HELPER=$HELPERS/team-helper \
  $PYTHON "$INSTALL/scripts/host.py" serve --data-dir "$DATA" --port 8980
```

It prints "Coconuts is listening on 127.0.0.1:8980" and "The phones of the members connect through the relay
sidecar". `$DATA/tunnel/status.json` then says `"state":"connected"`. Stop it with Control-C.

To keep it running, give launchd this file as `/Library/LaunchDaemons/com.acme.coconuts.review.plist` (owner
`root:wheel`, mode 644), with the paths written out:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.acme.coconuts.review</string>
  <key>UserName</key><string>coconutreview</string>
  <key>WorkingDirectory</key><string>/Users/coconutreview/Coconut</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/python3</string>
    <string>/Users/coconutreview/Coconut/scripts/host.py</string>
    <string>serve</string>
    <string>--data-dir</string><string>/Users/coconutreview/Coconut/.runtime/host</string>
    <string>--port</string><string>8980</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>HOME</key><string>/Users/coconutreview</string>
    <key>USER</key><string>coconutreview</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>COCONUT_TUNNEL_PORT</key><string>8981</string>
    <key>COCONUT_SIDECAR</key><string>/Users/coconutreview/Library/Coconuts/Contents/Helpers/tunnel-sidecar</string>
    <key>COCONUT_TEAM_HELPER</key><string>/Users/coconutreview/Library/Coconuts/Contents/Helpers/team-helper</string>
    <key>PYTHONUNBUFFERED</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/Users/coconutreview/Coconut/.runtime/host/logs/service.log</string>
  <key>StandardErrorPath</key><string>/Users/coconutreview/Coconut/.runtime/host/logs/error.log</string>
</dict></plist>
```

```sh
sudo -u $REVIEW_USER -H mkdir -p "$DATA/logs"
sudo launchctl bootstrap system /Library/LaunchDaemons/com.acme.coconuts.review.plist
sudo launchctl print system/com.acme.coconuts.review | grep -E "state|pid"
```

Nobody ran this file under launchd yet. If the service does not start, read `$DATA/logs/error.log`.

To update the helpers, repeat the archive step and restart both daemons as in
[Update the review service](#update-the-review-service).

### 5. The company and the agent

```sh
as_review_user "$HELPERS/coconuts" setup company --company "$COMPANY" --you "Review Mac" --agent Demo --folder "$AGENT_HOME"
as_review_user "$HELPERS/coconuts" company
```

Check that the company is active with one agent called Demo. The desk supplies the sample answers.
Leave the agent disconnected from models, MCP clients and skills.

### 6. The secrets of the relay

Two secrets, each stored only as its SHA-256. The relay never has the password or the token itself.

```sh
# The host token: the desk of the Mac makes it and prints only its hash.
sudo -u $REVIEW_USER -H $PYTHON "$INSTALL/scripts/review_desk.py" token --data "$DESK"
(cd relay && npx wrangler secret put REVIEW_HOST_TOKEN_HASH --config wrangler.company.toml)       # paste the hash

# The review password: choose a long one, for example five random words. The command asks for it and does not show it.
$PYTHON scripts/review_desk.py hash
(cd relay && npx wrangler secret put REVIEW_KEY_HASH --config wrangler.company.toml)              # paste the hash
```

The password is not typed into a command line, so it is in no shell history. The page and the relay compare it
without the companies around it. Anyone with the password can get a pairing link. The limits above bound that.

Deploy the relay before the secrets, and the page after the relay:

```sh
(cd relay && npm ci && npm run deploy)     # adds the ReviewDesk class (migration v7) and two rate limits
(cd links && npm ci && npm run deploy)        # adds /review, the binding RELAY and one rate limit
```

`https://coconuts.acme.example/review` needs no new DNS record and no new route: the route of `links/wrangler.toml`
already covers each path of the host.

Then give the password to App Store Connect: in the version of the app, under App Review Information, tick
"Sign-in required", and put `review` as the user name and the password as the password. The page asks for no user
name, and the review notes say so.

### 7. The desk

```sh
sudo -u $REVIEW_USER -H cp "$INSTALL/review/desk.example.json" "$DESK/desk.json"
```

The example reads the relay from the company file and runs `~/Library/Coconuts/Contents/Helpers/coconuts`.
Adjust `space` (the company), `agent_home` and `install` if you changed those names. The optional `broker`
and `coconut` keys override the relay and command.

```sh
sudo -u $REVIEW_USER -H $PYTHON "$INSTALL/scripts/review_desk.py" once --data "$DESK"
```

`once` saves the starter widgets, removes old members, answers one question if one waits and asks
the relay one time. It prints one line for each thing that it did, and one line for each thing that failed.

To keep it running, `/Library/LaunchDaemons/com.acme.coconuts.review-desk.plist` (owner `root:wheel`, mode 644):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.acme.coconuts.review-desk</string>
  <key>UserName</key><string>coconutreview</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/python3</string>
    <string>/Users/coconutreview/Coconut/scripts/review_desk.py</string>
    <string>run</string>
    <string>--data</string><string>/Users/coconutreview/review-desk</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>HOME</key><string>/Users/coconutreview</string>
    <key>USER</key><string>coconutreview</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>PYTHONUNBUFFERED</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/Users/coconutreview/review-desk/desk.log</string>
  <key>StandardErrorPath</key><string>/Users/coconutreview/review-desk/desk.log</string>
</dict></plist>
```

```sh
sudo launchctl bootstrap system /Library/LaunchDaemons/com.acme.coconuts.review-desk.plist
```

What the desk does:

- It asks the relay for requests, 25 seconds at a time. While the relay or the network is down it waits 5 seconds,
  then longer, up to a minute, and tries again.
- For each request it makes a member "Reviewer <date> <number>" and answers with the link. It deletes the picture
  of the link that the tool writes. It prints no link.
- Once a day it saves the sample widgets of Finance, Product, Support and Marketing again (`WIDGETS` in the script). The figures
  are made up, and the line under each widget says so.
- It takes each question of a reviewer as the MCP server of an agent does (`/v1/sessions/next`) and answers it with
  one sample widget. The line under it says that it is a sample and that the agent of a company answers with the data
  of the company.
- Each minute it removes the members that never paired. At `quiet_hour` (UTC) it removes the members without a
  question for `expire_hours`, in one batch: each removal of a paired member restarts the relay sidecar, and the other
  phones connect again a few seconds later. At `max_members` it removes the member that was unused the longest.
- It removes only members whose name starts with `member_prefix`.

### 8. Check without a phone

```sh
curl -s https://coconuts-relay.acme.example/v1/review/health     # {"ok":true,"seen":...,"age":<under 90>}
curl -s -o /dev/null -w '%{http_code}\n' https://coconuts.acme.example/review     # 200
sudo -u $REVIEW_USER -H tail "$DESK/desk.log"
```

### 9. Check with a test phone

1. Install the build that goes to review. Open it: it shows "Pair with your Mac".
2. In Safari on that iPhone open `https://coconuts.acme.example/review` and enter the password.
3. Tap "Open Coconuts". The phone pairs. If the app does not open, copy the link and paste it under "Or paste a
   pairing link".
4. The bento shows Finance, Product, Support and Marketing with the sample figures.
5. Ask a question. "Working…" shows, then the sample widget, in a few seconds. Open it and ask for a change: the
   sample comes again.
6. Hold the empty space under the widgets, then unpair. Do the steps again: the phone gets a new bento.
7. `as_review_user $HELPERS/coconuts member` lists the members. `desk.log` has one line for each link and each answer.

Do this check before each submission, and read the health of step 8: a review Mac that is offline fails the review.

## Turn it off

- At once, for everyone: `(cd relay && npx wrangler secret delete REVIEW_KEY_HASH --config wrangler.company.toml)`. Each route of the desk then
  answers 503 `{"error": "off"}`, and the page says that the review is closed. A new `wrangler secret put` turns it
  on again, also with a new password.
- The desk of the Mac: `sudo launchctl bootout system/com.acme.coconuts.review-desk`.
- The service: `sudo launchctl bootout system/com.acme.coconuts.review`. The paired phones then say that the Mac
  is offline.
- One phone: `as_review_user $HELPERS/coconuts member remove <member ID>`.

A phone that paired stays paired after the password changes, until its member is removed.

## Update the review service

For an existing desk, keep the agent folder. Check the overrides in `$DESK/desk.json`. Remove `coconut` if it
points into the retired Mac app and `broker` if it points to the example relay. Follow step 2 to stage the
command. In the service plist, use the two helper paths in step 4. If you changed the plist, reload that
daemon so launchd reads the new paths.

```sh
sudo -u $REVIEW_USER -H git -C "$INSTALL" pull --ff-only
sudo launchctl kickstart -k system/com.acme.coconuts.review
sudo launchctl kickstart -k system/com.acme.coconuts.review-desk
```

A review Mac from before 2026-12-16 has the service and the desk of the app with a chat. The app of today reads a
bento, which that service does not have, so update it before a build of the app of today goes to review. After the
pull, take `pages` and `seed` out of `$DESK/desk.json` (the desk of today refuses settings that it does not know), run
`review_desk.py once`, and do the check of step 9. Not checked: this move on a Mac.

## The exception

The rule of the relay is that it sees routing IDs, times and sizes, never content and never a secret
(relay/README.md). The desk breaks that rule in one place: the answer of the review Mac to a request is a pairing
link, and the link holds the one-time pairing code of the review Mac. It passes the relay Worker and the links Worker
in plain text, inside TLS.

The owner accepted this on 2026-12-10 for the review company only, because a reviewer has no second device to carry a
code, and nobody on our side can act when a reviewer starts. What bounds it:

- The link is for the review Mac only. That Mac has one company with sample widgets and no model. It has
  no data of a customer.
- A link works once, for ten minutes, and makes a new member with a bento of its own, in a company that has only samples.
- The relay keeps the link only in the memory of the two open requests. It stores and logs nothing of it
  (`relay/src/review.js` has no `console` call, `[observability]` is off in both Workers, and the tests check it).
- The password and the host token are in the relay only as hashes.

Whoever runs the relay could still read a link as it passes, and pair a phone with the review Mac. No other Mac uses
these routes, and no other pairing may: a link of a person's Mac never goes through them.
