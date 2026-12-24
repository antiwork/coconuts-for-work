# The coconuts command

There is no Mac app (the owner on #800, 2026-12-16: "No need for a Mac app. Just CLI and web app"). A Mac runs the
Coconuts service of its companies with the `coconuts` command, and a member works in the app on the phone or in the web
app (docs/app.md). A person and an agent type the same commands in Terminal.

This package (`mac/Package.swift`) has `CoconutKit` and the tool (`mac/Sources/CoconutTool`). `scripts/mac_command.py`
puts the tool, the relay sidecar, the team helper and the source package into one folder, which `updates/install.sh`
places at `~/Library/Coconuts`:

```
~/Library/Coconuts/Contents/Info.plist                        the version, the company values and the update feed
~/Library/Coconuts/Contents/Helpers/coconut                   the tool that the LaunchAgents run
~/Library/Coconuts/Contents/Helpers/coconuts                  a link to it: the name that a person types
~/Library/Coconuts/Contents/Helpers/tunnel-sidecar            the relay sidecar
~/Library/Coconuts/Contents/Helpers/team-helper               the helper of the team log
~/Library/Coconuts/Contents/Resources/coconut-source.tar.gz   the source package, with package.json and deploy.py
```

`coconuts install` writes two LaunchAgents in `~/Library/LaunchAgents` (`LaunchAgents.swift`):

- `com.acme.coconuts.login.service` runs `coconuts service`. The tool finds a Python 3.11 or later and starts
  `host.py serve` from the install folder. While the phones of the members are on, the service runs the relay sidecar
  as its child.
- `com.acme.coconuts.login.update` runs `coconuts update --automatic` at load and then every hour.

Each plist runs `Contents/Helpers/coconut`, which an update replaces in place, so the path in a plist stays right. To
opt in to scheduled widget refreshes, run `coconuts agent on`. A third LaunchAgent waits for a widget to come due and starts the
chosen client. `coconuts agent off` removes just that job. `coconuts uninstall` removes all three jobs and
the service data.

The install folder is `~/Coconut`. The LaunchAgents read another folder from the preferences of the command:

```sh
defaults write com.acme.coconuts.mac InstallDirectory /path/to/folder
```

`COCONUT_INSTALL_DIR` changes the folder for one `coconuts` command in Terminal. The folder must be inside the home
folder. `coconuts install` and `coconuts uninstall` refuse a `COCONUT_INSTALL_DIR` that names another folder than the
one of the service. `coconuts install` refuses while the LaunchAgent of `host.py install-service` or `tunnel.py install`
exists: run `python3 ~/Coconut/scripts/host.py migrate-to-app` first.

## Install and update

The command carries the Coconuts source: `Contents/Resources/coconut-source.tar.gz`, its package ID, and
`scripts/deploy.py`. `coconuts install-source` installs that source with `deploy.py receive`.

- `coconuts install` loads the two LaunchAgents, then installs the source. The service tool waits until the source
  exists. A second run is safe.
- An update waits for active widget updates, for up to ten minutes (`host.drain_for_update`). Then `host.py` writes `.runtime/host/update-hold` and stops the service. The service gets two minutes to exit. Then it gets SIGKILL, and `host.py` stops the child processes that remain. `deploy.py` uses the `host.py` of the new source for this stop, so a fix to the stop also stops the service of an older source. launchd starts the tool again, and the tool waits while the hold lasts. After the source changes, the hold goes away, the service starts, and `deploy.py` checks its health on the main listener. A failed check restores the earlier source. `deploy.py` adds the output of each run, with the traceback of a failure, to `.runtime/host/logs/install-source.log`.
- The hold ends after 30 minutes, also when an update stops halfway.
- `coconuts settings phones on` runs `scripts/tunnel.py route` with the sidecar of the command (`COCONUT_SIDECAR`). It registers a relay route once. It compiles nothing.
- The service uses the team helper of the command (`Contents/Helpers/team-helper`), which `coconuts service` and `coconuts update` name in `COCONUT_TEAM_HELPER`. So `scripts/team.py build` in an update compiles nothing. See [team log](../docs/team-log.md#mac).

An update builds the notification helper only while the phones are on. That build needs the Command Line Tools. Without them, the update goes on, and the phones get no notifications.

## Set up a Mac

Open the [phone link](../docs/app.md#pair) or run `coconuts member pair <code>`. It pairs the first member,
enables pairing and registers [MCP](../docs/mcp.md) with Claude Code and Codex where installed.
A new Mac uses your account’s full name and asks for a company. Without a terminal run
`coconuts member pair <code> --you <name> --company <company>`.

For [manual setup](../docs/install-and-update.md), run `coconuts setup company`, then `coconuts setup`.
Read the current state with `coconuts setup --json`. Invite another member with `coconuts member invite Ben`.
Phone codes and each invite step work once for 24 hours. An older relay keeps phone codes for ten minutes.
After three minutes either command can exit 0 with pairing pending. Open Coconuts to finish and check
`coconuts member`. With `--json`, invite returns immediately and pair reports `paired`, with the deadline when known.

Use `coconuts help member` for the order of widgets, pictures and pairing another device. Use `coconuts help usage`
for runs reported by other clients. `coconuts github status` checks the Mac’s GitHub CLI login.
`coconuts github reviews` lists that account’s direct review requests and assigned issues across repositories.
Use `--json` for the [Waiting on the agent widget](../skills/coconut/references/github-reviews.md). See
[install and update](../docs/install-and-update.md) and [the app](../docs/app.md).

## Build

```sh
python3 scripts/mac_command.py build
```

The build makes the tool with `swift build` in `mac/.build`, compiles the sidecar and the team helper, and writes
`build/mac/Coconuts` with an ad-hoc signature. Each binary is universal (arm64 and x86_64). It needs macOS 15 or later.
The package has no dependency.

## Updates

The feed is `https://coconuts-updates.acme.example/mac/command.xml`. It has the format of a Sparkle appcast, and the same
EdDSA (Ed25519) key signs each archive; the command checks it with CryptoKit (`CommandUpdate.swift`), with no Sparkle.
The feed and the public key come from the company file (`updates.url` and `mac.sparkle_public_key`,
[docs/company.md](../docs/company.md)). Each host, id and label on this page is the one of the example company:
`scripts/mac_command.py` builds the command with the values of the company file, and a build of the example company
refuses `coconuts install`.

- **Automatic updates** is on by default. Then the update LaunchAgent checks the feed every hour and installs a newer
  build with no question. A Mac that nobody watches never waits on a dialog.
- The feed has one channel, and the command takes the newest build.
- An update downloads the archive, checks its length and its signature, unpacks it beside `~/Library/Coconuts`, checks
  its bundle id, and puts the new folder in the place of the old one. Then the new command installs its source with
  `coconuts update --source`, which lets the running turns finish before it changes the service.

```sh
coconuts status                              # version, automatic updates, last check, last error, service
coconuts update                              # check now and put a newer command in place (--wait: also wait for the service)
coconuts settings automatic-updates on|off
```

`coconuts update` installs a newer build also when automatic updates are off. Without `--wait` it returns when the new
command is in place, and the update LaunchAgent installs the source after the running agent turns, also the one that
ran the command. `coconuts status` then shows "installing", and "installed" when the service runs the new version.
`--wait` waits for the end; use it only outside an agent turn.

Coconut.app, the Mac app before 2026-12-16, read `mac/appcast.xml`, which is not published any more. A Mac with the app
moves to the command with the install script; see [docs/install-and-update.md](../docs/install-and-update.md).

The Worker `coconut-updates` (`updates/`) serves the feed and the install script. See `updates/README.md`.

## Release

The release agent starts `.github/workflows/mac-release.yml` twice a day. It runs these steps in the GitHub environment `mac-release`.

The version is the day of the build in UTC, as `2026.12.9`, like the iPhone app. The build number is the commit count of `main`. A release does these steps:

1. It checks that `SPARKLE_ED_PRIVATE_KEY` belongs to `mac.sparkle_public_key`.
2. It imports the Developer ID Application identity into a temporary keychain.
3. It builds the command and signs each binary with the hardened runtime and a timestamp.
4. It sends the folder to the notary service with `notarytool` and an App Store Connect API key. A folder of binaries
   has no place for a stapled ticket, so Gatekeeper asks Apple for the ticket.
5. It makes `Coconuts-<version>-<build>.zip` and signs it with `scripts/mac_feed.py sign`. An archive over 25 MiB stops the release. The feed publishes it with the start of its SHA-256 in the name, so each file has its own URL.
6. `scripts/mac_feed.py publish` builds the feed: the new archive, plus the newest five archives from the live feed. The archives that the earlier feed named stay for one more release, for clients with a cached feed.
7. It deploys the Worker `coconut-updates` with Wrangler and checks that the live feed has the new build.

A release needs `MAC_DEVELOPER_ID_P12`, `MAC_DEVELOPER_ID_P12_PASSWORD`,
`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `SPARKLE_ED_PRIVATE_KEY` and `CLOUDFLARE_API_TOKEN`.
