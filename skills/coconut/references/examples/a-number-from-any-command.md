# A number from any command

For anything that a command or an address can answer: sales today from the database, sign-ups from an API, the balance of an account. This is the pattern behind every widget.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Sales today", "content": {"tiles": [{"kind": "hero", "label": "Sales today", "value": "{{sales}}"}, {"kind": "stat", "label": "Orders", "value": "{{orders}}"}]}, "data": {"sales": "$1,240", "orders": 31}, "data_minutes": 60}
```

## Script

Run it on a schedule, for example every 15 minutes. Set `key` to the widget key.

```sh
curl -fsS -H "Authorization: Bearer $REPORT_TOKEN" https://reports.example.com/today |
  jq '{sales: ("$" + (.total_cents / 100 | floor | tostring)), orders: .orders}' |
  coconuts widget data "$key" --json -
```

## Prints

```json
{"sales": "$1,240", "orders": 31}
```

## Change it

- Any source works: `psql -At -c "select …"`, a CSV with `awk`, another command with `--json`. The last step is always
  one JSON object with the names of the widget.
- Keep the token in the environment of the scheduler, never in the script and never in the widget.
- A failed read leaves the last good value, and a missed deadline shows Overdue.
