# Make widgets with your agent

A company lives on a server: the hosted one, or one that it deploys ([company.md](company.md)). Agents reach it over
MCP: at the server's `/mcp` connector, or through `~/.coconuts/mcp.cjs` on a member's computer. Nothing is installed
on a Mac for the company. A Mac service installed before keeps running with no updates
([install-and-update.md](install-and-update.md#a-mac-service-installed-before)).

## Connect your agent

Open the app on the web, an iPhone or an Android phone and choose **Start**. Then connect your agent
to the address that the app shows:

```sh
claude mcp add --transport http coconuts https://<host>/mcp
codex mcp add coconuts --url https://<host>/mcp
```

In Claude on the web, add the same address as a custom connector. Allow the connection in the app.
The operator of the address must [turn this on](company.md#companies-on-the-server).

- Send tiles or HTML. HTML is a static page here: CSS and SVG, with no script, link, frame or `http-equiv`.
- For new numbers on a schedule, use [named values](#named-values) with a [source](#sources) that the company reads
  itself, or with a [webhook](#a-webhook-for-one-widget).
- For a widget with `refresh_minutes`, make a scheduled task in Claude or Codex that says “Refresh my Coconuts
  widgets”. It calls `next_question`, reads the sources, calls `save_widget` and then `answer`. The company starts
  no AI. A client takes the widgets that its member can edit, when they are in a list.
- Or let [your computer](#on-your-computer) start the client: `node ~/.coconuts/mcp.cjs refresh`.
- `spend` and `record_usage` count the cost, `company_settings` reads the company’s vision and
  values, and `set_company_settings` sets them. The first
  person of the company changes both.
- Each tool has a title and says if it only reads, adds, or changes what is there (`LABELS` in `scripts/mcp_spec.py`).
- `people` lists the company. `invite` and `remove_access` pair and unpair your own devices and agents, so ask your
  agent to unpair an old phone. The links that a device made end when it is removed.
  An invite is a private link that works once for 24 hours: do not put it in a widget. Your agent cannot remove your
  last device with the app, or delete your account. `people` has the link where you do that. An agent that is allowed in has these tools with no other question, so ask it to confirm a removal.
  `invite`, `remove_access`, `connect_source` and `send_widgets` do nothing while your agent answers a scheduled refresh, because another person can write the text of that widget.
  For the same reason `set_data` then changes no widget of another person.

## On your computer

With an [invite](install-and-update.md#devices-and-agents), open it in Coconuts or pair a browser.
Choose **Send to My Computer**, then paste the private sentence into Claude Code or Codex.
On a computer use **Copy Sentence** or **Copy Command** for Terminal. Choose **…** and
**Connect an Agent** for a fresh link.

Each step works once for 24 hours. The server never receives the URL fragment.
Keep links out of chat logs and shell history. Pass the original member link on standard input.

Use Node.js 22 or newer. Both member setup options verify the SHA-256 of the download against the hash
published with the web app over HTTPS before running it. This detects changed bytes.
Both files come from the same host. The computer keeps the server and pairing in
`~/.coconuts/mcp.cjs` and `~/.coconuts/pairing.json` (0600). It registers the server
with each installed client for this user. Run `node ~/.coconuts/mcp.cjs check` to
check that `bento` answers or `node ~/.coconuts/mcp.cjs install` to register a later client.

This computer can start the client when a widget with `refresh_minutes` is due:

```sh
node ~/.coconuts/mcp.cjs refresh
```

The command waits without calling a model and starts Claude Code for one refresh, or Codex when Claude Code is not
connected. `node ~/.coconuts/mcp.cjs refresh codex` chooses Codex. It runs until Ctrl-C, one at a time on a computer, and
takes the widgets of which you are the author, and those that the company gives everyone. Each refresh can cost money. Start it in the folder whose settings the client
should use. When a start leaves the widget due, the next start waits a minute, then two, up to an hour.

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

In a phone or browser that is signed in, choose **Connect Claude or ChatGPT** on an
empty list, or **…** and **Connect an Agent** at any time. Under the app heading,
choose **Copy Address**. Only use the public HTTPS address ending in `/mcp` here.
Keep the private setup sentence for your own computer.

- **Claude app**. Add a custom web connector in [Claude’s connector settings](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
  Name it Coconuts, paste the address, choose OAuth with automatic registration (DCR)
  and connect. If the mobile app has no Add action, use Claude on the web with the
  same account. An organization may need an admin to add the connector first.
- **ChatGPT on the web**. Open **Plugins → Add → Add custom MCP server**. Name it Coconuts, paste the address in
  **Server URL**, leave **Authentication** on OAuth, tick **I understand and want to continue** and choose
  **Create as a plugin**, then **Continue to Coconuts**. In a chat, type `@Coconuts` and your request.
  OpenAI names the Business, Enterprise and Edu plans for
  [custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt),
  and in Business an admin or owner adds it. The mobile app cannot add one.
- **Codex**. The same address works as a Streamable HTTP server for a client
  that uses OAuth with a local callback. Check the loopback address before approving
  a request from a local app. Use one Coconuts connection per client.

In a browser that is not signed in, choose **Continue with GitHub** or **Continue with Google**. Then check the member
and the company, and choose **Allow**. Allow only a connection that you started. A request lasts 10 minutes. After that
the page gives the command to run again: `claude mcp login coconuts` or `codex mcp login coconuts`.

A phone that is signed in can allow it too. Choose **Other Ways to Sign In** and scan the QR code. On a phone
choose **Open Coconuts** there. Check that both devices show the same code. Then go back to the
screen where you started. In the connected app ask
“Make a Coconuts widget showing the number of open issues in acme/shop”
or “Make a Coconuts widget showing how much support mail in Gmail needs a reply.”
Your client needs access to the source you ask it to read, such as GitHub or Gmail. Coconuts shows the result
in your widgets automatically.

## Member tools

- `save_widget` takes a title and `content` as tiles or self-contained HTML up to 1 MB. Make the
  [first view](#the-first-view) say the main thing. Start with
  `title`, the original `question` and `working: true` before gathering data so people can see progress.
  Finish with the returned `key`, content, a short `line` and measured `usage` when known.
  Add `color` only when the person [names one](#the-color).
  A new widget goes first on your list. When another member asked for it, name them in `for`, by `@login` of GitHub, ID or name:
  it goes first on their list, and not on yours, and the app says that they asked. You stay its author and keep it
  current: only you make its webhook and set its schedule. Any member can send its values with `set_data`. They can change its title, content, line and color with their
  own agent, which leaves out `data`: the widget keeps its values. So a tile that shows a named value keeps its fields, and
  a page stays a page. They can change its fixed words and the order, and add tiles. The time of the last update stays.
  When you update the widget, keep what they changed. To name the person on a widget of yours from before, send its key
  with `for`, once. No list changes.
  To change the title, line, display or schedule, send the key and just the fields to change.
  An empty line clears it. A layout change adds no cost.
- Use named values by default. Set `refresh_minutes` only for agreed, paid work that needs judgment every time.
  Zero stops it. Each `answer` reports the cost of that refresh. Read widget totals with `bento` or `spend`.
- `bento` reads yours or another member’s by name or ID.
  `add_widget` shares a live widget by key. Only its author and the person who asked for it can edit it. When the author deleted their account, a person who has it in their list can, and becomes its author. Anyone can send its values with `set_data`. `remove_widget` removes it from your list only.
- `resize_widget` takes a key and `size` of `small`, `medium` or `large`. It changes your copy’s size.
  `order` puts the given IDs first. The first visible widget is the Home Screen default.
  Your phone controls placement, frame size and any specific choice.

A paired server changes only its member’s list. A tool call cannot switch that identity. A scheduled refresh can
update only the widget it took.

## The first view

The app lists widgets as tiles, in the sizes of a Home Screen widget. A tile shows only the first view and never
scrolls, and a tap opens the full widget. So put the main thing first.

```json
{"title":"Sales","content":{"accent":"green","tiles":[
  {"kind":"hero","label":"Sales · 7 days","value":"{{total}}","delta":"{{change}}","bars":"{{days}}"},
  {"kind":"list","label":"Best sellers","rows":"{{best}}"}]},
 "data":{"total":"$4.2K","change":{"text":"12%","up":true},"days":[3,5,4,6,8,7,9],"best":[{"title":"Field notes","detail":"$1.1K"}]}}
```

| Size | A tile with bars | A tile with no bars |
|---|---|---|
| Small | The number, its change or its note, and the newest 14 bars | The number, its change or its note, and one more number or row |
| Medium | The number, its change or its note, up to 30 bars, and one more number when there is room | The number, and the next 3 numbers or rows. Beside rows, one more number when there is room |
| Large | The number, its change, up to 30 bars, and the next 3 numbers or rows | The number, and the next 5 rows |

A percentage from 1 to 100 with no bars has a gauge. A narrow phone fits less. What does not fit is left out, so keep a
label under 25 characters, a note under 30 and the title of a row under 22. A small tile has room for a second number
or a row only when each label is under 18 characters and the note under 22. The other charts and the notes of rows show
only in the full widget.

| Field of a tile | What it takes |
|---|---|
| `kind` | `hero` for the main number, `stat` for another number, `list` for rows |
| `label`, `value`, `unit`, `note` | Text of up to 80 characters. A shorter one stays larger in a tile |
| `delta` | How the number changed: `text`, `up` (true when it is good), and optional `rise` (true when the number rose) and `label`. Without `up` it shows as bad |
| `bars` | Up to 30 numbers, the newest last. For a period such as “7 days” with 7 bars, the last one is today, because the iPhone writes the days below them |
| `tone`, `note_tone` | `good` or `bad`. A bad number is red, so let the words say it too, such as “1 down”. Neither changes the color of the widget |
| `rows`, `empty` | The [rows](#named-values) of a list, and the text when there are none |
| `tasks` | `true` on a list of [things to do](#things-to-do) |
| `periods` | The same number over [2 or 3 times](#periods-and-squares), such as 7 and 30 days |
| `squares` | 1 to 4 [groups of things](#periods-and-squares), one square for each thing |

### The color

The color fills the whole widget. `accent`, beside `tiles`, is a suggestion for a new widget: `green`, `teal`, `blue`,
`violet`, `pink` or `orange`. Choose it by the subject: green for money, blue for product and code, teal for support,
violet for people, pink for marketing and orange for operations. When another widget of the list has that color, the
company takes the first free one of the six. With all six in use, your suggestion stays. `save_widget` answers with
the `color`, and no later save, value or refresh changes it.

When a person names a color, send it as `color`, beside `title`: `{"key":"<key>","color":"pink"}`. It always wins, also
when another widget has it. A task list takes no color: it is gray, and a task that is due soon or late has a yellow mark.

### Things to do

A list with `"tasks":true` as the first tile shows what a person must do, one task at a time. Say the act in the
`title` and the question or the context in the `detail`. Give a real date as `due`, like `2027-03-04`. The company
puts the nearest date first and the tasks with no date last, in the order that you send.

```json
{"title":"Needs me","content":{"tiles":[{"kind":"list","label":"Needs me","tasks":true,"rows":"{{todo}}","empty":"Nothing needs you"}]},
 "data":{"todo":[{"title":"Approve the spring email","detail":"Can it go out?","due":"2027-03-04","url":"https://github.com/acme/shop/issues/18"},{"title":"Pick the new logo","detail":"Which of the two?"}]}}
```

Give each task its `url`: a tap opens it. A task leaves the list when you send the list without it, so read the source at
each update, and leave out what the person has answered there. A person cannot check a task off in the widget.

### Periods and squares

`periods` has 2 or 3 objects with a `label` and a `value`, and optional `unit`, `note`, `note_tone`, `delta` and
`bars`. A person changes the period in the widget. An older app shows the first one. Leave the time out of the `label`
of the tile.

```json
{"title":"Sales","content":{"accent":"green","tiles":[{"kind":"hero","label":"Sales","periods":"{{sales}}"}]},
 "data":{"sales":[{"label":"7 days","value":"$12,480","delta":{"text":"8%","up":true},"bars":[3,5,4,6,8,7,9]},{"label":"30 days","value":"$51,200","delta":{"text":"5%","up":true}}]}}
```

`squares` has 1 to 4 objects with a `label` and a `value`, a whole number from 0 to 30. Put the group that matters
most first.

```json
{"title":"Reviews","content":{"accent":"blue","tiles":[{"kind":"hero","label":"Wait for a review","value":"{{waiting}}","squares":"{{work}}"}]},
 "data":{"waiting":7,"work":[{"label":"Review","value":7},{"label":"In work","value":5},{"label":"Shipped","value":12}]}}
```

A hero or a stat takes them. A tile with squares shows no bars, and it cannot have periods too.

### Sentences, meters and parts

A hero or a stat takes these too. [Widget types](../skills/coconut/references/widget-types.md) has an example of each.

| Field | What it takes |
|---|---|
| `text` | `true` when the `value` is a sentence of up to 80 characters. It wraps. Only `note` and `delta` go with it |
| `before` | The bars of the time before, exactly as many numbers as `bars` |
| `level` | A number from 0 to 1, drawn as a meter. With `note_tone` set to `bad` the meter is red |
| `parts` | Up to 8 objects with a `label`, and optional `value`, `level` from 0 to 1 and `state`: `good`, `bad`, `done`, `now` or `todo` |

A part with a `state` shows it as a word on the right: Up, Failed, Done, Doing or To do. Its `value` takes the place of that
word, such as `3 left` or `Refused`. With no room for it, the widget shows the word again, so keep names and values short.

`parts` and `level` go together, but neither goes with `bars`, `squares` or `periods`. A small widget shows up to 3
parts and a medium one up to 4. When not all of them fit, a bad part comes first, then `now`, `todo`, `good` and
`done`, and the widget says how many more there are. An older app shows only the value, unit, change and note, so let
these say the main thing.

### HTML

HTML is for a display that no tile can draw. The Home Screen draws no page: it shows the `first_view`, or else the
`line` in large letters and the words of the page as rows. A row of a table, an item of a list and a name with its
number each make one row, in the order of the page, up to 25. A number right below the title takes the place of the
line. HTML is drawn in the same sizes: 170 × 170 points for small, 364 × 170 for medium and 364 × 382 for large. The
full widget draws the large size. Nothing shows below its edge, so keep the page inside 382 points and put the main
thing at the top. To show tiles in the list in place of the page, send `first_view` with the page: an object with
`tiles`, as above. Its values can be named too. Send it again each time you send the page. Without it, the list shows
the page.

## Named values

Make the display once with `save_widget`. Supply the initial values in `data`.
[Examples](../skills/coconut/references/examples.md) has whole widgets to start from, each with its script.

```json
{"title":"Open issues","content":{"tiles":[{"kind":"stat","label":"Open","value":"{{open}}"}]},"data":{"open":17}}
```

- A name is 1–64 ASCII letters, digits or underscores, starting with a letter or underscore.
  Put `{{name}}` in place of the entire tile field. A name can be used more than once.
- `value`, `label`, `unit` and `note` take text or a finite number, including zero. `tone` and `note_tone` take `good`,
  `bad` or an empty text.
- `delta` takes an object like `{"text":"5%","up":true,"rise":false,"label":"since Monday"}`.
  Only `text` is required. The flags say whether the change is good and whether the number rose.
- `bars` takes an array of numbers, such as the last 30 days with today last. A longer one keeps the newest 30.
- A list’s `rows` takes an array like `[{"title":"Fix receipts","detail":"#18","urgent":true}]`.
  Only `title` is required. Use `[]` to empty it. A list counts every row and keeps the first 25.
  The first view shows the first few. The full widget shows them all.
  A row can have a `note` of up to 240 characters, such as the last comment, and an `url` that starts with
  `https://`. Both show in the full widget, and a tap on a row with an address opens it.
  The address is printable ASCII, so encode other characters with `%`. The whole data object stays under 16 KiB:
  with many rows, keep the notes short.
  A row can have a `due` date, like `2027-03-04`. A date that is not in the calendar is refused.
- `periods`, `squares`, `before` and `parts` take a whole list. An empty `parts` or `squares` draws none. Do not name
  a value inside one. `level` takes a number.
- HTML accepts up to 128 placeholders in text, as in `<strong>{{open}}</strong> open`.
  Values are escaped. Keep names outside tags, attributes, scripts and styles.

Read the current values in `bento`. Replace the entire object, up to 16 KiB of UTF-8 JSON,
matching exactly the names and types in the display. Errors leave the previous values and time
intact. Each successful update stamps the time, wakes the same devices as a save, costs zero
and leaves the widget’s recorded spending alone. No model runs.

A widget that nothing keeps current has `still` in `bento`, and `save_widget` then answers with a `next` step. It goes
away with sources, a webhook, `data_minutes` or `refresh_minutes`, or when the display changes later than ten minutes after the
first complete save. The app tells the person.

`bento` reports `refresh` as `data`, `ai` or `manual`, with `due_at` and `overdue`. For a feed on a timer, set
`data_minutes` to the longest acceptable gap between updates, after the first delivery from the place where the job
runs. It only marks late data. Zero clears the deadline. An event-driven feed needs no deadline. The first switch to
named values stops an old AI schedule unless you explicitly keep it with `refresh_minutes`. Use one interval at a
time. Data updates never start a paid refresh.

Anyone in the company can call `set_data`, with any agent: `{"key":"<key>","data":{"open":12}}`.

## Sources

The company reads a value itself, every 5 minutes, or each minute while somebody has the app open, with no agent, no AI and no job. It leaves a source alone for some time when that source says to wait or does not answer. A source is an MCP server:
GitHub, Linear, Notion, or any other service that has one. Gmail and Google Sheets need [one more step on the server](#emails-and-spreadsheets). Each value is one field in the answer of one of its tools. Any member can
connect one:

1. The agent calls `connect_source` with `{"name":"github","url":"https://api.githubcopilot.com/mcp/"}`.
2. The answer has a link that works once, for one hour, for a person who is signed in to the company.
   For GitHub, the person taps **Continue to GitHub** and chooses the repositories there. When an owner of the organization
   must allow it first, the link works for 7 more days. For another service, the person taps **Continue to Linear**, signs
   in there and allows it. A service that does not take Coconuts takes a token in place of this. The page then shows the
   address and who asked. The person puts a read-only token there, so the token never goes through an agent or a chat.
   On a server with no [GitHub App](company.md#the-github-app-for-widgets), GitHub takes a token too: a
   [fine-grained token](https://github.com/settings/personal-access-tokens/new) that only reads the issues and pull
   requests of the chosen repositories. The page has a link that fills in this form.
3. The agent saves the widget with `sources` in place of `data`:

```json
{"title":"Issues","content":{"tiles":[{"label":"Open","value":"{{open}}"},{"kind":"list","label":"Newest","rows":"{{newest}}"}]},
 "sources":{
  "open":{"from":"github","tool":"list_issues","arguments":{"owner":"acme","repo":"shop","state":"OPEN","perPage":1},"value":"totalCount"},
  "newest":{"from":"github","tool":"search_issues","arguments":{"query":"repo:acme/shop is:issue is:open"},"value":"items",
   "row":{"title":"title","detail":"number","url":"html_url"},"limit":5}}}
```

`value` is a path, like `items.0.title`. `row` makes a list and gives the path of each field: `title`, and `detail`,
`note`, `url` or `due`. `detail` can join up to three paths, and a time shows as its day. In a list, a step `key=value` picks the
first entry with that field, like `labels.name=Support.threadsUnread`, and `length` counts the list. No name in a path has a dot.
With `due`, the nearest date comes first. Two values with the same tool and arguments are one call. A company makes 20 different calls at most, and only for widgets that somebody has in their list.
The company keeps the first 241 letters of a text, or fewer when the values of a widget are too large together, and a value has three levels at most.

- **Everyone in the company can use a source**, and see what it reads. Connect only what they may all see.
- GitHub knows the company and no person there, so a query names a login, like `assignee:hal`, and not `@me`.
- Choose the tool of GitHub by what the widget shows, because GitHub answers `search_issues` only about 10 times a minute:
  - `list_issues` counts the issues of one repository (`totalCount`). Its rows have no link.
  - `search_pull_requests` counts and lists pull requests.
  - `search_issues` is for a list of issues with links, or for issues in more than one repository.
- The company calls only a tool that its server marks as read-only (`readOnlyHint`). This is the word of that server. The real
  limit is the access: Coconuts asks for access that only reads where the service has one, and a token must only read.
- The sign-in must be on the host of the source, or on the same domain when that host starts with `mcp.`, like `auth.example.com`
  for `mcp.example.com`. For any other one, the page asks for
  a token and shows the address that gets it.
- Coconuts renews the access by itself. When the service or the person ends it, the widget says so, and any member can connect it again.
- `set_data`, a webhook, `data_minutes` and `refresh_minutes` do not go with sources. New content ends them too, so its author sends `sources` again with it.
- When the server refuses, the widget keeps its last values and says why. It also says so after 60 minutes with no answer.
  When a server answers only some calls, each read starts at another widget, so each one gets its turn.
- `connect_source` with nothing lists the sources and never a token. The same name and address again replace the token, and
  `"off":true` removes it. A name keeps its address until then, and a widget reads only from the address that it was saved with.
- A token is of the person who gave it. It goes with their account or their last device, and when they leave the organization.
  GitHub too. It gives the repositories that the GitHub App has and that this person can open. To add one later, choose it
  on GitHub and connect GitHub again.
- An agent that answers a scheduled refresh cannot connect a source or save `sources`, because another person can write the text of that widget.
- The address is public, with `https`, no port and no query.

### Emails and spreadsheets

The server needs a [client at Google](company.md#a-client-for-other-services) for each address. Without one, the tools do not
name the service and `connect_source` gives no link for it, because Google gives no token that lasts. Your agent then offers
[a script in Google Apps Script](../skills/coconut/references/examples/unread-support-mail.md#script) that sends the values
to [the webhook of the widget](#a-webhook-for-one-widget), or a scheduled refresh.

With a client, connect the account of the support inbox and not your own: any member can make a widget from
any email of the connected account. In [a company for one person](company.md#a-personal-google-account), your own account is fine.

| Source | `url` |
|---|---|
| Gmail | `https://gmailmcp.googleapis.com/mcp/v1` |
| Google Sheets | `https://sheetsmcp.googleapis.com/mcp/v1` |
| Google Calendar | `https://calendarmcp.googleapis.com/mcp/v1` |

The emails that wait, and how many. This is one call:

```json
{"title":"Support","content":{"tiles":[{"label":"Emails that wait","value":"{{waiting}}"},{"kind":"list","label":"Emails","rows":"{{mail}}","empty":"No emails wait"}]},
 "sources":{
  "waiting":{"from":"gmail","tool":"search_threads","arguments":{"query":"label:support is:unread","view":"THREAD_VIEW_SUMMARY","pageSize":50},"value":"threads.length"},
  "mail":{"from":"gmail","tool":"search_threads","arguments":{"query":"label:support is:unread","view":"THREAD_VIEW_SUMMARY","pageSize":50},"value":"threads",
   "row":{"title":"messages.0.subject","detail":["messages.0.sender","messages.0.date"],"url":"viewUrl"},"limit":5}}}
```

Then call `resize_widget` with `large`, so that the list and the Home Screen show the emails and not only the count.

The emails come in the order of Gmail's server, which is not always the newest first. For a thread, it gives only the newest
message, which can be the answer of the company. A reply counts only when it has the label itself, so the Gmail filter must
label replies too. Gmail gives 50 at most, so 50 means 50 or more. For a full count, use `list_labels` with the value
`labels.name=Support.threadsUnread`. For one cell of a spreadsheet, use `get_values` with `{"spreadsheetId":"<id>","range":"Sales!B2"}`
and the value `values.0.0`. It is the text of the cell, and an empty cell gives nothing: the widget then keeps its last value.

## Pictures in a chat

`send_widgets` sends pictures of the widgets in your list to one Telegram chat, every day at the times that you choose.
No AI runs for it.

1. Your agent calls `send_widgets` with your times, up to 24 a day, and your time zone:

   ```json
   {"times":["09:00","17:30"],"time_zone":"America/New_York"}
   ```

2. Open `link` from the answer for a chat with the bot, or `group_link` for a group, and press **Start**. You can use one
   of the two, once, within an hour. The chat of whoever opens it gets the pictures.
3. The first pictures come at once, and the next ones at your times.

The pictures show your list as the screens of a phone, in the order and the sizes of the app. A widget with nothing to
show yet is left out. When the values of a widget are over a day old, its name says how old. After a refresh that failed
or did not come, it says so when they are over an hour old.

- **Everybody in the chat sees every widget of your list**, also the ones that you add later. Telegram keeps the pictures.
  The server hides mail addresses and long account numbers where it finds them. It cannot read images.
- Each person has one chat. New `times` keep it. A new link moves the pictures to the chat where you open it.
- `send_widgets` with nothing says what is on, the `next` time and, in `problem`, why the last pictures did not go out.
- `{"times":[]}` turns it off. So does blocking the bot, or taking it out of the group. It ends too when you leave the
  company or remove your last device.
- When the pictures do not go out, the company tries twice more, five minutes apart, and then waits for the next time.
  It never sends the same ones twice. When Telegram does not say whether it took them, it waits for the next time too.
- The bot only sends. It reads nothing in the chat but the link that starts it.
- A server lists `send_widgets` only when it has [a bot](company.md#a-bot-for-pictures-in-a-chat).

## A webhook for one widget

After the person agrees, call `webhook` with `{"key":"<key>"}` as the author. Then the source sends:

```sh
curl --fail-with-body --json '{"open":12}' "$url"
```

The address stays the same until you replace it. Anyone with it can replace that one
widget’s named values. It grants no read, display, pairing or scheduling access.
Keep it in the source’s secret settings. Keep URLs and bodies out of logs and git. An agent with a shell saves the
address as a secret and never repeats it. An agent with no shell, such as ChatGPT, gives it to the person who pastes it
or asks for it, for example for the script properties of Google Apps Script. No screen of the app shows it.
Send a POST with `Content-Type: application/json` and just the values, up to 16 KiB.
The company checks the secret and display together. A 200 receipt includes `shown_at` and zero cost.

To replace a leaked address, add `"rotate":true` to the tool call. To disable it, add `"off":true`. The old URL stops working immediately. Saving a static display disables it too.

The `Company` object of the [server](company.md#companies-on-the-server) keeps the secret and the latest values,
encrypted. The Worker limits requests by IP and address. On 429 wait a minute. There is no queue: retry the latest
values. A lost reply can mean the write already succeeded.

## Usage for a report

`spend` gives an agent the usage of the company, to build into a report of its own with what
other sources charge. Give it `range` (`day`, `week` or `month`) and `tz`, the minutes east of UTC where a day starts.
The answer has `total` (dollars, tokens, runs, runs with no price), `buckets` by hour or day, and the same sums by
`sessions`, `models`, `kinds` of token and `agents`. `turns` lists the costliest runs with their model, seconds and
token counts. A run with no price stays in the counts and is never given a price.

## What the hosted connector can see

The optional connector runs at `/mcp` on the company’s app updates Worker.
It uses [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
with JSON responses and [OAuth](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
It speaks the 2026-07-28 protocol and accepts the earlier 2025 handshakes.
The computer’s stdio server and the hosted server use the same member tools.

A local server talks to the company over HTTPS as its own paired device.
The connector is itself a paired device. It sees the client registration and callback,
the OAuth request and tokens, the one-use pairing link on approval, the device keys,
and each tool name, argument and reply in the clear. That can include people’s names,
questions, displays, company spending and anything a client puts in a widget. The client
also receives tool replies. Sharing a connector never grants another person your approval.

The Worker does not log or store tool inputs or results. Its Durable Object keeps only
the state of sign-in and then the device pairing, client, callback, token generation and
expiry. It encrypts each record with ChaCha20-Poly1305 under a key derived from the
Worker secret `MCP_KEY`, bound to this deployment and the individual record. Anyone
with that secret and access to the store could act as a connected member. Keep Worker
logs, traces and request capture off. The same Worker also keeps the company's names, widgets and values, encrypted
under the same secret.

Sign-in expires in ten minutes. A code lasts one minute and requires the registering
client and S256 PKCE. The authorization server advertises `offline_access` for clients
that request it. The tools require only `widgets`. Access lasts one hour.
A refresh rotates both tokens and renews the 30-day lifetime.
Reusing a spent refresh token invalidates the grant. The Worker
checks the device on each call. `people` and `remove_access` find and remove the device of a connector. The next call fails. The Worker deletes the grant on that refusal or at expiry.
