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

Claude Code or Codex reads GitHub and Google Workspace with the access that the company gave it. The server reads only
the [sources](mcp.md#sources) that a member connected, and keeps only the values that a widget shows.

## The server

A company lives in one `Company` Durable Object of the app's Worker (`app/connector/company.ts`). The same code runs
under Node.js alone on a computer of the company (`app/service/host.ts`, [company.md](company.md#a-company-on-your-own-computer)),
with every record in one SQLite file. The app calls `/company/<route>/v1/...` over HTTPS with the token of its device.
There is no relay and no tunnel on this path. A pairing with a Mac key of zeros marks such a company.

Claude and Codex are its agents: they connect at `/mcp` ([mcp.md](mcp.md)), or through `~/.coconuts/mcp.cjs` on a
member's computer, which pairs as its own device. The app that is open sees each change at once.

- **Tiles.** `app/connector/tiles.ts` cuts the tiles and fills the named values. `app/tests/tiles.json` holds the cases.
  A new save with a wrong field is refused. New values for a display from before leave such a field out.
- **Colors.** A widget gets its color with its first content, from the list where it is, and keeps it (`pick` in
  `company.ts`). The record of the widget holds the color. A widget from before has the one of its display.
- **A widget that nothing updates.** `still` says that a widget has no source, AI schedule, webhook or `data_minutes`,
  and that its display did not change later than ten minutes after its first complete save. An agent corrects the look
  in those minutes. The app then says how to keep it current. The record of the widget holds the time of that save
  (`once`). One call that made and filled a widget from before gives it two equal times, until its first change.
- **Sources.** `app/connector/sources.ts` is a small MCP client. Every 5 minutes, or each minute while somebody has the app open, the alarm of the company makes each
  different call once and fills the widgets. A token is in the encrypted record of the company, and goes only to the
  address that the person saw: a redirect is an error. A person of the company gives it in the app (`app/lib/source.tsx`). For GitHub the record has the installation of the GitHub App and the numbers of the repositories
  (`app/connector/github.ts`), and each read makes a key for only those. For any other service that a person allowed on a page, it has
  what renews its token (`app/connector/oauth.ts`). The host name must be public. The server does not check to what IP
  address it resolves, which matters only for a company on your own computer.
- **HTML.** The server takes a static page and keeps it. The app draws it in a frame with no script, no network and no
  access to the app (`app/lib/page-html.ts`, `app/lib/page.tsx`). Nothing draws a picture of it for the Home
  Screen, which shows the words of the page as rows (`app/connector/words.ts`).
- **Pictures in a chat.** The record of the company has one Telegram chat for each person who wants it, with the times
  and the time zone, and the alarm of the company sends the pictures (`app/connector/chats.ts`).
  `app/connector/pictures.tsx` draws the list of that person with the tiles of the app (`Face` in `app/lib/tiles.tsx`), as
  pages with no script and no network. The binding `BROWSER` of the Worker makes a picture of each page. A link that
  chooses the chat has the route of the company and 16 random bytes, and the company keeps only its hash. Telegram gives
  what people write to the bot to `/webhook/telegram/<secret>`, where the Worker reads only such a link.
- **A refresh by AI.** The client starts itself on a schedule, or a paired computer starts it with
  `node ~/.coconuts/mcp.cjs refresh` (`app/mcp.ts`): that job asks `POST /v1/sessions/next` with `peek`, which takes
  nothing, and starts no model before a widget is due. The company itself starts nothing.
- **Spend.** `app/connector/spend.ts` groups the runs by widget, agent, model and time, with the prices of
  `app/connector/prices.json`. `app/tests/spend.json` holds the cases. The company keeps the last 20,000 runs. A run
  with no known price stays in the count.
- **Keys.** The server keeps only the hash of each key of a device. The app keeps the key of its pairing, which opens
  every route, and never gives it to a widget. With that key a phone asks `POST /v1/device/widget-key` for a second
  key for its Home Screen: one for each phone, so a new one ends the old one. An agent gets none. The widget key opens
  only `GET /v1/home-screen` with `Authorization: Widget <key>`: the member's own list with the title, line, size,
  state, time, color and tiles of each widget, with the links of its rows. It gives
  no question, note of a row, named values, cost or person. `If-None-Match` with the last `ETag` gives a 304 while the
  list is the same. A read holds no notification back. Like each request, it marks a refresh with no answer for 30
  minutes as failed. The widget key ends with its device: when the phone unpairs or is removed, and when its person
  leaves the organization, which a read checks as any other request does.
- **Notifications.** The company seals the message that refreshes a Home Screen and sends it through the relay
  (`app/connector/phones.ts`). An alarm of the object holds the delay and the retries.

## From a request to a display

1. A member asks Claude Code or Codex for a widget. Its MCP client calls `save_widget` with the title,
   question and `working: true`. The server puts the new widget first on that member’s list, or
   on the list of the member that `for` names. The widget then keeps two people: the one who asked (`asker`), whom the
   app names, and its author (`member`), who keeps it current. Both can change it. Any member can send its
   values (`set_data`). Only the author makes its webhook and sets its schedule.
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
