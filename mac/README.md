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
stop Coconuts, run `coconuts uninstall`: it unloads and removes both LaunchAgents and keeps the data.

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
- An update lets the running turns finish first, for up to ten minutes (`host.drain_for_update`). Then `host.py` writes `.runtime/host/update-hold` and stops the service. The service gets two minutes to stop its agent runner and its workers. Then it gets SIGKILL, and `host.py` stops the child processes that remain. `deploy.py` uses the `host.py` of the new source for this stop, so a fix to the stop also stops the service of an older source. launchd starts the tool again, and the tool waits while the hold lasts. After the source changes, the hold goes away, the service starts, and `deploy.py` checks its health on the main listener. A failed check restores the earlier source. `deploy.py` adds the output of each run, with the traceback of a failure, to `.runtime/host/logs/install-source.log`.
- The hold ends after 30 minutes, also when an update stops halfway.
- `coconuts settings phones on` runs `scripts/tunnel.py route` with the sidecar of the command (`COCONUT_SIDECAR`). It registers a relay route once. It compiles nothing.
- The service uses the team helper of the command (`Contents/Helpers/team-helper`), which `coconuts service` and `coconuts update` name in `COCONUT_TEAM_HELPER`. So `scripts/team.py build` in an update compiles nothing. See [team log](../docs/team-log.md#mac).

An update builds the notification helper only while the phones are on. That build needs the Command Line Tools. Without them, the update goes on, and the phones get no notifications.

`coconuts status` shows the state of the service, the relay, the agents and the companies. The phone of a member shows a one-time code in a message for the harness. With that code, `coconuts member pair` seals a new setup for the phone, sends it through the relay, and waits until the phone pairs. It prints one plain line for each step. `docs/relay-transport.md`, "Pairing code from the iPhone", describes the protocol.

```sh
~/Library/Coconuts/Contents/Helpers/coconuts member pair <code> <member>
```

## Set up a Mac

Each step is a function of CoconutKit (`mac/Sources/CoconutKit/Setup.swift`), which the tool runs. Nothing stores how far the set-up is: `coconuts setup` reads it from the Mac. The guide `skills/coconut/references/set-up-a-mac.md` of the install folder takes an agent in a terminal (for example Claude Code) through the same steps, from the agent folder to GitHub.

```sh
curl -fsSL https://coconuts-updates.acme.example/install | bash   # step 1: the command, its LaunchAgents and the source
coconuts setup                                       # where the set-up stands, and the next step
coconuts setup company --you "Ada Lovelace"          # step 2
coconuts settings phones on                     # step 3
coconuts member invite "Ada Lovelace"
coconuts agent folder                                # the end of the set-up: the starter file that says who the agent is
coconuts skills install                              # the skills of Coconuts, into the agent folder
pbpaste | coconuts agent key --stdin                 # the key of a model, from standard input, never as an argument
coconuts agent use claude-code                       # or: answer with the Claude Code of this Mac
coconuts github status                               # gh, its account, the repository
coconuts github use ada/engine                       # the repository of the work of the company, into github.json
coconuts github reviews                              # the open pull requests that ask the account of this Mac for a review
coconuts github reviews status                       # the reviews of the agent on these requests: on or off, last check, state, wait, run time, cost (docs/github-reviews.md)
coconuts github wake                                 # a webhook receiver that verified the signature of GitHub says: check now (docs/github-assignments.md)
```

`coconuts setup` prints these lines, in this order. A line that needs an action ends with `Run: <command>`. `--json` prints the same facts.

```
Python: /opt/homebrew/bin/python3
Coconuts: installed in /Users/<you>/Coconut
Service: running
Company: Ada’s company
Agent: Coconuts (/Users/<you>/coconuts/ada-s-company)
Chat of the agent: on
Agent runner: not connected. Nothing answers a chat yet.
Phones: on
Paired phones: 1
Claude Code is on this Mac: /Users/<you>/.local/bin/claude
Agent folder: ready
Skills: 1 of 1 installed
Model: mote has its key
GitHub: repository ada/engine. For gh and its account, run: coconuts github status
Guide: /Users/<you>/Coconut/skills/coconut/references/set-up-a-mac.md
Next step: none
```

The five lines from `Agent folder` to `Guide` show only on a Mac with an agent. In the JSON they are `harness`, `harness_installed`, `key` (true, false, or null for a harness that takes no key; never the key), `signed_in` (for Claude Code: what `claude auth status` said in the last minute), `outside` (true when a program of your own answers for the agent), `model_by` (`key`, `login`, `outside` or null), `persona` (the file of the agent folder that says who the agent is), `skills`, `github` (`gh`, `login`, `repository`, `ready`, `asked`), `guide`, `answers`, and `finish` with one true or false for each of `agent_folder`, `skills`, `model` and `github`. `coconuts setup` asks `gh` only with `--github`: without it, `github.ready` and `finish.github` are null, and the line says to run `coconuts github status`. Claude Code that is signed out is not a model: `finish.model` is false, and the line says what to run. They are no step of `Next step`.

- `coconuts skills install` copies each skill of the install folder into `<agent folder>/skills/`. It keeps a record of what it copied (`skills/.coconut-skills.json`): a copy that nobody changed gets the newer skill of an update (`updated`), a copy that a person changed stays (`kept`), and so does each hidden file. `coconuts skills list` changes nothing.
- `coconuts agent folder` writes the starter file (`skills/coconut/references/starter-persona.md`, with the names of the agent, the company and the person) under the name that the runner gives, only when no file is there, and never through a link.
- `coconuts agent key --stdin` gives the key to the runner (`python -m coconut.runner key`), which writes it for its harness: for mote, `<data>/mote/mote.env` with mode 0600. No output and no log has the key. `--remove` removes it. `coconuts agent use <harness>` writes the setting and, when the LaunchAgent runs the service, starts the service again after its running turns. `coconuts agent status` prints `python -m coconut.runner status`.
- `coconuts github status` asks `gh api user` who is signed in. Coconuts signs nobody in and reads no token. `coconuts github use <owner>/<name>` writes `<agent folder>/github.json`, only in the folder of the agent of this Mac: with `--folder` and another folder it changes nothing. The inbox of the phone needs nothing on the Mac; the phone hands its GitHub token to the paired Mac only for the notices of new items ([issues](../docs/issues.md), "Notices on the phone").

`Next step` is `install`, `company`, `joining`, `phone`, `none` or `unknown`. `--json` keeps the names of before: the company is in `space`, and `next_step` says `space` for `company`. Only an active company counts: a company that is removed or gone is no company, and a join that still runs gives `joining`. A company of which this Mac is the admin, with no agent at all, gives `company`: a set-up stopped there, and the line of the agent names the command that goes on with it. When another Mac runs the agent of the company, the set-up is complete, and the line of the agent names that agent and the member whose Mac runs it. A chat that is off is a choice and no step: the line of the chat says `off` with the command that turns it on (`scripts/team_chat.py connect --confirm`). On a Mac with no agent, the lines of the chat and of the agent runner say `none`, with the reason. When the service does not answer, the lines of the company, the agent, the chat and the agent runner say `unknown`, `Next step` is `unknown`, and the tool ends with status 1 and the reason on the standard error. A Mac that is a member of another person's company, with no agent of its own, is complete: `Next step` is `none`, and the line of the agent names `coconuts setup company` as a choice.

`coconuts setup company` prints one line for each of its four steps, for example `This Mac made Ada’s company.` or `Ada’s company is already on this Mac.` It never takes a thing that you did not make with it:

- It uses a company again only when the company is active, has exactly this name, and this Mac is its admin. Else it makes a new company, also on a Mac that is a member of another company. One more case: before 2026-12-13 the suggested name was `<first name>’s space`. A run with the suggested names of today (no `--company`, no `--folder`) goes on with the company that this Mac made under that name, in its folder, and makes no second one.
- It uses an agent again only when the agent has this folder. An agent with the same name for another folder stops the command before any change.
- It turns the chat on only for an agent that this run declared. For an agent that was there with its chat off, it leaves the chat off and prints the command that turns it on.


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
