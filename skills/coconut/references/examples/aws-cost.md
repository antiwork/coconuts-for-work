# What AWS cost yesterday

For whoever pays the bill. Yesterday as far as AWS has counted it, 30 days of bars, and the change from the same day last week.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "AWS cost", "content": {"accent": "blue", "tiles": [{"kind": "hero", "label": "{{day}}", "value": "{{cost}}", "bars": "{{days}}", "delta": "{{change}}"}]}, "data": {"day": "Mar 14", "cost": "$42", "days": [40, 40, 37, 41, 39, 40, 44, 42], "change": {"text": "5%", "up": false, "rise": true, "label": "vs last week"}}, "data_minutes": 2880}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example once a day, on any computer or [in a GitHub workflow](from-a-github-workflow.md).

```sh
aws ce get-cost-and-usage --output json --granularity DAILY --metrics UnblendedCost \
  --time-period "Start=$(jq -rn 'now - 30 * 86400 | strftime("%Y-%m-%d")'),End=$(jq -rn 'now | strftime("%Y-%m-%d")')" \
  --filter '{"Not": {"Dimensions": {"Key": "RECORD_TYPE", "Values": ["SavingsPlanUpfrontFee", "Upfront", "Fee", "Tax", "Credit", "Refund"]}}}' |
  jq '.ResultsByTime | map(.Total.UnblendedCost.Amount | tonumber) as $days
    | if ($days | length) == 30 and $days[-8] > 0 and $days[-1] > $days[-8] / 2 then . else error("yesterday is not complete yet") end
    | (($days[-1] / $days[-8] - 1) * 100 | round) as $change
    | {day: (.[-1].TimePeriod.Start | strptime("%Y-%m-%d") | strftime("%b %d")), cost: "$\($days[-1] | round)",
       days: ($days | map(round)), change: {text: "\($change | fabs)%", up: ($change <= 0), rise: ($change > 0), label: "vs last week"}}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"day": "Mar 14", "cost": "$42", "days": [40, 40, 37, 41, 39, 40, 44, 42], "change": {"text": "5%", "up": false, "rise": true, "label": "vs last week"}}
```

## Change it

- The filter leaves out upfront fees, tax, credits and refunds, so one yearly payment does not hide what a day costs.
- AWS takes some hours to count a day, at times more than 24. The script sends nothing when yesterday is less than half
  of the same day last week. A day that is more than half counted still goes out and looks too cheap, so run it late in
  the UTC day; the next run corrects the bars. Take that check out when your cost moves that much from day to day.
- Each run is one request to Cost Explorer, which AWS charges for. Once a day is enough.
- A read-only key is enough: the permission `ce:GetCostAndUsage`.
- One service only: put `{"Dimensions": {"Key": "SERVICE", "Values": ["Amazon Simple Storage Service"]}}` in the filter
  with `And`.
