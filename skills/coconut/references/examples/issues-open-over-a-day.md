# Issues open for more than a day, with the last comment

For an owner who wants nothing to wait. One number, then every issue with its last comment. A tap on a row
opens the issue on GitHub.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Open over a day", "content": {"tiles": [{"kind": "hero", "label": "Open over 24 hours", "value": "{{open}}"}, {"kind": "list", "label": "Oldest first", "rows": "{{issues}}", "empty": "Nothing waits"}]}, "data": {"open": 2, "issues": [{"title": "Checkout fails for some cards", "detail": "shop #18 · 3d", "note": "ann: I can reproduce it with a test card.", "url": "https://github.com/acme/shop/issues/18", "urgent": false}, {"title": "Receipts show no tax", "detail": "site #21 · 9d", "note": "No comment yet", "url": "https://github.com/acme/site/issues/21", "urgent": true}]}, "data_minutes": 60}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 30 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
since=$(date -u -v-24H +%FT%TZ 2>/dev/null || date -u -d '24 hours ago' +%FT%TZ)
gh api graphql -f q="repo:acme/shop repo:acme/site is:issue is:open created:<$since sort:created-asc" -f query='
  query($q: String!) { search(query: $q, type: ISSUE, first: 25) { issueCount nodes { ... on Issue {
    title number url createdAt repository { name }
    comments(last: 1) { nodes { author { login } bodyText } } } } } }' \
  --jq '.data.search | {open: .issueCount, issues: [.nodes[] | (((now - (.createdAt | fromdateiso8601)) / 86400) | floor) as $days | {
      title: (.title | gsub("[[:cntrl:][:space:]]+"; " ") | .[:70]), detail: "\(.repository.name) #\(.number) · \($days)d", url: .url, urgent: ($days >= 7),
      note: ((.comments.nodes[0] // null) | if . then "\(.author.login // "someone"): \(.bodyText | gsub("[[:cntrl:][:space:]]+"; " ") | .[:160])" else "No comment yet" end)}]}
    | if (tojson | utf8bytelength) > 15000 then .issues |= map(del(.note)) else . end' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"open": 2, "issues": [{"title": "Checkout fails for some cards", "detail": "shop #18 · 3d", "note": "ann: I can reproduce it with a test card.", "url": "https://github.com/acme/shop/issues/18", "urgent": false}, {"title": "Receipts show no tax", "detail": "site #21 · 9d", "note": "No comment yet", "url": "https://github.com/acme/site/issues/21", "urgent": true}]}
```

## Change it

- Name the repositories that matter in the query, each as `repo:owner/name`. For all of an organization, write `org:acme`.
- Another age: change `24 hours` in both `date` forms. Another kind of work: add `label:support`.
- The number counts every issue. The list holds the 25 oldest: the list of widgets shows the first few, and the
  expanded widget shows them all with the note. A row is red after seven days.
- The data of a widget stays under 16 KiB. When the notes would pass that, the script sends the rows without them.
- The last comment of a private repository is shown to everyone in the company. Leave `note` out where that is wrong.
