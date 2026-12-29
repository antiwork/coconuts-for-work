# Reviews that wait for you, in the repositories you choose

For a reviewer. It shows what to open first, oldest first.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "To review", "content": {"tiles": [{"kind": "hero", "label": "Waiting for my review", "value": "{{waiting}}"}, {"kind": "list", "label": "Oldest first", "rows": "{{reviews}}", "empty": "All reviewed"}]}, "data": {"waiting": 2, "reviews": [{"title": "Fix receipts", "detail": "shop #18"}, {"title": "New pricing page", "detail": "site #7"}]}}
```

## Script

When the person agrees, run this each hour [in a GitHub workflow](from-a-github-workflow.md), with the address of
`webhook` as `WEBHOOK`. `--review-requested ann` is the login of the person. `@me` finds nothing in a workflow,
because its token has no person behind it.

```sh
gh search prs --repo acme/shop --repo acme/site --review-requested ann --state open \
  --sort created --order asc --limit 100 --json repository,number,title \
  --jq '{waiting: length, reviews: (map({title: .title[:60], detail: (.repository.name + " #" + (.number|tostring))}) | .[:25])}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"waiting": 2, "reviews": [{"title": "Fix receipts", "detail": "shop #18"}, {"title": "New pricing page", "detail": "site #7"}]}
```

## Change it

- A whole organization: `--owner acme` in place of the `--repo` flags.
- Mark what is late: add `urgent: true` to a row, for example for a pull request older than three days.
- For the reviews and issues that wait on the company's agent, see [Waiting on the agent](../github-reviews.md).
