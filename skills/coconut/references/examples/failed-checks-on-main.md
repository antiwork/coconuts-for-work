# Failed checks on the main branch

For whoever keeps the build green. It shows how many of the last runs failed, and which.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Main branch", "content": {"tiles": [{"kind": "hero", "label": "Failed of the last 20 runs", "value": "{{failed}}"}, {"kind": "list", "label": "Failed", "rows": "{{last}}", "empty": "All green"}]}, "data": {"failed": 1, "last": [{"title": "Add tax to receipts", "detail": "Tests", "urgent": true}]}, "data_minutes": 30}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
gh run list --repo acme/shop --branch main --limit 20 --json conclusion,workflowName,displayTitle \
  --jq '{failed: (map(select(.conclusion == "failure")) | length),
         last: (map(select(.conclusion == "failure")) | map({title: .displayTitle[:60], detail: .workflowName, urgent: true}) | .[:25])}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"failed": 1, "last": [{"title": "Add tax to receipts", "detail": "Tests", "urgent": true}]}
```

## Change it

- Several repositories: run the command once for each and add the results with `jq -s`.
- One workflow only: add `--workflow tests.yml`.
- To update at once when a run ends, send the data from a workflow: see [From a GitHub workflow](from-a-github-workflow.md).
