# What shipped

For a team that makes a GitHub release with each deploy. When the last one went out, how many in a day, and which.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Releases", "content": {"accent": "violet", "tiles": [{"kind": "stat", "label": "Last release", "value": "{{last}}"}, {"kind": "stat", "label": "Past 24 hours", "value": "{{day}}"}, {"kind": "list", "label": "Latest", "rows": "{{releases}}", "empty": "No releases"}]}, "data": {"last": "Mar 14, 16:20", "day": 2, "releases": [{"title": "v2.4.1", "detail": "Mar 14, 16:20"}, {"title": "v2.4.0", "detail": "Mar 14, 09:05"}]}, "data_minutes": 30}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).

```sh
export TZ=Europe/Lisbon   # the time zone of the person who looks
gh release list --repo acme/shop --exclude-drafts --limit 100 --json tagName,publishedAt \
  --jq 'def at: .publishedAt | fromdate; def when: at | strflocaltime("%b %d, %H:%M"); sort_by(-at)
    | {last: (if length > 0 then .[0] | when else "Never" end), day: (map(select(at > now - 86400)) | length),
       releases: (.[:5] | map({title: .tagName, detail: when}))}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"last": "Mar 14, 16:20", "day": 2, "releases": [{"title": "v2.4.1", "detail": "Mar 14, 16:20"}, {"title": "v2.4.0", "detail": "Mar 14, 09:05"}]}
```

## Change it

- The name in place of the tag: read `name` too.
- No releases: read the runs of the deploy workflow, `gh run list --workflow deploy.yml --status success --json displayTitle,updatedAt`.
- To update at once, send the data from a workflow that runs on `release`: see
  [From a GitHub workflow](from-a-github-workflow.md).
