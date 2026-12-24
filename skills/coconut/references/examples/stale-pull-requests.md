# Pull requests that nobody touched for a week

For an owner who wants nothing to rot. It lists the oldest first.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Stale", "content": {"tiles": [{"kind": "hero", "label": "Open and quiet for 7 days", "value": "{{stale}}"}, {"kind": "list", "label": "Oldest first", "rows": "{{oldest}}", "empty": "Nothing is stale"}]}, "data": {"stale": 2, "oldest": [{"title": "Move the mail to a queue", "detail": "shop #4"}, {"title": "Dark mode", "detail": "site #2"}]}, "data_minutes": 720}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
before=$(date -u -v-7d +%F 2>/dev/null || date -u -d '7 days ago' +%F)
gh search prs --owner acme --state open --updated "<$before" --sort updated --order asc --limit 100 --json repository,number,title,updatedAt \
  --jq '{stale: length, oldest: (sort_by(.updatedAt) | map({title: .title[:60], detail: (.repository.name + " #" + (.number|tostring))}) | .[:25])}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"stale": 2, "oldest": [{"title": "Move the mail to a queue", "detail": "shop #4"}, {"title": "Dark mode", "detail": "site #2"}]}
```

## Change it

- Leave drafts out: add `--draft=false`.
- Issues with no answer: `gh search issues --owner acme --state open --comments 0`.
- Once or twice a day is enough for this one.
- It reads the 100 oldest. Above that the number stays 100.
