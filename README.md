# Coconuts for Work

See your work in GitHub and Google Workspace as live widgets on your phone, such as pull requests to review or
support mail in Gmail. Your agent, Claude Code or Codex, reads both with the access that your company gave it.

One Expo app for the web, iPhone and Android. Start a company in it, connect Claude or Codex as its
agent, and [ask for a widget](docs/mcp.md#with-no-mac). No Mac is needed.

You can also run the company on your own Mac. This is optional.

In [the app](docs/app.md#pair), choose **Send to my computer** or **Copy**. Paste the message into
a coding agent on the [company’s Mac](docs/install-and-update.md), or open the link and choose **Copy command** for Terminal.

`Set up Coconuts for me: https://<host>/setup#pair/<code>`

Reopen Coconuts to finish pairing. Restart your agent, then ask it for a widget.
Use [named values](docs/mcp.md#named-values) for free updates from a webhook, script or MCP.

## On the company’s Mac

Setup installs `coconuts` if needed and runs `coconuts member pair <code>` for the first member.
Invite others with `coconuts member invite <name>`. For a manual install, use your company’s address in place of this [example](docs/company.md).

```sh
curl -fsSL https://coconuts-updates.acme.example/install | bash
```

## Direction

Coconuts is the app to run your business on GitHub and Google Workspace, in a natural way, with an agent built in. Next comes a GitHub alternative for businesses: code, accounting and support. It is not a consumer tool.

Read [VISION.md](VISION.md) and [AGENTS.md](AGENTS.md) before making changes. See the
[architecture](docs/architecture.md) and [how to test](CONTRIBUTING.md#tests).

[MIT license](LICENSE.md)
