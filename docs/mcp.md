# Make widgets with your agent

## With no Mac

Open the app on the web, an iPhone or an Android phone and choose **Start**. Then connect your agent
to the address that the app shows:

```sh
claude mcp add --transport http coconuts https://<host>/mcp
codex mcp add coconuts --url https://<host>/mcp
```

In Claude on the web, add the same address as a custom connector. Allow the connection in the app.
The operator of the address must [turn this on](company.md#companies-with-no-mac).

- Send tiles or HTML. HTML is a static page here: CSS and SVG, with no script, link, frame or `http-equiv`.
- For new numbers on a schedule, use [named values](#named-values) with a [webhook](#a-webhook-for-one-widget).
- For a widget with `refresh_minutes`, make a scheduled task in Claude or Codex that says “Refresh my Coconuts
  widgets”. It calls `next_question`, reads the sources, calls `save_widget` and then `answer`. The company starts
  no AI. A client takes the widgets that its member can edit, when they are in a list.
- Or let [your computer](#on-your-computer) start the client: `node ~/.coconuts/mcp.cjs refresh`.
- `spend` and `record_usage` count the cost, and `company_settings` holds the company’s vision and values. The first
  person of the company changes those two.
- `people`, `invite` and `remove_access` manage people and devices, so ask your agent to invite Ben or to unpair an old
  phone. Everyone can pair and remove their own devices. The links that a device made end when it is removed. Only the first person of the company, or their agent, invites and removes people.
  An invite is a private link that works once for 24 hours: do not put it in a widget. Your agent cannot remove your
  last device with the app. An agent that is allowed in has these tools with no other question, so ask it to confirm a removal.
  `invite` and `remove_access` do nothing while your agent answers a scheduled refresh, because another person can write the text of that widget.

## On the company’s Mac

On your phone choose **Send to my computer** or **Copy**. Paste the message into Rex, Claude Code,
Codex or another agent with a shell. For Terminal, open the link and choose **Copy command**.

`Set up Coconuts for me: https://<host>/setup#pair/<code>`

Setup checks SHA-256 and [installs](install-and-update.md) `coconuts` if needed. Then `coconuts member pair <code>`
pairs the first member from `coconuts setup company --you`. For several companies, add `--company <company>`.
A new Mac uses your full name and asks for a company. Without a terminal, pass `--you <name> --company <company>`.

Never print or keep the code. It works once for 24 hours, or ten minutes on older relays. Reopen Coconuts
to pair even after the command exits. If the code expired, send the current message from the phone.
Check `coconuts member`, `coconuts status` and that `bento` answers over `coconuts mcp`. Restart your agent.

Pairing registers Claude Code and Codex where installed. Reconnect or disconnect with `coconuts mcp install` or `coconuts mcp remove`.

If a widget needs an AI schedule, its save reply and `coconuts status` tell you when the job is off.
Run `coconuts agent on`, or run setup again to be asked. Each AI refresh can cost money.
The job waits locally without calling a model. It starts a client only for a scheduled
refresh. It uses Claude Code by default if connected, or Codex otherwise. To choose Codex explicitly,
run `coconuts agent on codex`.
Use `coconuts status` to check and `coconuts agent off` to stop. Give the client only the read access
it needs. Only the company’s agent can take a scheduled refresh with `next_question`. It stages
the display with `save_widget`, then finishes with `answer` and measured usage. Neither the app nor a
direct save queues a question for this job. Making a widget in your client works with the job off.

## On your computer

With a link from `coconuts member invite <name>`, scan the QR code, open it in Coconuts or pair a browser.
Choose **Send to my computer**, then paste the private sentence into Claude Code or Codex.
On a computer use **Copy sentence** or **Copy command** for Terminal. Hold the empty space
below your widgets for a fresh link.

Each step works once for 24 hours. The server never receives the URL fragment.
Keep links out of chat logs and shell history. Pass the original member link on standard input.

Use Node.js 22 or newer. Both member setup options verify the SHA-256 of the download against the hash
published with the web app over HTTPS before running it. This detects changed bytes.
Both files come from the same host. The computer keeps the server and pairing in
`~/.coconuts/mcp.cjs` and `~/.coconuts/pairing.json` (0600). It registers the server
with each installed client for this user. Run `node ~/.coconuts/mcp.cjs check` to
check that `bento` answers or `node ~/.coconuts/mcp.cjs install` to register a later client.

For a company with no Mac, this computer can start the client when a widget with `refresh_minutes` is due:

```sh
node ~/.coconuts/mcp.cjs refresh
```

The command waits without calling a model and starts Claude Code for one refresh, or Codex when Claude Code is not
connected. `node ~/.coconuts/mcp.cjs refresh codex` chooses Codex. It runs until Ctrl-C, one at a time on a computer, and
takes the widgets that you can edit. Each refresh can cost money. Start it in the folder whose settings the client
should use. When a start leaves the widget due, the next start waits a minute, then two, up to an hour. A company on a
Mac uses `coconuts agent on` on that Mac.

To have it start each time you sign in to the computer, run this in that folder:

```sh
node ~/.coconuts/mcp.cjs refresh on
```

`refresh on codex` chooses Codex, and `refresh off` stops it. It works on a Mac and on Linux with systemd. On a Mac its
log is `~/.coconuts/refresh.log`; on Linux read `journalctl --user -u coconuts-refresh`. It uses the `PATH` of the
terminal that turned it on, so run `refresh on` again after you move Node.js or the client.

Restart Claude Code or Codex and ask “Make a Coconuts widget showing the open issues in this repository”
or “Make a Coconuts widget showing the support mail in Gmail that needs a reply.”
Your client reads GitHub and Google Workspace with its own access, so give it read access to each one first. You sign
in to neither in the Coconuts app. For a scheduled refresh by AI, connect the same sources to the client
that runs it. In Claude Code, also allow their read tools in its settings, because the job cannot ask.
Everyone in the company can see it. Use the app to arrange your widgets. Ask your agent to add someone else’s widget.

## In Claude or ChatGPT

Start with a paired phone or browser. Choose **Connect Claude Code or Codex** on an
empty list, or hold the empty space below your widgets. Under the app heading,
choose **Copy address**. Only use the public HTTPS address ending in `/mcp` here.
Keep the private setup sentence for your own computer.

- **Claude app**. Add a custom web connector in [Claude’s connector settings](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
  Name it Coconuts, paste the address, choose OAuth with automatic registration (DCR)
  and connect. If the mobile app has no Add action, use Claude on the web with the
  same account. An organization may need an admin to add the connector first.
- **ChatGPT on the web**. Use **Apps → Create** where your workspace allows
  [custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
  Use the same address, OAuth and dynamic registration. Mobile setup is unavailable.
- **Codex**. The same address works as a Streamable HTTP server for a client
  that uses OAuth with a local callback. Check the loopback address before approving
  a request from a local app. Use one Coconuts connection per client.

Check the member and company in Coconuts. On a phone choose **Open in Coconuts**.
On another computer scan the QR code with the paired phone. Check the code on both
screens and approve only a sign-in you started. A paired browser can approve directly.
Go back to the original sign-in screen to finish. In the connected app ask
“Make a Coconuts widget showing the number of open issues in acme/shop”
or “Make a Coconuts widget showing how much support mail in Gmail needs a reply.”
Your client needs access to the source you ask it to read, such as GitHub or Gmail. Coconuts shows the result
in your widgets automatically.

## Member tools

- `save_widget` takes a title and `content` as tiles or self-contained HTML up to 1 MB. Fit the main
  number in 170 × 170 points. Medium is 364 × 170 and large is 364 × 382. Start with
  `title`, the original `question` and `working: true` before gathering data so people can see progress.
  Finish with the returned `key`, content, a short `line` and measured `usage` when known.
  To change the title, line, display or schedule, send the key and just the fields to change.
  An empty line clears it. A layout change adds no cost.
- Use named values by default. Set `refresh_minutes` only for agreed, paid work that needs judgment every time.
  Zero stops it. Each `answer` reports the cost of that refresh. Read widget totals with `bento` or `spend`.
- `bento` reads yours or another member’s by name or ID. `add_widget` shares a live widget
  by key. Only its author can edit it. `remove_widget` removes it from your list only.
- `resize_widget` takes a key and `size` of `small`, `medium` or `large`. It changes your copy’s size.
  `order` puts the given IDs first. The first visible widget is the Home Screen default.
  Your phone controls placement, frame size and any specific choice.

A paired server changes only its member’s list. On the company’s Mac, the server uses
the member with the name from `setup company --you`. Pair that member before making widgets.
An operator can start `coconuts mcp --member <ID>` for a specific member. A tool call cannot
switch that identity. A scheduled refresh can update only the widget it took.

The operator can also use `coconuts member widgets`. For example, to put Finance
first and change its size for Ann, run

```sh
coconuts member widgets order Ann finance
coconuts member widgets resize Ann finance --size large
coconuts member widgets Ann
```

## Named values

Make the display once with `save_widget`. Supply the initial values in `data`.
[Examples](../skills/coconut/references/examples.md) has whole widgets to start from, each with its script.

```json
{"title":"Open issues","content":{"tiles":[{"kind":"stat","label":"Open","value":"{{open}}"}]},"data":{"open":17}}
```

- A name is 1–64 ASCII letters, digits or underscores, starting with a letter or underscore.
  Put `{{name}}` in place of the entire tile field. A name can be used more than once.
- `value` and `label` take text or a finite number, including zero.
- `delta` takes an object like `{"text":"5%","up":true,"rise":false,"label":"since Monday"}`.
  Only `text` is required. The flags say whether the change is good and whether the number rose.
- A list’s `rows` takes an array like `[{"title":"Fix receipts","detail":"#18","urgent":true}]`.
  Only `title` is required. Use `[]` to empty it. A list counts every row and keeps the first 25.
  The list and the Home Screen show the first few. The expanded widget shows them all.
  A row can have a `note` of up to 240 characters, such as the last comment, and an `url` that starts with
  `https://`. Both show in the expanded widget, and a tap on a row with an address opens it.
  The address is printable ASCII, so encode other characters with `%`. The whole data object stays under 16 KiB:
  with many rows, keep the notes short.
- HTML accepts up to 128 placeholders in text, as in `<strong>{{open}}</strong> open`.
  Values are escaped. Keep names outside tags, attributes, scripts and styles.

Read the current values in `bento`. Replace the entire object, up to 16 KiB of UTF-8 JSON,
matching exactly the names and types in the display. Errors leave the previous values and time
intact. Each successful update stamps the time, wakes the same devices as a save, costs zero
and leaves the widget’s recorded spending alone. No model runs.

`bento` reports `refresh` as `data`, `ai` or `manual`, with `due_at` and `overdue`.
For a feed on a timer, set `data_minutes` to the longest acceptable gap between updates.
It only marks late data. Zero clears the deadline. An event-driven feed needs no deadline.
The first switch to named values stops an old AI schedule unless you explicitly keep it with
`refresh_minutes`. Use one interval at a time. Data updates never start a paid refresh.

Call `set_data` as the author with `{"key":"<key>","data":{"open":12}}`. The operator can also
update a widget on the company’s Mac with the key returned by `save_widget`.

```sh
printf '%s\n' '{"open":12}' | coconuts widget data "$key" --json -
coconuts widget data "$key" --json values.json
```

## A webhook for one widget

Only when asked, call `webhook` with `{"key":"<key>"}` as the author, or on the company’s Mac run

```sh
url=$(coconuts widget webhook "$key")
curl --fail-with-body --json '{"open":12}' "$url"
```

The address stays the same until you replace it. Anyone with it can replace that one
widget’s named values. It grants no read, display, pairing or scheduling access.
Keep it in the source’s secret settings. Keep URLs and bodies out of logs and chats.
Send a POST with `Content-Type: application/json` and just the values, up to 16 KiB.
The company checks the secret and display together. A 200 receipt includes `shown_at` and zero cost.

To replace a leaked address, use `coconuts widget webhook "$key" --rotate` or add
`"rotate":true` to the tool call. To disable it, use `coconuts widget webhook "$key" --off`
or `"off":true`. The old URL stops working immediately. Saving a static display disables it too.

The hosted connector Worker sees the secret URL and this widget’s data in passing.
It stores and logs neither. It encrypts the request to the Mac through the relay.
Only the Mac, or the `Company` object of a [company with no Mac](company.md#companies-with-no-mac), keeps the secret and the latest values. The Worker limits requests by
IP and address, and the relay limits connections to the Mac. On 429 wait a minute.
If the Mac is disconnected, the POST gets 503. There is no queue. Retry the latest
values after reconnecting. A lost reply can mean the write already succeeded.

## Usage for a report

`spend` gives an agent the usage of the company, to build into a report of its own with what
other sources charge. Give it `range` (`day`, `week` or `month`) and `tz`, the minutes east of UTC where a day starts.
The answer has `total` (dollars, tokens, runs, runs with no price), `buckets` by hour or day, and the same sums by
`sessions`, `models`, `kinds` of token and `agents`. `turns` lists the costliest runs with their model, seconds and
token counts. A run with no price stays in the counts and is never given a price.

`coconuts member widgets save Ann` reads the same JSON fields as `save_widget` from standard input.

## What the hosted connector can see

The optional connector runs at `/mcp` on the company’s app updates Worker.
It uses [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
with JSON responses and [OAuth](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
It speaks the 2026-07-28 protocol and accepts the earlier 2025 handshakes.
The computer’s stdio server and the hosted server use the same member tools.

A local server opens its own encrypted tunnel. The relay sees routing, timing and sizes.
The hosted Worker is itself a paired device. It sees the client registration and callback,
the OAuth request and tokens, the one-use pairing link on approval, the device keys,
and each tool name, argument and reply in the clear. That can include people’s names,
questions, displays, company spending and anything a client puts in a widget. The client
also receives tool replies. Sharing a connector never grants another person your approval.

The Worker does not log or store tool inputs or results. Its Durable Object keeps only
the state of sign-in and then the device pairing, client, callback, token generation and
expiry. It encrypts each record with ChaCha20-Poly1305 under a key derived from the
Worker secret `MCP_KEY`, bound to this deployment and the individual record. Anyone
with that secret and access to the store could act as a connected member. Keep Worker
logs, traces and request capture off. The Mac keeps its usual records. For a company with no Mac
the same Worker also keeps the names, widgets and values, encrypted under the same secret.

Sign-in expires in ten minutes. A code lasts one minute and requires the registering
client and S256 PKCE. The authorization server advertises `offline_access` for clients
that request it. The tools require only `widgets`. Access lasts one hour.
A refresh rotates both tokens and renews the 30-day lifetime.
Reusing a spent refresh token invalidates the grant. The Worker
checks the device with the Mac on each call, including on an open tunnel. Run
`coconuts member` to find the connector device and `coconuts member remove <device-ID>`
to revoke it. In a company with no Mac, `people` and `remove_access` find and remove the device of a connector, and the first person removes a person with all their devices in **People**. The next call fails. The Worker deletes the grant on that refusal or at expiry.
