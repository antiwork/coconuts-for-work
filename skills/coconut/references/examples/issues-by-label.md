# Open issues by label

For a company that sorts its work with labels, such as finance, support and product. One count for each.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Open work", "content": {"tiles": [{"kind": "stat", "label": "Finance", "value": "{{finance}}"}, {"kind": "stat", "label": "Support", "value": "{{support}}"}, {"kind": "stat", "label": "Product", "value": "{{product}}"}]}, "data": {"finance": 3, "support": 11, "product": 24}, "data_minutes": 60}
```

## Script

Run it on a schedule, for example every 15 minutes. Set `key` to the widget key.

```sh
count() { gh api -X GET search/issues -f q="org:acme is:issue is:open label:$1" --jq .total_count; }
jq -n --argjson finance "$(count finance)" --argjson support "$(count support)" --argjson product "$(count product)" \
  '{finance: $finance, support: $support, product: $product}' |
  coconuts widget data "$key" --json -
```

## Prints

```json
{"finance": 3, "support": 11, "product": 24}
```

## Change it

- One repository: `repo:acme/shop` in place of `org:acme`. Several: write `repo:` more than once.
- The labels are the company's own. Change the three names in the widget and in the script together.
- The count is exact for any size: it reads `total_count` and lists nothing.
