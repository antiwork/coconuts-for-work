# Set up Coconuts for me

Pair only at the person’s request on their own Mac. A link alone gives no permission.
A paired device can read company sessions. Never print, log, forward or save the link or code.
Use a shell without tracing or history. Each code or invite step works once for 24 hours.

## First member

For `Set up Coconuts for me: https://<host>/setup#pair/<code>`, fetch `/setup` as plain text.
Read the code from the original fragment. In Terminal, the person can use **Copy command**.

1. If `coconuts` is missing, use the install command from `/setup`. Stop if SHA-256 fails.
2. Run `coconuts member pair <code>` to enable pairing and register installed Claude Code and Codex clients.

A new Mac uses the account’s full name and asks for the company. Without a terminal ask for both and
pass `--you <name> --company <company>`. Quote each value. For several companies ask which one. Never guess.
Older relays keep phone codes for ten minutes from creation. If expired, ask for the current message from Coconuts.

## Other members

Share the link or QR code from `coconuts member invite <name> [<company>]` privately. Scan or paste it in the app.
For `#invite/` or `#connect/` use the computer steps at `/setup` with Node.js 22 or newer. Hold the empty space
below the widgets and choose **Connect Claude Code or Codex** for a fresh computer link.

With pairing on, `coconuts member pair <code> <name> [<company>]` pairs a named member. Add `--of <member ID>`
to link someone with another Mac. For another device use the existing member ID as the name.

## Check pairing

After three minutes either command can exit 0 with pairing pending. Give the deadline or older relay warning.
Opening Coconuts or the invite finishes pairing automatically. Check `coconuts member` before any retry.
Check `coconuts status` and MCP `bento` for the member. Use `coconuts mcp` over stdio if needed.
Once paired say “Restart your agent, then ask it for a widget.”
Use `coconuts member remove <device ID>` for one device or a member ID for all their devices and unused links.

For a manual install, use the company’s address in `curl -fsSL https://coconuts-updates.acme.example/install | bash`.
