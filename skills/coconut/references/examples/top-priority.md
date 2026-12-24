# Top priority

For a company that marks the work that comes first with a label. The label and the repositories are in the script, so ask the person for both. Coconuts knows neither.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Top priority", "content": {"tiles": [{"kind": "list", "label": "Marked", "rows": "{{issues}}", "empty": "Nothing is marked"}]}, "data": {"issues": [{"title": "Checkout fails for some cards", "detail": "shop #390"}]}, "data_minutes": 30}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
set -eu
issues=$(gh api -X GET search/issues -f q='org:acme is:issue is:open label:"top priority"' -f sort=updated -f per_page=25 \
  --jq '{issues: [.items[] | {title: .title[:80], detail: "\(.repository_url | split("/") | last) #\(.number)"}]}')
printf %s "$issues" | curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"issues": [{"title": "Refunds wait for a day", "detail": "shop #402"}, {"title": "Checkout fails for some cards", "detail": "shop #390"}]}
```

## Change it

- The label and the scope: `label:"urgent"`, or `repo:acme/shop` in place of `org:acme`. For several repositories, write `repo:` more than once.
- Pull requests too: leave out `is:issue`.
- The login that runs the script decides which issues it can read.
- When GitHub does not answer, the script stops and the widget keeps its last list.
