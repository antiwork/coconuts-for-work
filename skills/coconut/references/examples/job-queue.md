# Are background jobs keeping up?

For an app that runs its jobs with Sidekiq. The longest wait says more than the number of jobs.

## Widget

Finish `save_widget` with this, and the first real result as `data`.

```json
{"title": "Job queue", "content": {"tiles": [{"kind": "stat", "label": "Longest wait", "value": "{{wait}}"}, {"kind": "stat", "label": "Jobs waiting", "value": "{{waiting}}"}, {"kind": "list", "label": "Queues by wait", "rows": "{{queues}}", "empty": "All queues are empty"}]}, "data": {"wait": "12 s", "waiting": 48, "queues": [{"title": "low", "detail": "12 s · 40 jobs"}, {"title": "default", "detail": "1 s · 8 jobs"}]}, "data_minutes": 15}
```

## Script

Only if the person asks, call `webhook` with the widget key, and keep its URL in `WEBHOOK`. Run the script on a
schedule, for example every 5 minutes, on any computer or [in a GitHub workflow](from-a-github-workflow.md).

```sh
set -eo pipefail
redis() { redis-cli -e -u "$REDIS_URL" --raw "$@"; }   # the Redis of Sidekiq; the script only reads
NAMES=$(redis SMEMBERS queues)
ROWS=
for NAME in $NAMES; do
  SIZE=$(redis LLEN "queue:$NAME")
  ROWS="$ROWS$(redis LINDEX "queue:$NAME" -1 |   # the job that waits the longest
    jq -c --arg name "$NAME" --argjson size "$SIZE" '{$name, $size, since: .enqueued_at}')"
done
DATA=$(printf '%s' "$ROWS" |
  jq -s 'map(select(.size > 0 and .since)
      | .since |= (if . > 100000000000 then . / 1000 else . end)   # milliseconds since Sidekiq 8, seconds before
      | .wait = ([now - .since, 0] | max | round)) | sort_by(-.wait)
    | {wait: "\(.[0].wait // 0) s", waiting: (map(.size) | add // 0),
       queues: (.[:25] | map({title: .name, detail: "\(.wait) s · \(.size) jobs"}))}')
printf '%s' "$DATA" |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Prints

```json
{"wait": "12 s", "waiting": 48, "queues": [{"title": "low", "detail": "12 s · 40 jobs"}, {"title": "default", "detail": "1 s · 8 jobs"}]}
```

## Change it

- Use a Redis user that can only read, and run the script where it can reach Redis.
- Run it with `bash`, and `redis-cli` 7 or newer. It reads every queue before it sends, so when Redis fails it sends
  nothing.
- Another queue, such as Resque, BullMQ or Amazon SQS: keep the display and print the same three names.
