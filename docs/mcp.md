# Create widgets in Claude Code or Codex

## On the company’s Mac

After [installation](install-and-update.md), use your own names.

```sh
coconuts setup company --you Ann --company Acme --agent Juno
coconuts setup
coconuts member invite Ben
```

Setup registers `coconuts mcp` with each installed client for this user. It offers to enable pairing
and automatic answers. To reconnect or disconnect, run `coconuts mcp install` or `coconuts mcp remove`.

`coconuts agent on` waits locally without calling a model. It starts Claude Code, or Codex if that’s
the only connected client, when a request or refresh is due. Choose with `coconuts agent on codex`.
Use `coconuts status` to check and `coconuts agent off` to stop. Give the client only the read access
it needs. Only the company’s agent can take a request with `next_question` and finish it with `answer`.

## On your computer

Open your private invite. Pair the app, then run the command under **Connect Claude Code or Codex**
in Terminal with Node.js 22 or newer. Already have the app? Hold the empty space below your widgets
and choose the same option. The command works once and expires after ten minutes. Your pairing stays
in `~/.coconuts/pairing.json` with mode `0600`. To register a client you install later, run
`node ~/.coconuts/mcp.cjs install`.

Start a new chat and ask “Make a Coconuts widget showing the open issues in this repository.”
Everyone in the company can see it. Use the app to arrange your bento or add someone else’s widget.

- `save_widget` takes a title and `content` as tiles or self-contained HTML up to 1 MB. Fit the main
  number in 170 × 170 points. Medium is 364 × 170 and large is 364 × 382. Refresh with the returned
  `key` and new content. Include a short `line` and measured `usage` when known.
- Set `refresh_minutes` only on request. The company’s Mac handles scheduled refreshes. Zero stops them.
  Each run can cost money. The widget and `spend` show recorded costs.
- `bento` reads yours or another member’s by name or ID. `add_widget`, `remove_widget` and `order` change yours.
