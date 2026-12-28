# Everything in your GitHub organization that waits for you

For a member with work in many repositories. Issues, reviews and your own pull requests in one place, the oldest first.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Waiting on me", "content": {"tiles": [{"kind": "stat", "label": "Assigned issues", "value": "{{issues}}"}, {"kind": "stat", "label": "Reviews requested", "value": "{{reviews}}"}, {"kind": "stat", "label": "My open PRs", "value": "{{prs}}"}, {"kind": "stat", "label": "Oldest", "value": "{{oldest}}"}, {"kind": "list", "label": "Oldest first", "rows": "{{items}}", "empty": "Nothing waits"}]}, "data": {"issues": 1, "reviews": 1, "prs": 0, "oldest": "3d", "items": [{"title": "Fix receipts", "detail": "Issue · shop #18", "url": "https://github.com/acme/shop/issues/18"}, {"title": "New pricing page", "detail": "Review · site #7", "url": "https://github.com/acme/site/pull/7"}]}, "data_minutes": 45}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).

```sh
set -e
FIELDS=number,title,url,repository,createdAt
ISSUES=$(gh search issues --owner acme --assignee @me --state open --sort created --order asc --limit 100 --json $FIELDS)
REVIEWS=$(gh search prs --owner acme --review-requested @me --state open --sort created --order asc --limit 100 --json $FIELDS)
PRS=$(gh search prs --owner acme --author @me --state open --sort created --order asc --limit 100 --json $FIELDS)
jq -n --argjson issues "$ISSUES" --argjson reviews "$REVIEWS" --argjson prs "$PRS" '
  def of($kind): map(. + {kind: $kind});
  (($issues | of("Issue")) + ($reviews | of("Review")) + ($prs | of("PR")) | sort_by(.createdAt)) as $all
  | {issues: ($issues | length), reviews: ($reviews | length), prs: ($prs | length),
     oldest: (if $all == [] then "–" else "\((now - ($all[0].createdAt | fromdate)) / 86400 | floor)d" end),
     items: ($all[:25] | map({title: .title[:80], detail: "\(.kind) · \(.repository.name) #\(.number)", url}))}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"issues": 1, "reviews": 1, "prs": 0, "oldest": "3d", "items": [{"title": "Fix receipts", "detail": "Issue · shop #18", "url": "https://github.com/acme/shop/issues/18"}, {"title": "New pricing page", "detail": "Review · site #7", "url": "https://github.com/acme/site/pull/7"}]}
```

## Change it

- Another person: put their login in place of `@me`. A token of a workflow has no `@me`.
- Only some repositories: `--repo acme/shop --repo acme/site` in place of `--owner acme`.
- Each count stops at 100.
- `set -e` stops the script when one search fails, so a failed search never shows as zero.
