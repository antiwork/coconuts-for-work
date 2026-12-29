# What the agents cost this week

For the owner. The numbers come from Coconuts itself.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "AI spend", "content": {"tiles": [{"kind": "hero", "label": "Last 7 days", "value": "{{week}}"}, {"kind": "stat", "label": "Runs with no price", "value": "{{unpriced}}"}]}, "data": {"week": "$18.4", "unpriced": 0}}
```

## Script

No script reaches the numbers: only the agent reads them, with the tool `spend`. Schedule a task in the client (Claude
Code or Codex) once a day that does this, with the widget key. After its first run, set `data_minutes` to 2880:

```text
Call spend with range "week". Round total.cost_usd to cents and write it with a dollar sign as week, and take
total.no_price_turns as unpriced. Call set_data with the widget key and {"week": ..., "unpriced": ...}.
```

## Prints

```json
{"week": "$18.4", "unpriced": 0}
```

## Change it

- A run with no known price adds nothing to the sum. The second tile keeps that visible: never invent a price.
- By widget: `spend` also splits the week by widget. Name the widget in the task.
