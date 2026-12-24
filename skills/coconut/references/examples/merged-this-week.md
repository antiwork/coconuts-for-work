# Pull requests merged in the last seven days

For a team that wants to see what it shipped. One number for the organization.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Shipped", "content": {"tiles": [{"kind": "hero", "label": "Merged in 7 days", "value": "{{merged}}"}]}, "data": {"merged": 42}, "data_minutes": 120}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
since=$(date -u -v-7d +%F 2>/dev/null || date -u -d '7 days ago' +%F)
gh api -X GET search/issues -f q="org:acme is:pr is:merged merged:>=$since" --jq '{merged: .total_count}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"merged": 42}
```

## Change it

- With last week beside it: read a second count for the seven days before, and save the display with a `delta`
  such as `{"text":"+5","up":true,"rise":true,"label":"vs last week"}` as a named value.
- By one author: add `author:<login>` to the query.
- The `date` line works on a Mac and on Linux.
