---
name: coconut
description: Make and refresh business widgets from Claude Code or Codex. Read a company’s bento and spend, pair devices, and check the Mac.
version: 1.15.0
author: Coconuts
platforms: [macos]
metadata:
  tags: [coconut, widgets, bento, mcp, github, pairing, company, spend]
---

# Coconuts

Coconuts is the app to run your business on GitHub, in a natural way, with an agent built in. Next comes a GitHub alternative for businesses: code, accounting and support. It is not a consumer tool.

A member asks you for a widget in an MCP client. The app and Home Screen show the result.
The company’s Mac hosts the session. Each member can see the request, answer and display, and add the
same widget. Keep credentials and private material out of all three.

## Save a widget

Use the Coconuts MCP tools. See `docs/mcp.md` in the install for setup.

- On a member’s computer, `bento` without arguments reads their widgets. Use `member` to read another
  member’s bento. Only the paired member’s bento can change. Use `add_widget`, `remove_widget`,
  `resize_widget` and `order` with the widget IDs from `bento`.
- Call `save_widget` with `title`, the original `question` and `working: true` before gathering data.
  Finish with the returned `key`, `content` and a short `line`. The server names the member it acts for.
  On the company’s Mac supply `company` when the agent serves more than one.
- To update a widget, send its existing `key` and just the fields to change.
- Set `refresh_minutes` when a member asks for regular updates. Omit it to keep the schedule. Zero stops it.
- Read current data each time. Use `spend` for the company’s agent costs. For other sources use the
  company’s approved tools. Report a missing permission or a stale source honestly.
- For GitHub review requests and assigned issues, follow [Waiting on the agent](references/github-reviews.md).

## Refresh a scheduled widget on the company’s Mac

Only the company’s agent takes scheduled refreshes. Leave this job to the company’s Mac.

1. Call `next_question`. Stop if `question` is null. The request ID identifies this run. The key identifies
   the widget. Use the original request, recent changes and current display as context. If the request
   gives a [repository](references/repos.md), work in it.
2. Read the sources. Keep the display useful at a glance. Put the number, time period or exception first.
3. Use `save_widget` with the returned key, then `answer` with the request ID and a short line. Use the
   same connection for all three calls.
4. If you cannot finish, call `answer` with `failed` true and a reason. The last good display stays.
5. Include measured `usage` on `answer`, or on a standalone save. Report actual costs or known model and
   token counts. Leave unknowns out. Never invent a cost.

## Make the display

Use tiles or self-contained HTML. The Mac draws HTML into pictures. Avoid external assets, scripts and
interactions. Keep the most important information visible at the top in both light and dark appearances.

```json
{"tiles":[{"kind":"hero","label":"Open support issues","value":"12"},{"kind":"stat","label":"Oldest","value":"3 days"}]}
```

A list tile has `kind` set to `list`, a `label` and `rows` with `title` and optional `detail`.
Use short labels. The phone can show up to four rows per list.

When a person needs to act, use a GitHub issue assigned to them. Put the detail, choices and replies
there. Identify the issue on the widget.

## Operate the Mac

- [Command reference](references/cli.md)
- [Pair a device](references/pairing.md)
- [Troubleshooting](references/troubleshooting.md)
- [Signed updates](references/updates.md)
- [Changes to Coconuts](references/app-changes.md)
