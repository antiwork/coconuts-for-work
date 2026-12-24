# What the agents cost this week

For the owner. The numbers come from Coconuts itself.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "AI spend", "content": {"tiles": [{"kind": "hero", "label": "Last 7 days", "value": "{{week}}"}, {"kind": "stat", "label": "Runs with no price", "value": "{{unpriced}}"}]}, "data": {"week": "$18.4", "unpriced": 0}, "data_minutes": 1440}
```

## Script

Run it on a schedule, for example every 15 minutes. Set `key` to the widget key.

```sh
coconuts spend --range week --json |
  jq '{week: ("$" + (.total.cost_usd * 100 | round / 100 | tostring)), unpriced: .total.no_price_turns}' |
  coconuts widget data "$key" --json -
```

## Prints

```json
{"week": "$18.4", "unpriced": 0}
```

## Change it

- A run with no known price adds nothing to the sum. The second tile keeps that visible: never invent a price.
- By widget: `coconuts spend --by session --range week --json`.
- The company already has one AI spend widget. Make this one only for a different period or split.
