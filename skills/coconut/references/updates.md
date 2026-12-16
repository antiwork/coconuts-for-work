# Coconuts updates

## How Coconuts updates

The `coconuts` command updates itself from the Coconuts update feed. There is no Mac app. The command is the folder `~/Library/Coconuts`, and it carries the Coconuts source. An update has two parts:

1. The command downloads the newer build, checks its signature, and puts the new folder in the place of `~/Library/Coconuts`. The service keeps running during this part.
2. The new command installs its source in the install folder (default `~/Coconut`) with `coconuts update --source`. If another install still runs, it waits for it, for up to 30 minutes. When that install put in the same source, it changes nothing.

The second part is safe for running work:

1. The service starts no new turn. The running agent turns finish. The update waits up to ten minutes for them, then it stops the service.
2. The update replaces the source files. It checks each hash first. It refuses to replace a file that somebody changed.
3. It starts the service and waits for its health check.
4. If a step fails, it restores the earlier source. It does not restore an older database.

To find why an update failed, read `.runtime/host/logs/install-source.log` in the install folder. It has the output of each step and the traceback of the failure.

The LaunchAgent `com.acme.coconuts.login.update` runs `coconuts update --automatic` at login and then every hour. It writes to `update.log` of the data folder.

## Update Coconuts now

Run `coconuts update` in a shell. The command checks the update feed. It returns when the new command is in place, and prints one of these results:

- `Coconuts <version> is up to date.`
- `Coconuts <version> is in place. The service updates after its running agent work finishes. ...` The update LaunchAgent installs the source after the running agent work, also the turn that ran the command.
- `The update check failed: <reason>`

Later, run `coconuts status`. The update is complete when `Last update result` says `installed`.

Do not add `--wait` inside an agent turn or your own turn. The service update waits for all running turns, so the command would wait for itself. A person in Terminal can use `coconuts update --wait`. It waits up to 30 minutes for the end.

## Automatic updates

When automatic updates are on, the `coconuts` command checks every hour and installs a new version without a question.

- To turn them off: `coconuts settings automatic-updates off`.
- To turn them on: `coconuts settings automatic-updates on`.
- To show the settings: `coconuts settings`.

Ask the person before you change this setting.

Every Mac gets the same builds. The feed has no update channel.

## Read the update state

`coconuts status` prints these update lines:

| Line | Meaning |
|---|---|
| `Coconuts` | The version and the build of the command. |
| `Automatic updates` | `on` or `off`. |
| `Last update check` | The time of the last check, or `never`. |
| `Last update result` | `up to date`, `installing <version>`, `installed <version>`, or `failed`, with a time. |
| `Pending install` | Shows only while the command waits for the service update. The service updates after its running agent work. |
| `Last update error` | The error of a failed update, or `none`. |
