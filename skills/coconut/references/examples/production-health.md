# Is production healthy?

For whoever is on call. The four numbers to check first, from Amazon CloudWatch: errors, speed, database and traffic.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Production", "content": {"tiles": [{"kind": "hero", "label": "Error rate · 5xx", "value": "{{errors}}"}, {"kind": "stat", "label": "p95 response", "value": "{{p95}}"}, {"kind": "stat", "label": "Database CPU", "value": "{{cpu}}"}, {"kind": "stat", "label": "Requests/min", "value": "{{rpm}}"}, {"kind": "stat", "label": "5 minutes to · UTC", "value": "{{measured}}"}]}, "data": {"errors": "0.012%", "p95": "0.34 s", "cpu": "33%", "rpm": 1240, "measured": "14:35"}}
```

## Script

When the person agrees, run this every 5 minutes on a server of the company, with the address of `webhook` as
`WEBHOOK`. [A GitHub workflow](from-a-github-workflow.md) works too, but in a private repository each run can cost.

```sh
BALANCER=app/shop/0123456789abcdef   # the end of the ARN of the load balancer, after "loadbalancer/"
DATABASE=shop-primary                # the name of the database in Amazon RDS
END=$(jq -n '(now - 120) / 300 | floor * 300')   # the newest full 5 minutes
aws cloudwatch get-metric-data --output json \
  --start-time "$(jq -rn "$END - 300 | todate")" --end-time "$(jq -rn "$END | todate")" \
  --metric-data-queries "$(jq -n --arg balancer "$BALANCER" --arg database "$DATABASE" '
    def ask($id; $space; $metric; $name; $value; $stat): {Id: $id, MetricStat: {Period: 300, Stat: $stat,
      Metric: {Namespace: $space, MetricName: $metric, Dimensions: [{Name: $name, Value: $value}]}}};
    def web($id; $metric; $stat): ask($id; "AWS/ApplicationELB"; $metric; "LoadBalancer"; $balancer; $stat);
    [web("requests"; "RequestCount"; "Sum"), web("app"; "HTTPCode_Target_5XX_Count"; "Sum"),
     web("balancer"; "HTTPCode_ELB_5XX_Count"; "Sum"), web("p95"; "TargetResponseTime"; "p95"),
     ask("cpu"; "AWS/RDS"; "CPUUtilization"; "DBInstanceIdentifier"; $database; "Average")]')" |
  jq --argjson to "$END" '(.MetricDataResults | map({(.Id): .Values[0]}) | add) as $now
    | (($now.app // 0) + ($now.balancer // 0)) as $bad
    | if $now.cpu and (($now.requests and $now.p95) or $bad > 0) then . else error("CloudWatch has no numbers yet") end
    | {errors: "\($bad / ([$now.requests // 0, $bad] | max) * 100000 | round / 1000)%",
       p95: (if $now.p95 then "\($now.p95 * 100 | round / 100) s" else "–" end),
       cpu: "\($now.cpu | round)%", rpm: (($now.requests // 0) / 5 | round),
       measured: ($to | strftime("%H:%M"))}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"errors": "0.012%", "p95": "0.34 s", "cpu": "33%", "rpm": 1240, "measured": "14:35"}
```

## Change it

- CloudWatch sends no number for an error count of zero, so the script reads a missing one as 0. With no CPU, or with no
  traffic and no errors, it sends nothing, and with `data_minutes` the widget shows Overdue.
- When the load balancer finds no server, the widget shows the errors, and – for the speed.
- A read-only key is enough: the permission `cloudwatch:GetMetricData`.
- A medium widget shows the first four numbers. Put what you check first at the top.
- Several load balancers: ask for each one, add the requests and the errors, and keep the slowest p95.
- Another source, such as Datadog or Grafana: keep the display and print the same five names.
