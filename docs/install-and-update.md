# Install Coconuts and update it

## Install

Use the install command from your company on a Mac running macOS 15 or later. The example address here
comes from [company.example.json](../company.example.json). A deployment supplies its own [company file](company.md).

```sh
curl -fsSL https://coconuts-updates.acme.example/install | bash
```

The installer puts the signed command in `~/Library/Coconuts` and the service in `~/Coconut`.
Run `coconuts status` to check the service and relay. The command starts the service at login.

## Set up a Mac for a company

```sh
coconuts setup company --you Ann --company Acme --agent Juno
coconuts setup
coconuts settings phones on
```

Use your own names. With no options the command suggests names and a folder under `~/coconuts`.
A second run reuses the active company this Mac made and the agent with the same folder.
To join an existing company, pipe its invite link to `coconuts company join`.
Use `coconuts company` to check membership.

## Connect the agent

Run [Claude Code or Codex with MCP](mcp.md) in the agent folder that `coconuts setup` prints.
Give the client the company’s approved access to GitHub and any other sources it watches.
The company’s Mac must be awake and a client must be listening to answer requests and scheduled refreshes.
The example loop waits locally and starts Claude Code only when there is work.

`coconuts github status` checks the GitHub CLI account. `coconuts skills install` copies the
bundled guides to the agent folder and leaves local edits in place. The MCP client owns the model login.

## Pair the iPhone

Open [the app](app.md) on the phone or in the browser. For an iPhone build, see
[install on an iPhone](iphone-install.md). Run the command it shows on the company’s Mac.

```sh
coconuts member pair <code> <name>
```

The code works once for ten minutes. Alternatively, run `coconuts member invite <name>` and scan
the QR code or paste the link in the app. Use `coconuts member` to find an existing member’s ID and
use that ID instead of the name to pair another device. Include the company if the Mac has several.
Give pairing links only to the intended member. Pairing gives access to the company’s bentos.

To disconnect, hold the empty space below the widgets and choose **Unpair this phone**. On the Mac,
`coconuts member remove <phone ID>` revokes one device. A member ID revokes all of that member’s devices.

## Check the first widget

Ask for something the client can read, such as “Watch what our agent spent this week.”
The working widget appears at the top of the bento. Open it when ready and ask for a change.
Check its time and cost. Inspect the same result with `coconuts member widgets Ann` and
`coconuts spend --by session`. Another member can add it from Ann’s bento.

If the widget stays working, check the company and agent folder with `coconuts setup`, then check the
MCP client. If it fails, the widget shows why. The previous good display stays visible.

## Update

`coconuts update` checks the feed. `coconuts status` shows the last result. The release agent starts the Mac
release twice a day. The command checks the archive length and its EdDSA signature against the key in its
Info.plist. The source installer checks each file hash, asks the service to drain for up to ten minutes,
then replaces the source and restores the previous service mode. It keeps the data folder. See the
[command and update protocol](../mac/README.md#updates) and [signed app updates](app.md#build-and-update).

## Remove Coconuts

Stop the MCP client. To leave a company, run `coconuts company leave --confirm "Acme"` with its name.
Check the list with `coconuts company`. Back up data you intend to keep before running
`coconuts uninstall`. It removes the LaunchAgents, settings and local service data, and moves the install
folder to the Trash. The agent’s own folder stays. Remove the command folder and its link separately
if you also want to remove the command.
