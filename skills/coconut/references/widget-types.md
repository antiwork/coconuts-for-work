# Widget types

Nine HTML displays for a widget, each for one shape of information. Pick the one that fits the question,
copy its file from [widget-types/](widget-types/), change the title, and save it with real data.
Use tiles for a plain number, a few numbers side by side or a short list: they need no HTML.

| Type | Use it for | File |
|---|---|---|
| [Number](#number) | One figure that someone watches: sales, error rate, open tickets, cash | [number.html](widget-types/number.html) |
| [Headline](#headline) | One sentence that matters today: the top priority, the next release, the decision of the week | [headline.html](widget-types/headline.html) |
| [Breakdown](#breakdown) | A total that splits into up to four parts: sessions by person, tickets by queue, revenue by plan | [breakdown.html](widget-types/breakdown.html) |
| [Queue](#queue) | Things that wait for one person: decisions, pull requests to merge, replies, approvals | [queue.html](widget-types/queue.html) |
| [Status](#status) | A system with a few parts that are up or down: production, a pipeline, integrations | [status.html](widget-types/status.html) |
| [Progress](#progress) | Work with a fixed list of steps: a launch, a migration, an onboarding, a month-end close | [progress.html](widget-types/progress.html) |
| [Feed](#feed) | What happened last, newest first: deploys, payments, sign-ups, alerts | [feed.html](widget-types/feed.html) |
| [Gauge](#gauge) | How full something is: a job queue, a budget, a quota, disk space | [gauge.html](widget-types/gauge.html) |
| [Comparison](#comparison) | This period against the last, plan against actual, one option against another | [comparison.html](widget-types/comparison.html) |

Each file is one self-contained page with no script and no outside asset. The same page serves the three sizes
(small 170 × 170, medium 364 × 170, large 364 × 382 points) and both appearances, so it needs no `first_view`: in the
list it is a tile, and a small one shows less, as each type says below.

## What changes without AI

Every part of a type that changes with the source is a named value, so `set_data` or a webhook
updates it. Each update is free and runs no model. The app shows it at once.

Three things need the HTML saved again with `save_widget`. They cost no AI either, but someone has to do them:

- the title and any caption that is written in the HTML;
- more rows, steps or columns than the file has;
- the colours and the layout.

A named value can stand in text only, not in a style or an attribute. So the types keep everything as text:

- **A bar is a run of characters.** Send `IIIIIIIIII` for a half bar: one character for each twentieth, 0 to 20.
  The text is invisible and its width draws the bar. Send an empty text for no bar. More than 20 are cut off.
  In jq, with `$t` from 0 to 20: `"IIIIIIIIIIIIIIIIIIII"[:$t]`.
- **A state is two names for one text.** `good` and `bad`, `up` and `down`, `event1` and `failed1`:
  put the text in one and an empty text in the other. The one that has the text gives the colour.
- **A row with an empty text is hidden.** Send every name each time, and `""` for the rows that are not in use.

Each update replaces all values. The names must be exactly those of the file. Send numbers already
formatted, as `"$48,210"`: the display shows the text as it comes.

## Save one

1. Read the file of the type. Change the title in `<div class="cap">`. Change nothing else at first.
2. Call `save_widget` with the HTML as `content`, the first real values as `data`, and `data_minutes` when a
   source sends on a schedule.
3. Wire the source as in [Keep a widget current](../SKILL.md#keep-a-widget-current).
4. Look at its tile in all three sizes with `resize_widget`, in light and dark, and keep the smallest that says enough.

```sh
jq -n --arg share "$percent%" --argjson t "$twentieths" '"IIIIIIIIIIIIIIIIIIII" as $full |
  {share:$share, high:"", unit:"of the limit", used:$full[:$t], rest:$full[$t:], detail:"", note:"",
   name1:"",name2:"",name3:"",name4:"",name5:"", n1:"",n2:"",n3:"",n4:"",n5:"", bar1:"",bar2:"",bar3:"",bar4:"",bar5:""}' |
  curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

## Colours

The first lines of each file set the colours as CSS variables, once for light and once for dark:
`--bg` background, `--ink` text, `--dim` captions, `--line` rules and empty bars, `--tint` bars and marks,
`--was` the earlier series, `--good` and `--bad` with their pill colours. Change the variables, not the rules.
For a coloured widget set `--bg` to a colour or a gradient, `--ink` to white and `--dim`, `--line` and `--was`
to white at 68, 16 and 26 percent. Keep one colour for each widget, and red for a fault only.

## The types

### Number

One number with its trend. One figure that someone watches: sales, error rate, open tickets, cash.

- Values: `value`; the change in `good` or `bad` (fill one, leave the other empty); `versus` for the comparison line; `now1`–`now8` and `was1`–`was8` as bars for eight periods now and before.
- Small: The number, the change and the comparison line, with a short row of bars.
- Medium: The number on the left and the chart on the right.
- Large: The number on top, a tall chart and a key under it.
- The two captions of the key and the title are HTML. A chart with one series only: send `was1`–`was8` empty.

```json
{"value": "$48,210", "good": "▲ 12.4%", "bad": "", "versus": "vs $42,890 a year ago", "now1": "IIIIIII", "now2": "IIIII", "now3": "IIIIIIIII", "now4": "IIIIIIIIIIII", "now5": "IIIIIIIIIIIIIIII", "now6": "IIIIIIIIIIIIIIIIIIII", "now7": "IIIIIIIIIIIIIIIIII", "now8": "IIIIIIIIIIIII", "was1": "IIIIII", "was2": "IIIII", "was3": "IIIIIII", "was4": "IIIIIIIIII", "was5": "IIIIIIIIIIIIII", "was6": "IIIIIIIIIIIIIIII", "was7": "IIIIIIIIIIIIIIIII", "was8": "IIIIIIIIIII"}
```

### Headline

One line. One sentence that matters today: the top priority, the next release, the decision of the week.

- Values: `what` and `note`.
- Small: Up to three lines of 21-point text.
- Medium: Up to two lines of 26-point text.
- Large: Up to six lines of 38-point text.
- Nothing but the title and its colour are HTML. A sentence that needs judgment each time needs a paid refresh; a sentence from a source does not.

```json
{"what": "Ship the new checkout", "note": "Launch in 3 days"}
```

### Breakdown

A total and its parts. A total that splits into up to four parts: sessions by person, tickets by queue, revenue by plan.

- Values: `total`; for each part `name1`–`name4`, `n1`–`n4` and `bar1`–`bar4`; for the list of the large size `who1`–`who5` and `item1`–`item5`.
- Small: The total and the parts as names with numbers, no bars.
- Medium: The total on the left, the parts with bars on the right.
- Large: The total, the parts with bars and a list of up to five items.
- The unit under the total and the title are HTML. A part or an item that gets empty text is hidden.

```json
{"total": "9", "name1": "Ann", "name2": "Ben", "name3": "Webhooks", "name4": "", "n1": "3", "n2": "2", "n3": "4", "n4": "", "bar1": "IIIIIIIIIIIIIII", "bar2": "IIIIIIIIII", "bar3": "IIIIIIIIIIIIIIIIIIII", "bar4": "", "who1": "Ann", "who2": "Ann", "who3": "Ben", "who4": "Webhooks", "who5": "Webhooks", "item1": "Launch video storyboard", "item2": "Pricing page copy", "item3": "Onboarding email test", "item4": "CI failed on main", "item5": "New support ticket"}
```

### Queue

What waits for you. Things that wait for one person: decisions, pull requests to merge, replies, approvals.

- Values: `count` and `unit`; for each item `title1`–`title6`, `detail1`–`detail6` and `late1`–`late6`. Text in `late` (as `2 d`) turns the dot of the row red.
- Small: The count and the first three titles. Keep a title under 20 characters or it ends with an ellipsis.
- Medium: The count on the left and the first three items with their detail.
- Large: The count and up to six items with their detail.
- Only the title is HTML. Send the most urgent items first: the small and medium sizes show the first three.

```json
{"count": "5", "unit": "decisions", "title1": "Northwind refund", "title2": "Merge the tax fix", "title3": "Launch copy", "title4": "Hold on a payout", "title5": "Reply to Bluebird Books", "title6": "", "detail1": "Support · asked by Juno", "detail2": "acme/shop #218", "detail3": "Marketing · draft 3", "detail4": "Finance · $4,180", "detail5": "Support · second reply", "detail6": "", "late1": "2 d", "late2": "", "late3": "", "late4": "1 d", "late5": "", "late6": ""}
```

### Status

Up or down. A system with a few parts that are up or down: production, a pipeline, integrations.

- Values: The state in `up` or `down` (fill one); `note`; for each service `name1`–`name6` with a figure in `ok1`–`ok6` or a fault in `bad1`–`bad6`. Text in `bad` turns that service red.
- Small: The state, the note and one pill for each service, green or red.
- Medium: The state on the left and the services in two columns.
- Large: The state and a row for each service with its figure.
- Only the title is HTML. A missed deadline shows as Overdue on the widget, so a dead source does not keep saying “All up”: set `data_minutes`.

```json
{"up": "All up", "down": "", "note": "6 of 6 services", "name1": "Web", "name2": "API", "name3": "Checkout", "name4": "Database", "name5": "Jobs", "name6": "Email", "ok1": "182 ms", "ok2": "96 ms", "ok3": "240 ms", "ok4": "4 ms", "ok5": "14 sec", "ok6": "2 sec", "bad1": "", "bad2": "", "bad3": "", "bad4": "", "bad5": "", "bad6": ""}
```

### Progress

Steps to a goal. Work with a fixed list of steps: a launch, a migration, an onboarding, a month-end close.

- Values: `count`, `of` and `note`; `bar` for the share that is done; for each step the name in exactly one of `done1`–`done8`, `now1`–`now8` or `todo1`–`todo8`.
- Small: The count, the bar and the step that is in work now.
- Medium: The count and bar on the left, the steps that are not done on the right (the first four).
- Large: The count, the bar and all eight steps with their marks.
- Only the title is HTML. A step changes state when its name moves from one column of names to another; no HTML changes.

```json
{"count": "5", "of": "of 8", "note": "Ships Jan 12", "bar": "IIIIIIIIIIII", "done1": "Pricing page", "done2": "Onboarding email", "done3": "App Store listing", "done4": "Launch video", "done5": "Help pages", "done6": "", "done7": "", "done8": "", "now1": "", "now2": "", "now3": "", "now4": "", "now5": "", "now6": "App review", "now7": "", "now8": "", "todo1": "", "todo2": "", "todo3": "", "todo4": "", "todo5": "", "todo6": "", "todo7": "Changelog", "todo8": "Announcement"}
```

### Feed

The last events. What happened last, newest first: deploys, payments, sign-ups, alerts.

- Values: For each event `time1`–`time7`, the name in `event1`–`event7` or in `failed1`–`failed7` (fill one), and `detail1`–`detail7`. Text in `failed` turns the event red.
- Small: The last three events, each with time and detail under it.
- Medium: The last four events, one line each.
- Large: The last seven events on a line of time.
- Only the title is HTML. Send the events newest first and replace all of them on each update.

```json
{"time1": "14:02", "time2": "11:40", "time3": "09:15", "time4": "Tue", "time5": "Tue", "time6": "Mon", "time7": "Mon", "event1": "web #4821", "event2": "api #4818", "event3": "", "event4": "web #4809", "event5": "worker #4806", "event6": "api #4802", "event7": "web #4799", "failed1": "", "failed2": "", "failed3": "worker #4815 failed", "failed4": "", "failed5": "", "failed6": "", "failed7": "", "detail1": "Ben · 3 min", "detail2": "Juno · 2 min", "detail3": "Rolled back", "detail4": "Ann · 3 min", "detail5": "Juno · 4 min", "detail6": "Ben · 2 min", "detail7": "Ben · 3 min"}
```

### Gauge

A level against a limit. How full something is: a job queue, a budget, a quota, disk space.

- Values: The share in `share`, or in `high` when it is over the alert level (fill one); `unit`; `used` and `rest` as bars that add up to 20 characters; `detail` and `note`; for the large size the parts `name1`–`name5`, `n1`–`n5`, `bar1`–`bar5`.
- Small: The share, a meter of 20 ticks and two lines.
- Medium: The share on the left, the meter and two lines on the right.
- Large: The share, a wide meter, two lines and up to five parts with bars.
- Only the title is HTML. The sender decides when the level is high and puts the figure in `high`: the number and the meter turn red.

```json
{"share": "26%", "high": "", "unit": "of the alert limit", "used": "IIIII", "rest": "IIIIIIIIIIIIIII", "detail": "1,284 of 5,000 jobs", "note": "Oldest job 14 sec", "name1": "Mail", "name2": "Payouts", "name3": "Exports", "name4": "Webhooks", "name5": "", "n1": "612", "n2": "388", "n3": "190", "n4": "94", "n5": "", "bar1": "IIIIIIIIIIIIIIIIIIII", "bar2": "IIIIIIIIIIIII", "bar3": "IIIIII", "bar4": "III", "bar5": ""}
```

### Comparison

Two figures side by side. This period against the last, plan against actual, one option against another.

- Values: The difference in `good` or `bad` (fill one) and `note`; the two figures `a` and `b`, their names `a_label` and `b_label`, and their columns `a_bar` and `b_bar`; for the large size up to five rows `name1`–`name5`, `a1`–`a5`, `b1`–`b5` and the difference in `good1`–`good5` or `bad1`–`bad5`.
- Small: The difference and the two columns with their figures.
- Medium: The difference and the note on the left, the two columns on the right.
- Large: The difference, the two columns and a table of up to five rows.
- Only the title is HTML. Whether a rise is good depends on the figure: the sender puts a fall of cost in `good` and a fall of sales in `bad`.

```json
{"good": "", "bad": "+5.8%", "note": "$460 more than November", "a": "$8,420", "a_label": "December", "a_bar": "IIIIIIIIIIIIIIIIIIII", "b": "$7,960", "b_label": "November", "b_bar": "IIIIIIIIIIIIIIIIIII", "name1": "Compute", "name2": "Database", "name3": "Storage", "name4": "Network", "name5": "", "a1": "$4,120", "a2": "$2,310", "a3": "$1,180", "a4": "$810", "a5": "", "b1": "$3,700", "b2": "$2,300", "b3": "$1,240", "b4": "$720", "b5": "", "good1": "", "good2": "", "good3": "−4.8%", "good4": "", "good5": "", "bad1": "+11.4%", "bad2": "+0.4%", "bad3": "", "bad4": "+12.5%", "bad5": ""}
```

## Limits

- A file has a fixed number of rows. The picture cannot scroll and nothing in it can be tapped.
- A bar has 21 lengths. For a finer figure show the number next to it.
- The chart of the number type has eight periods and two series. A line chart or a pie needs its own HTML,
  saved again for each change of shape.
- An image, a web font and a script do not load. A named value in a style or an attribute is refused.
- At most 128 named values in one file, and 16 KiB of data.
