# Examples

Each example is a whole widget: the display, the script that reads the source, and the JSON that the script prints.
The script feeds the display, so an update runs no AI.

Use them as a start, not as a list to choose from. Every company is different: read what this company runs on,
then change an example or make a new widget in the same three parts.

| Example | Shows | Source |
|---|---|---|
| [Assigned across an organization](examples/assigned-across-an-organization.md) | Pull requests assigned to one person, by repository | GitHub, a whole organization |
| [Review queue](examples/review-queue.md) | Reviews that wait for one person | GitHub, the repositories you name |
| [Issues open over a day](examples/issues-open-over-a-day.md) | The count, then each issue with its last comment and a tap to GitHub | GitHub, the repositories you name |
| [Issues by label](examples/issues-by-label.md) | Open issues for finance, support and product | GitHub, one repository or all |
| [Failed checks on main](examples/failed-checks-on-main.md) | How many of the last runs failed, and which | GitHub Actions |
| [Merged this week](examples/merged-this-week.md) | What the team shipped in seven days | GitHub, a whole organization |
| [Stale pull requests](examples/stale-pull-requests.md) | Open work that nobody touched for a week | GitHub, a whole organization |
| [Support mail that waits](examples/unread-support-mail.md) | How many emails wait, and which ones | Gmail, or Apps Script for the count |
| [A number from any command](examples/a-number-from-any-command.md) | Sales, sign-ups, a balance | Any command or address |
| [Waiting on me](examples/waiting-on-me.md) | Issues, reviews and own pull requests in one list, the oldest first | GitHub, a whole organization |
| [What shipped](examples/latest-releases.md) | The last release, how many in a day, and which | GitHub releases |
| [Production health](examples/production-health.md) | Errors, speed, database and traffic of the last 5 minutes | Amazon CloudWatch |
| [Job queue](examples/job-queue.md) | The longest wait and the jobs in each queue | Sidekiq, from Redis |
| [AWS cost](examples/aws-cost.md) | Yesterday, 30 days of bars, and the change from last week | AWS Cost Explorer |
| [Agent spend](examples/agent-spend.md) | What the agents cost in seven days | Coconuts, through the agent's tool `spend` |

[From a GitHub workflow](examples/from-a-github-workflow.md) sends the data of any of them on a schedule.
The nine [widget types](widget-types.md) say which tile fits which question.

## Make your own

1. **The display.** Tiles, from one of the [widget types](widget-types.md). Write `{{name}}` where a value changes.
   The first tile is what the list shows: the main number, with `bars` when the source has a history, or a task list
   when a person must act. [SKILL.md](../SKILL.md#make-the-display) has periods, squares and colors too.
2. **The script.** Anything that prints one JSON object with those names: `gh`, `curl`, `psql`, Apps Script, a workflow.
   What the widget covers is in the script: one repository, several, an organization, or a source outside GitHub.
3. **The delivery.** POST it to the widget's webhook.

Run the script once to see what it prints. Then [keep the widget current](../SKILL.md#keep-a-widget-current). Ask for
`refresh_minutes` only when each update needs reading and judgment: that runs a model and costs money.

## The first widgets of a company

When a company starts, or a person asks what to put on their list, do this before you make anything:

1. Read what is there: `bento`, and what the company runs on. Which organization and repositories on GitHub?
   Is support in Gmail? Where are sales and money?
2. Propose four to six widgets, one line each, with the source of each. Start from the examples and change them
   to this company. Propose your own where no example fits. Cover what the company starts with: Finance, Product,
   Support and Marketing.
3. Make the ones the person accepts. For each, save the display with real data. Then ask one question for all of them,
   and [set up the updates yourself](../SKILL.md#keep-a-widget-current).
4. Say what you could not read and what access would be needed.
