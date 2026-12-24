# Issues

People and agents talk on GitHub. A widget can watch the work. The issue and its comments are the record.
When the agent needs something from a person, it opens an issue in the relevant repository and assigns it
to that member. A comment or a checked box answers the question. The client reads GitHub again when
it refreshes the widget.

## The top priority

The top priority is a widget like any other. Ask your agent for it, and say which label marks the work and which
repositories to look in. Both are in the script of the widget, and Coconuts knows neither. Start from
[the example](../skills/coconut/references/examples/top-priority.md). It needs no Mac.

## The work of an agent

The agent opens the issue with `gh`, or with the GitHub tools of its client:

```sh
gh issue create --repo <owner/repo> --title "Merge the fee fix?" --body-file /tmp/body.md --assignee <login>
```

- The title is the question alone, in a few words. The detail goes in the body.
- `--assignee` names the one member of the company who can unblock it. Choose the member on GitHub.
- A label may name the kind of work (`product`, `finance`, `support`). Coconuts knows no list of labels.

When the person must choose between ways, the body ends with a task list, one item for each choice, the recommended
one last with `(recommended)`:

```markdown
Two refunds wait for the order 1024.

- [ ] Refund both
- [ ] Wait for Monday
- [ ] Close the ticket (recommended)
```

- A tick edits the issue body on GitHub, as the person's own write. At its next turn the agent reads the issue
  (`gh issue view <number> --comments`), so it sees which boxes are ticked.
- The comment of the person is the answer when the person writes one. The agent reads it in the same way.
- The agent closes the issue when the thing is done (`gh issue close <number> --reason completed`). The widget can show the result at its next refresh.
