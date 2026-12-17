# Install and update Coconuts

## The company’s Mac

On macOS 15 or later, install and sign in to Claude Code or Codex. Use the install command from your
company. This example uses the [example company’s](company.md) address.

```sh
curl -fsSL https://coconuts-updates.acme.example/install | bash
```

Then run these three commands with your own names.

```sh
coconuts setup company --you Ann --company Acme --agent Juno
coconuts setup
coconuts member invite Ben
```

Setup connects each installed client. Allow pairing when asked. Choose whether the Mac should start
a client to answer requests and refresh widgets. Waiting costs nothing. Answers can cost money.
Keep the Mac awake and use `coconuts status` to check it. See [MCP](mcp.md) for the controls.

## One invite per member

Send Ben the link or QR code privately. The Mac waits for the first device to pair.
Each step works once for ten minutes, in either order.

1. Under **Get the app**, pair this browser or open [Coconuts on the phone](iphone-install.md).
2. Under **Connect Claude Code or Codex**, copy the command and run it in Terminal on your
   computer with Node.js 22 or newer and either client installed.

Already paired? Hold the empty space below the widgets and choose **Connect Claude Code or Codex**.
Copy the new command or share it privately with your computer.

Run `coconuts member` to see device IDs. Use `coconuts member remove <device ID>` to revoke one.
A member ID removes all their devices. To invite the same member again, use their ID in place of Ben.

## Updates and removal

The [Mac command](../mac/README.md#updates) checks hourly. Run `coconuts update` to check now.
The [app](app.md#build-and-update) takes signed updates. To replace the member’s server,
revoke its device ID and run a fresh command from the app.

Before removing the service, back up the data and run `coconuts agent off` and `coconuts mcp remove`.
Then `coconuts uninstall` removes the jobs and service data and moves the install folder to the Trash.
The agent folder stays.
