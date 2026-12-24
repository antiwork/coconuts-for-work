# Architecture

A session is the thing a member asks the agent to watch. Its widget shows the answer.
The app, the Home Screen, the command and the MCP client all read the same display.

## Ownership

| Part | What it keeps |
| --- | --- |
| Company’s Mac, or its [`Company` object](#a-company-with-no-mac) | Company, members, paired devices, agent folder, sessions, bento order, usage and relay keys |
| Claude Code or Codex | The model, its context, credentials and the tools of a run |
| GitHub | Code, issues, comments and decisions |
| Google Workspace | Mail, support included, calendars, documents and spreadsheets |
| App | Pairing credentials, the current view and a snapshot for Home Screen widgets |
| Relay | Encrypted traffic, pairing and notification routes and the sealed [company log](team-log.md) |

Claude Code or Codex reads GitHub and Google Workspace with the access that the company gave it.

The service runs on loopback. A paired device reaches it through the [tunnel](relay-transport.md).
On a company’s Mac, the command and [MCP server](mcp.md) use the local address and bearer token in
`<data>/gateway/bridge.json`. The file is private to the Mac account. The service looks up the
agent by its real home folder and requires one matching company. Keep the data folder private.

The member’s MCP server pairs as its own device and uses the phone routes. For a direct save,
`POST /v1/sessions/display` takes the member from the pairing. A member can refresh only their own
widgets, even after adding someone else’s widget.

## From a request to a display

1. A member asks Claude Code or Codex for a widget. Its MCP client calls `save_widget` with the title,
   question and `working: true`. The service puts the new session first on that member’s bento.
2. The same client gathers the data and calls `save_widget` with the returned key, content and measured
   usage. It can also create a ready widget in one call or change just the fields it names.
3. The service wakes the paired devices. The app reads the bento and opens a session with
   `GET /v1/sessions/<id>`. It accepts no words for the agent.
4. Only a scheduled refresh can become due. The company’s MCP client claims one with
   `next_question` and receives the original request, previous display and any earlier history.
   `save_widget` stages the display for that claim. `answer` publishes it with the line and usage.
   A failed refresh keeps the previous display and time. A refresh leaves the original question intact.

A pending display expires after 30 minutes or on a service restart. An interrupted run fails visibly.
A signed update stops new claims and waits for current work to finish before stopping the service.

## A company with no Mac

A company that starts in the app lives in one `Company` Durable Object of the updates Worker
(`app/connector/company.ts`). It answers the `/v1/` routes that the app and the MCP tools already
call on the Mac service, so both use one app and one set of tools. The app calls
`/company/<route>/v1/...` over HTTPS with the token of its device. There is no relay and no tunnel.
A pairing with a Mac key of zeros marks such a company.

Claude and Codex are its agents: they connect at `/mcp`. `app/connector/tiles.ts` cuts the tiles as
`widgets.py` and `widget_data.py` do, and `app/tests/tiles.json` holds both to one answer.
The app that is open sees each change at once.

- **HTML.** The server takes a static page and keeps it. The app draws it in a frame with no script, no network and no
  access to the app (`app/lib/page-html.ts`, `app/lib/page.tsx`). The Home Screen shows the title and the line of such
  a widget, because a picture of HTML needs a browser on a server.
- **A refresh by AI.** `next_question`, `save_widget` and `answer` work as on the Mac. The client starts itself on a
  schedule. A refresh that is due starts nothing.
- **Spend.** `app/connector/spend.ts` groups the runs as `spend.py` does, with the same `prices.json`, and
  `app/tests/spend.json` holds both to one answer. The company keeps the last 20,000 runs.
- **Notifications.** The company seals the message that refreshes a Home Screen and sends it through the relay
  (`app/connector/phones.ts`), as the Mac does. An alarm of the object holds the delay and the retries.

The widget Top priority and the repository of a session need a Mac: the Mac reads GitHub for them with the login of a member. With no
Mac, ask your agent for a widget about the issue.

## Data on the Mac

`sessions.py` keeps `sessions`, `questions`, `bentos` and `bento_sizes` in the service’s SQLite database. A member’s
bento is an ordered list of IDs with personal size choices. `bento.py` keeps the company’s sessions in the list and lets the member move them.
Adding another member’s widget adds a reference. Removing it from a bento leaves the session intact.
Earlier tables stay on disk. The service ignores separate records from previous versions.

The display is tiles or self-contained HTML. The Mac draws HTML with the signed `coconuts widget draw`
helper and caches PNGs by content, version, size, scale and appearance. The helper waits for the fonts
and screen update. The service draws up to two frames at a time and shares the same frame across
devices. A save wakes the company’s long polls on `/v1/updates`. Each phone reads the bento again
and updates the open session. Text can reach the Home Screen while the Mac is drawing.
Active sessions, top priority and AI spend get their values from the service when the bento loads.

`usage.py` records each run once in `turn_usage`. The existing `chat_id` column carries the session
reference. `spend.py` groups the rows by session, agent, model and time. A client may supply a measured
cost, or token counts and a model that the Mac can price. Unpriced runs stay in the count.
The optional `<data>/prices.json` overrides matching entries in the bundled price file.

For a completed run outside a widget, the company’s client calls `record_usage` or the operator uses
`coconuts usage record`. Both accept a measured `cost_usd` (`--cost-usd`) or token counts. Give the client, model, start
and end in Unix seconds, and a run ID unique on this Mac. Reuse the ID and the same details to retry.
New reports keep the company in the work reference. Earlier records stay in place.
Report widget work only with `save_widget` or `answer`, so it counts once against the session.

## Entry points

- [Expo app and phone routes](app.md)
- [Claude Code and Codex over MCP](mcp.md)
- [Command and signed updates](../mac/README.md)
- [Company configuration](company.md)
- [Tests and manual checks](../CONTRIBUTING.md#tests)
