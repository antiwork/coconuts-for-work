# Install and update Coconuts

A company needs no Mac: [start it in the app](app.md#start-a-company). This page is for a company that runs its own.

## The company’s Mac

On macOS 15 or later, choose **Send to my computer** or **Copy** on your phone.
Paste the message into a coding agent on the Mac. For Terminal, open the link and choose **Copy command**.
The Mac checks the installer’s SHA-256, runs `coconuts member pair <code>` and registers [MCP](mcp.md) with installed clients.
Reopen Coconuts to pair the first member. The phone code works once for 24 hours, or ten minutes on older relays.

For a manual install without a phone, use your company’s address and names in place of this [example](company.md).
Allow pairing in setup.

```sh
curl -fsSL https://coconuts-updates.acme.example/install | bash
coconuts setup company --you Ann --company Acme --agent Juno
coconuts setup
```

Sign in to Claude Code or Codex on the Mac, and give it read access to the sources that you want to watch, such as
GitHub and Google Workspace. Keep the Mac awake. Check `coconuts status`. Free data updates work with scheduled AI off.

## One invite per member

Run `coconuts member invite Ben` and send Ben the private link or QR code. Each step works once for 24 hours.
Both pairing commands can exit 0 after three minutes. Opening the app or link finishes pairing automatically.

1. **Get the app**. Scan the QR code for the [phone app](iphone-install.md) or pair a browser.
2. **Connect Claude Code or Codex**. Follow the [computer step](mcp.md#on-your-computer) with Node.js 22 or later.

Check `coconuts member`. Use `coconuts member remove <device ID>` to revoke one device or a member ID to revoke
all their devices and unused invites. To invite the same member again, use their ID in place of Ben.

## Updates and removal

The [Mac command](../mac/README.md#updates) checks hourly. Run `coconuts update` to check now.
The [app](app.md#build-and-update) takes signed updates. To replace the member’s server,
revoke its device ID and run a fresh command from the app.

Before removing the service, back up the data and run `coconuts agent off` and `coconuts mcp remove`.
Then `coconuts uninstall` removes the jobs and service data and moves the install folder to the Trash.
The agent folder stays.
