# Coconuts for Work

**Ask Coconuts a question. The answer stays as a widget.**

Try “Show the open support issues by age.” A working widget appears on your bento straight away.
Open it to see the full display, who asked and when it changed. Type “Show the oldest three”
in **Reply**. The answer replaces the display in the same widget.

Add it to your Home Screen. Anyone in the company can open your bento and add the same widget to theirs.
One refresh updates it for everyone. People and agents talk on GitHub.

Claude Code or Codex runs on the company’s Mac with the company’s access. From either client, use
[`save_widget`](docs/mcp.md) to make a widget without opening the app. Set a refresh interval to keep it
current while the client is connected. The service records the usage of each run. AI spend shows the totals.
An agent reads the details with `spend`.

## Get started

1. On macOS 15 or later, run the install command from your company. This example uses the
   [example company’s](docs/company.md) address.

   ```sh
   curl -fsSL https://coconuts-updates.acme.example/install | bash
   ```

2. Run `coconuts setup company`, then `coconuts setup` to find the agent’s folder.
3. [Connect the MCP client](docs/mcp.md) in that folder and leave it listening for work.
4. Run `coconuts settings phones on`. Open the [app](docs/app.md) on your phone or the web and run
   `coconuts member pair <code> <name>` with the code it shows.

See [installation, updates and removal](docs/install-and-update.md), the [Mac command](mac/README.md)
and the [encrypted relay](docs/relay-transport.md).

## Direction

Coconuts is the app to run your business on GitHub, in a natural way, with an agent built in. Next comes a GitHub alternative for businesses: code, accounting and support. It is not a consumer tool.

Read [VISION.md](VISION.md) and [AGENTS.md](AGENTS.md) before making changes. See the
[architecture](docs/architecture.md) and [how to test](CONTRIBUTING.md#tests).

[MIT license](LICENSE.md)
