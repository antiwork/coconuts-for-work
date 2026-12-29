# From a GitHub workflow

Send the data from GitHub Actions when something happens, or on a schedule. Nothing runs on a Mac.
Use it with any example here. The file below is whole for [Failed checks on main](failed-checks-on-main.md): for another
example, put its script in the place of the `gh run list` lines.

Ask first: “I add a workflow file and one secret to `acme/shop`, and it runs each hour. Do it?” After a yes, call
`webhook` with the widget key and [save the address](../../SKILL.md#the-address-of-a-webhook) as the repository secret
`COCONUTS_WEBHOOK`. Then add this file as `.github/workflows/widget.yml`, by the pull request rules of that
repository:

```yaml
name: widget
on:
  schedule: [{ cron: "17 * * * *" }]
  workflow_dispatch:
  workflow_run: { workflows: [Tests], types: [completed] }
permissions: { actions: read, contents: read }
jobs:
  send:
    runs-on: ubuntu-latest
    steps:
      - env:
          GH_TOKEN: ${{ github.token }}
          WEBHOOK: ${{ secrets.COCONUTS_WEBHOOK }}
        run: |
          gh run list --repo "$GITHUB_REPOSITORY" --branch main --limit 20 --json conclusion,workflowName,displayTitle \
            --jq '{failed: (map(select(.conclusion == "failure")) | length),
                   last: (map(select(.conclusion == "failure")) | map({title: .displayTitle[:60], detail: .workflowName, urgent: true}) | .[:25])}' |
            curl -fsS -X POST -H 'Content-Type: application/json' --data-binary @- "$WEBHOOK"
```

- GitHub runs a schedule and `workflow_dispatch` only from the default branch. While a pull request waits, tell the
  person that the updates start after the merge.
- After the merge, run `gh workflow run widget.yml --repo acme/shop`. When `bento` shows a new `shown_at`, call
  `save_widget` with the key and `data_minutes` set to 120, twice the interval.
- In a private repository each run uses Actions minutes and can cost, so run it hourly there, and say so. In a public
  repository GitHub stops a schedule after 60 days with no activity.
- `github.token` reads this repository only, and only what `permissions` names: for another example add
  `issues: read` or `pull-requests: read`. For other repositories or an organization, the person makes a read-only token and saves
  it as a secret themselves. Use that as `GH_TOKEN`. Never save their own `gh` token.
- The body is the full data object of the widget, as in `set_data`.
- Whoever has the address can change the widget. Replace it with `webhook` and `rotate`.
