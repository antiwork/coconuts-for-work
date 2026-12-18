# Install and update Coconuts

## The company’s Mac

On macOS 15 or later, choose **Send to my computer** or **Copy** on your phone.
Paste the message into a coding agent on the Mac. For Terminal, open the link and choose **Copy command**.
Keep Coconuts open while the Mac checks the installer’s SHA-256 and runs `coconuts member pair <code>`.
This pairs the first member and registers [MCP](mcp.md) with Claude Code and Codex where installed.

For a manual install without a phone, use your company’s address and names in place of this [example](company.md).
Allow pairing in setup.

```sh
curl -fsSL https://coconuts-updates.acme.example/install | bash
coconuts setup company --you Ann --company Acme --agent Juno
coconuts setup
```

Keep the Mac awake. Check `coconuts status`. Free data updates work with scheduled AI off.

## One invite per member

Run `coconuts member invite Ben` and send Ben the private link or QR code. The command waits
for the first device. Each step works once for ten minutes.

1. **Get the app**. Scan the QR code for the [phone app](iphone-install.md) or pair a browser.
2. **Connect Claude Code or Codex**. Follow the [computer step](mcp.md#on-your-computer) with Node.js 22 or later.

Run `coconuts member` to see device IDs. Use `coconuts member remove <device ID>` to revoke one.
A member ID removes all their devices. To invite the same member again, use their ID in place of Ben.

## Updates and removal

The [Mac command](../mac/README.md#updates) checks hourly. Run `coconuts update` to check now.
The [app](app.md#build-and-update) takes signed updates. To replace the member’s server,
revoke its device ID and run a fresh command from the app.

Before removing the service, back up the data and run `coconuts agent off` and `coconuts mcp remove`.
Then `coconuts uninstall` removes the jobs and service data and moves the install folder to the Trash.
The agent folder stays.
