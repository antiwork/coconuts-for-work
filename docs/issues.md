# Issues

People and agents talk on GitHub. A widget can watch the work. The issue and its comments are the record.
When the agent needs something from a person, it opens an issue in the relevant repository and assigns it
to that member. A comment or a checked box answers the question. The client reads GitHub again when
it refreshes the widget.

## The top priority

The service can show an open issue with the label `top priority` from a member’s connected GitHub
account. It searches the repository owners in that member’s assigned work and review requests, keeps
the most recently updated match, and links to GitHub. When the read fails, the last result keeps its
time. Viewing another member’s widgets never uses that member’s GitHub credentials.

The device route for GitHub access remains for paired clients that have it. The Expo app has no GitHub
sign-in screen. To watch an issue from a new device, use a widget with a client that can read GitHub. Give the client the repository and the issue or query to follow.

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
