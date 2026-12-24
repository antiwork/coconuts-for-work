# Pull requests assigned to you, across an organization

For a member who works in many repositories. One number, and where the work is.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Assigned to me", "content": {"tiles": [{"kind": "hero", "label": "Open pull requests", "value": "{{open}}"}, {"kind": "list", "label": "By repository", "rows": "{{repos}}", "empty": "Nothing assigned"}]}, "data": {"open": 6, "repos": [{"title": "shop", "detail": "4"}, {"title": "site", "detail": "2"}]}, "data_minutes": 30}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
gh search prs --owner acme --assignee @me --state open --limit 200 --json repository \
  --jq '{open: length, repos: (group_by(.repository.name) | map({title: .[0].repository.name, detail: (length|tostring)})
         | sort_by(-(.detail|tonumber)) | .[:4])}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"open": 6, "repos": [{"title": "shop", "detail": "4"}, {"title": "site", "detail": "2"}]}
```

## Change it

- Several organizations: repeat `--owner`, as in `--owner acme --owner juno`.
- Only some repositories: use `--repo acme/shop --repo acme/site` in place of `--owner`.
- Another person: `--assignee <login>`. Issues too: `gh search issues` with the same flags.
- A list counts every row and shows the first four. Raise `--limit` for an organization with more than 200.
