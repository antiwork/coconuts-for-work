# Architecture

A widget is the thing a member asks the agent to watch. It shows the answer.
The app, the Home Screen and the MCP client all read the same display.

A company lives on a server: the hosted one, or one that the company deploys ([company.md](company.md)). A Mac is a
client, as a phone is: it runs the web app, and `~/.coconuts/mcp.cjs` connects its agent. No service is installed on
it. A Mac service that a company installed before the service was retired keeps running with no updates, and the app
still talks to it through the [tunnel](relay-transport.md).

## Ownership

| Part | What it keeps |
| --- | --- |
| The company's server: its [`Company` object](#the-server) | Company, members, paired devices, widgets, each member’s list, usage and relay keys |
| Claude Code, Codex, Claude or ChatGPT | The model, its context, credentials and the tools of a run |
| GitHub | Code, issues, comments and decisions |
| Google Workspace | Mail, support included, calendars, documents and spreadsheets |
| App | Pairing credentials, the current view and a snapshot for Home Screen widgets |
| Relay | Notification routes, and the encrypted traffic of a phone and a Mac service installed before |

Claude Code or Codex reads GitHub and Google Workspace with the access that the company gave it.

## The server

A company lives in one `Company` Durable Object of the app's Worker (`app/connector/company.ts`). The same code runs
under Node.js alone on a computer of the company (`app/service/host.ts`, [company.md](company.md#a-company-on-your-own-computer)),
with every record in one SQLite file. The app calls `/company/<route>/v1/...` over HTTPS with the token of its device.
There is no relay and no tunnel on this path. A pairing with a Mac key of zeros marks such a company.

Claude and Codex are its agents: they connect at `/mcp` ([mcp.md](mcp.md)), or through `~/.coconuts/mcp.cjs` on a
member's computer, which pairs as its own device. The app that is open sees each change at once.

- **Tiles.** `app/connector/tiles.ts` cuts the tiles and fills the named values. `app/tests/tiles.json` holds the cases.
- **HTML.** The server takes a static page and keeps it. The app draws it in a frame with no script, no network and no
  access to the app (`app/lib/page-html.ts`, `app/lib/page.tsx`). The Home Screen shows the title and the line of such
  a widget, because a picture of HTML needs a browser on a server.
- **A refresh by AI.** The client starts itself on a schedule, or a paired computer starts it with
  `node ~/.coconuts/mcp.cjs refresh` (`app/mcp.ts`): that job asks `POST /v1/sessions/next` with `peek`, which takes
  nothing, and starts no model before a widget is due. The company itself starts nothing.
- **Spend.** `app/connector/spend.ts` groups the runs by widget, agent, model and time, with the prices of
  `app/connector/prices.json`. `app/tests/spend.json` holds the cases. The company keeps the last 20,000 runs. A run
  with no known price stays in the count.
- **Notifications.** The company seals the message that refreshes a Home Screen and sends it through the relay
  (`app/connector/phones.ts`). An alarm of the object holds the delay and the retries.

## From a request to a display

1. A member asks Claude Code or Codex for a widget. Its MCP client calls `save_widget` with the title,
   question and `working: true`. The server puts the new widget first on that member’s list.
2. The same client gathers the data and calls `save_widget` with the returned key, content and measured
   usage. It can also create a ready widget in one call or change just the fields it names.
3. The server tells the open apps and the Home Screens. The app reads the list and opens a widget with
   `GET /v1/sessions/<id>`. It accepts no words for the agent.
4. Only a scheduled refresh can become due. A client of the company claims one with `next_question` and receives the
   original request, previous display and any earlier history. `save_widget` stages the display for that claim.
   `answer` publishes it with the line and usage. A failed refresh keeps the previous display and time. A refresh
   leaves the original question intact.

For a completed run outside a widget, the client calls `record_usage` with a measured `cost_usd` or token counts, the
client, model, start and end in Unix seconds, and a unique run ID. Report widget work only with `save_widget` or
`answer`, so it counts once against the widget.

## Entry points

- [Expo app and phone routes](app.md)
- [Claude Code and Codex over MCP](mcp.md)
- [Company configuration](company.md)
- [Tests and manual checks](../CONTRIBUTING.md#tests)
