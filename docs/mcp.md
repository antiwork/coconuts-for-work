# Save a widget from Claude Code or Codex

A session is the widget you keep. An MCP client can put one on a member’s bento without opening the app. Everyone in the company can see it and add the same widget. The company’s Mac serves it.

## Connect on the company’s Mac

Run `coconuts setup` to find the install and the agent’s home. Set these two paths for your company. Use the same account that runs the service.

```sh
source_dir="${COCONUT_INSTALL_DIR:-$HOME/Coconut}"
agent="$HOME/coconuts/acme"
cd "$agent" || exit
export PYTHONPATH="$source_dir/backend"
python3.14 -m coconut.mcp --data-dir "$source_dir/.runtime/host" --home "$agent"
```

The last line is the stdio server. Configure that command, its arguments and `PYTHONPATH` in the MCP client. The server reads the address and token of the local service from the data folder. Keep that folder private. Each tool is scoped to the company of this agent. If the agent serves several companies, give the name or ID in `company`.

## Make one

Call `save_widget` with a member name or ID, a title and a display.

```json
{"member":"Ann","title":"Open issues","question":"Watch the issues waiting on us","content":{"tiles":[{"kind":"hero","label":"Open issues","value":"12"}]},"line":"Two fewer than yesterday."}
```

Keep the returned `key`. To refresh, call `save_widget` with that key and new `content`. The title stays unless you supply a new one. Use tiles (`hero`, `stat` or `list`) or a self-contained HTML string up to 1 MB. The Mac draws the top of the HTML in light and dark. Fit the key number in 170 × 170 points. Medium and large pictures show 364 × 170 and 364 × 382 points. Use a media query to fit the width.

Set `refresh_minutes` on either save when the member asks for a schedule. Omit it to keep the schedule. Zero stops it. Refreshes can spend money. Only widgets still on a bento refresh. A connected client picks up due work when it asks for the next question. Missed intervals make one refresh.

## Answer the company

1. Call `next_question` with `wait` from 0 to 25 seconds. Stop if `question` is null. A request has a unique `id`, the widget’s `key`, who asked, the original request, recent changes and the current display. A scheduled request has `refresh` set to true.
2. When `repository` names a GitHub repository such as `acme/shop`, work in that repository for the initial request, changes and refreshes. Use the client’s approved GitHub tools or manage a checkout in the client if you need local files. The service supplies the name only. When `repository` is null, take the request as written.
3. Read the company’s sources again. Call `save_widget` with the key and content in the same MCP client.
4. Call `answer` with the request ID and a short `text`. This publishes the display and the line together. On failure, send `failed` as true and explain why in `text`. The last good display stays. A claimed request fails after 30 minutes or a service restart. A waiting request survives a restart.

Pass measured `usage` to `answer`, or to `save_widget` for a standalone save. For example, `{"model":"example","input_tokens":500,"output_tokens":80,"cost_usd":0.01}`. When only tokens and a known model are available, the price file supplies an estimate. Unpriced work is counted separately. Never invent a price. Read a member’s widgets with `bento` and the company’s totals with `spend` for `day`, `week` or `month`.

## Run Claude Code while work is waiting

With the paths above and Claude Code configured for noninteractive use, run this in the agent’s folder. The local wait makes no model calls and takes no request. The loop starts one client per request. Stop it with Control-C.

```sh
config=$(python3.14 - "$source_dir" "$agent" <<'PY'
import json, sys
root, home = sys.argv[1:]
print(json.dumps({"mcpServers": {"coconuts": {
    "command": sys.executable, "env": {"PYTHONPATH": root + "/backend"},
    "args": ["-m", "coconut.mcp", "--data-dir", root + "/.runtime/host", "--home", home]
}}}))
PY
)
while python3.14 -m coconut.mcp --data-dir "$source_dir/.runtime/host" --home "$agent" --wait
do
  ENABLE_TOOL_SEARCH=false claude --bare --strict-mcp-config --mcp-config "$config" \
    --permission-mode dontAsk --tools '' \
    --allowedTools 'mcp__coconuts__next_question,mcp__coconuts__save_widget,mcp__coconuts__answer,mcp__coconuts__spend,mcp__coconuts__bento' \
    -p 'Take one next_question with wait 0. If empty, stop. Update its widget from current data. Follow its rules. Report missing access as a failed answer. Never guess data or cost.' || break
done
```

This example grants the five Coconuts tools. It can watch agent spend. For other sources, give the client the company’s approved read tools and credentials for those sources. Keep secrets out of displays and answers. Each member can read them. `--bare` uses explicit authentication such as an API key in the environment.

## Usage for a report

The app shows no cost. `spend` gives an agent the usage of the company, to build into a report of its own with what
other sources charge. Give it `range` (`day`, `week` or `month`) and `tz`, the minutes east of UTC where a day starts.
The answer has `total` (dollars, tokens, runs, runs with no price), `buckets` by hour or day, and the same sums by
`sessions`, `models`, `kinds` of token and `agents`. `turns` lists the costliest runs with their model, seconds and
token counts. A run with no price stays in the counts and is never given a price.
