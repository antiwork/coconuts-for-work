# Widget types

Nine shapes of information, each as one tile. Pick the one that fits the question, copy its example, change the words
and send real data. The app, the Home Screen of an iPhone and the widget of an Android phone all draw these tiles.

| Type | Use it for |
|---|---|
| [Number](#number) | One figure that someone watches: sales, error rate, open tickets, cash |
| [Headline](#headline) | One sentence that matters today: the top priority, the next release, the decision of the week |
| [Breakdown](#breakdown) | A total that splits into parts: hours by person, tickets by queue, revenue by plan |
| [Queue](#queue) | Things that wait for a person: decisions, pull requests to merge, replies, approvals |
| [Status](#status) | A system with parts that are up or down: production, a pipeline, integrations |
| [Progress](#progress) | Work with a fixed list of steps: a launch, a migration, a month-end close |
| [Feed](#feed) | What happened last, newest first: deploys, payments, sign-ups, alerts |
| [Gauge](#gauge) | How full something is: a job queue, a budget, a quota, disk space |
| [Comparison](#comparison) | Two figures: this period and the last, plan and actual, one option and another |

## Use one

1. Send the example as the content of `save_widget`, with a `title` and the first real values as `data`. Each value that
   changes has a name, so `set_data` or a webhook updates it with no AI. Send all names each time.
2. Keep it current as in [Keep a widget current](../SKILL.md#keep-a-widget-current).
3. Look at its tile in the list, and choose the smallest size that says enough with `resize_widget`.

- Send numbers formatted, as `"$48,210"`. Only `bars`, `before`, `level` and the `value` of a square are plain numbers.
- A `level` above 1 is refused. Send 1 and say the real figure in the `value`.
- A part has a `label` and optional `value`, `level` and `state`. There are at most 8. When not all fit, a `bad` part
  comes first, then `now`, `todo`, `good` and `done`, and the widget says how many more there are.
- A `state` shows as a word on the right: Up, Failed, Done, Doing or To do. A `value` takes the place of that word, so send
  one only when it says more, such as `3 left`, and keep it short.
- Red is for a problem only: `tone` or `note_tone` with `bad`, a part with `state` set to `bad`, or an `urgent` row.
- [The color](../../../docs/mcp.md#the-color) of the whole widget is `accent`, by the subject.

## The types

### Number

`bars` are the periods, the newest last. `before` has the same periods of the time before, one for each bar.

- Small: the number, the change and the bars.
- Medium and large: the same with wider bars, and in large the next tiles below.
- For 7 and 30 days in one widget use [`periods`](../../../docs/mcp.md#periods-and-squares), without `before`.

```json
{"content":{"accent":"green","tiles":[{"kind":"hero","label":"Sales, 8 weeks","value":"{{sales}}","delta":"{{change}}","bars":"{{now}}","before":"{{was}}"}]},
 "data":{"sales":"$48,210","change":{"text":"12.4%","up":true,"label":"on a year ago"},"now":[4,3,5,7,9,11,10,8],"was":[3,3,4,6,8,9,10,6]}}
```

### Headline

The value is a sentence of up to 80 characters. Only a `note` and a `delta` go with it.

- Small: the sentence, as large as it fits.
- Medium and large: the whole sentence and the note.

```json
{"content":{"accent":"violet","tiles":[{"kind":"hero","label":"This week","text":true,"value":"{{what}}","note":"{{note}}"}]},
 "data":{"what":"Ship the new checkout","note":"Launch in 3 days"}}
```

### Breakdown

The `level` of a part is its bar. Divide by the largest part, or by the total.

- Small: the total and up to 3 parts with their values.
- Medium: the total on the left, up to 4 parts on the right.
- Large: the total and all parts, each with its bar.

```json
{"content":{"accent":"teal","tiles":[{"kind":"hero","label":"Open tickets","value":"{{total}}","unit":"tickets","parts":"{{parts}}"}]},
 "data":{"total":9,"parts":[{"label":"Payments","value":"4","level":1},{"label":"Sign-in","value":"3","level":0.75},{"label":"Email","value":"2","level":0.5}]}}
```

### Queue

A list with [`tasks`](../../../docs/mcp.md#things-to-do) for what a person must do: the nearest date comes first, and a
task leaves when the person answers it at the source. Leave `tasks` out for things that only wait, and send the oldest first.

- Small and medium: one task, with its date. Medium also has its question.
- Large: the first task, then the next ones.

```json
{"content":{"tiles":[{"kind":"list","label":"Needs me","tasks":true,"rows":"{{todo}}","empty":"Nothing needs you"}]},
 "data":{"todo":[{"title":"Approve the refund of order 14","detail":"Is $48 fine?","due":"2027-03-04","url":"https://github.com/acme/shop/issues/14"},{"title":"Merge the tax fix","detail":"shop #218","url":"https://github.com/acme/shop/pull/218"}]}}
```

### Status

Say the state in words in the `value`, and set `tone` to `bad` when something is down. With `data_minutes`, a source
that stops shows as overdue, and does not go on to say “All up”.

- Small: the state and up to 3 parts, the ones that are down first.
- Medium: the state and the note on the left, up to 4 parts on the right.
- Large: the state and all parts with their figures.

```json
{"content":{"accent":"blue","tiles":[{"kind":"hero","label":"Production","value":"{{state}}","tone":"{{tone}}","note":"{{note}}","parts":"{{services}}"}]},
 "data":{"state":"1 down","tone":"bad","note":"3 of 4 services are up","services":[{"label":"Web","value":"182 ms","state":"good"},{"label":"Checkout","value":"No answer","state":"bad"},{"label":"Database","value":"4 ms","state":"good"},{"label":"Email","value":"2 sec","state":"good"}]}}
```

### Progress

`level` is the share that is done. Each step is a part with the state `done`, `now` or `todo`.

- Small: the count, the meter and the step that is in work now.
- Medium: the count, the meter and the note on the left, up to 4 steps on the right, the ones that are not done first.
- Large: the count, the meter and all steps.

```json
{"content":{"accent":"violet","tiles":[{"kind":"hero","label":"Launch","value":"{{done}}","unit":"of 5","note":"{{note}}","level":"{{share}}","parts":"{{steps}}"}]},
 "data":{"done":3,"note":"Ships Jan 12","share":0.6,"steps":[{"label":"Pricing page","state":"done"},{"label":"Launch video","state":"done"},{"label":"Help pages","state":"done"},{"label":"App review","state":"now"},{"label":"Announcement","state":"todo"}]}}
```

### Feed

A list, newest first. The time stands first in the `detail`. A row that failed is `urgent`.

- Small and medium: the newest events first, as many as fit.
- Large: more of them, each with its detail. The full widget shows all, up to 25.

```json
{"content":{"accent":"blue","tiles":[{"kind":"list","label":"Deploys","rows":"{{events}}","empty":"No deploy today"}]},
 "data":{"events":[{"title":"Web 4821","detail":"14:02 by Juno","url":"https://github.com/acme/shop/actions/runs/4821"},{"title":"Worker 4815 failed","detail":"09:15, rolled back","urgent":true}]}}
```

### Gauge

`level` is the share of the limit. When it is too high, set `note_tone` to `bad`: the meter turns red. `parts` can say
what fills it.

- Small: the share, the meter and one line: the first part, else the note.
- Medium: the share, the meter and the note on the left, up to 4 parts on the right.
- Large: the share, a wide meter, the note and all parts with their bars.

```json
{"content":{"accent":"orange","tiles":[{"kind":"hero","label":"Job queue","value":"{{share}}","unit":"of the limit","note":"{{note}}","note_tone":"{{tone}}","level":"{{level}}","parts":"{{jobs}}"}]},
 "data":{"share":"26%","note":"1,284 of 5,000 jobs","tone":"","level":0.26,"jobs":[{"label":"Mail","value":"612","level":0.48},{"label":"Payouts","value":"388","level":0.3},{"label":"Exports","value":"284","level":0.22}]}}
```

### Comparison

The value is the difference. The two figures are two parts, and the larger one has the `level` 1. The sender decides
what is good: a rise of cost has `note_tone` set to `bad`, and a rise of sales has `good`.

- Small: the difference and the two figures.
- Medium: the difference and the note on the left, the two figures on the right.
- Large: the difference, the note and the two figures with their bars.

```json
{"content":{"accent":"green","tiles":[{"kind":"hero","label":"Hosting cost","value":"{{change}}","note":"{{note}}","note_tone":"{{tone}}","parts":"{{both}}"}]},
 "data":{"change":"+5.8%","note":"$460 more than November","tone":"bad","both":[{"label":"December","value":"$8,420","level":1},{"label":"November","value":"$7,960","level":0.95}]}}
```

## When no tile fits

`save_widget` also takes a page of HTML with CSS and SVG, for a line chart, a map or a table. The app draws it. The
Home Screen cannot: it shows only the words of the page, as rows, unless you send [`first_view`](../../../docs/mcp.md#html) with
tiles for it. A script, a link and an outside image do not work in a page, and a named value stands in its text only.
