# From a GitHub workflow

Send the data from GitHub Actions when something happens, or on a schedule. Nothing runs on a Mac.
Use it with any example here. The file below is whole for [Failed checks on main](failed-checks-on-main.md): for another
example, put its script in the place of the `gh run list` lines.

Only if the person asks, call `webhook` with the widget key. They save the URL as the repository secret
`COCONUTS_WEBHOOK`. Then add this file as `.github/workflows/widget.yml`:

```yaml
name: widget
on:
  schedule: [{ cron: "*/15 * * * *" }]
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

- The token of a workflow reads its own repository. For an organization, save a token that can read it as a
  secret and use that as `GH_TOKEN`.
- The body is the full data object of the widget, as in `coconuts widget data`.
- Keep the URL in a secret. Whoever has it can change the widget. Replace it with `webhook` and `rotate`.
