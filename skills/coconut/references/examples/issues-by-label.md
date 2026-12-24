# Open issues by label

For a company that sorts its work with labels, such as finance, support and product. One count for each.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Open work", "content": {"tiles": [{"kind": "stat", "label": "Finance", "value": "{{finance}}"}, {"kind": "stat", "label": "Support", "value": "{{support}}"}, {"kind": "stat", "label": "Product", "value": "{{product}}"}]}, "data": {"finance": 3, "support": 11, "product": 24}, "data_minutes": 60}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 15 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).
On a company’s Mac, `coconuts widget data <key> --json -` as the last step does the same with no address.

```sh
count() { gh api -X GET search/issues -f q="org:acme is:issue is:open label:$1" --jq .total_count; }
jq -n --argjson finance "$(count finance)" --argjson support "$(count support)" --argjson product "$(count product)" \
  '{finance: $finance, support: $support, product: $product}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"finance": 3, "support": 11, "product": 24}
```

## Change it

- One repository: `repo:acme/shop` in place of `org:acme`. Several: write `repo:` more than once.
- The labels are the company's own. Change the three names in the widget and in the script together.
- The count is exact for any size: it reads `total_count` and lists nothing.
