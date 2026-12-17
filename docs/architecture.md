# Architecture

A session is the thing a member asks the agent to watch. Its widget shows the answer.
The app, the Home Screen, the command and the MCP client all read the same display.

## Ownership

| Part | What it keeps |
| --- | --- |
| Company’s Mac | Company, members, paired devices, agent folder, sessions, bento order, usage and relay keys |
| Claude Code or Codex | The model, its context, credentials and the tools of a run |
| GitHub | Code, issues, comments and decisions |
| App | Pairing credentials, the current view and a snapshot for Home Screen widgets |
| Relay | Encrypted traffic, pairing and notification routes and the sealed [company log](team-log.md) |

The service runs on loopback. A paired device reaches it through the [tunnel](relay-transport.md).
The command and [MCP server](mcp.md) use the local address and bearer token in
`<data>/gateway/bridge.json`. The file is private to the Mac account. The service looks up the
agent by its real home folder and requires one matching company. Keep the data folder private.

## From a request to a display

1. `POST /v1/bento` with `{"text":"Watch open issues"}` creates a session and its first question
   together. Its ID goes first on the member’s bento. It is working while it has an unanswered question.
2. The MCP client claims one question with `next_question`. It gets the original request, recent changes
   and the previous display. Only one question can be open per session.
3. `save_widget` stages the display for that request. `answer` publishes it with a short line, records
   usage and wakes paired devices. A failure leaves the previous display and its time intact.
4. A change on `POST /v1/sessions/<id>` queues work for the same ID. The member who asked can change it.
   Each member can see it. The last five completed requests and answers stay with the session.
5. Without an app request, `save_widget` with a member and title creates a ready session directly.
   With a key it refreshes the display in place. A refresh interval makes the session eligible for
   `next_question` when due. Background refreshes leave the member’s request history alone.

A waiting request survives a restart. A claim expires after 30 minutes or on a service restart.
A signed update stops new claims and waits for claimed work to finish before stopping the service.
An interrupted request fails visibly. A client can make a new request without replaying the old one.

## Data on the Mac

`sessions.py` keeps `sessions`, `questions` and `bentos` in the service’s SQLite database. A member’s
bento is a list of IDs. `bento.py` keeps the company’s sessions in the list and lets the member move them.
Adding another member’s widget adds a reference. Removing it from a bento leaves the session intact.
Earlier tables stay on disk. The service ignores separate records from previous versions.

The display is tiles or self-contained HTML. The Mac draws HTML with the signed `coconuts widget draw`
helper and caches PNGs by content, size, scale and appearance. The app opens a session at full size.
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
