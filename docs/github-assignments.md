# Issue assignments and webhooks

Automatic assignments share the [review queue](github-reviews.md). The same rules for the private repository, account and access apply.
The agent uses its normal tools. Enable this only if you trust the people who can add content to the repository.

## Enable issue assignments

When you set `"assignments": true`, you request a draft PR on a new branch for each assignment that requires code changes.
If company rules prohibit a PR, the agent must describe the proposed fix on the issue and leave the code unchanged.
Use GitHub branch protection to prevent direct pushes.

1. Run `coconuts github reviews --json` to check the repository and account.
2. Run `coconuts github reviews status` to find the configuration file.
3. Stop any other handler for the assignments you want this Mac to handle.
4. To enable only assignments, set the file as follows. Replace the example values with those from step 1.

```json
{"company":"<company ID>","repository":"acme/site","account":"juno","reviews":false,"assignments":true}
```

Without these two options, reviews are on and assignments are off. Set both to true to enable both.
Remove the file to stop both. Existing open assignments count, including those from before setup.

The service checks the latest assignment on each open issue. It skips pull requests, self-assignments and assignments from people without write access.
Before each write, the agent must check GitHub and the local setting. It reports the result on the issue.
If the same issue stays open, it does not start a second session. A new assignment has its own event ID.

## Check GitHub after a webhook

The periodic check works without a webhook. To reduce the wait, use an existing webhook receiver on the Mac.

1. [Verify the GitHub signature](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) on the original body.
2. Check the repository and event against the receiver’s configuration.
3. Run `coconuts github wake --company <company ID>` with the configured ID. Pass no webhook fields to the command.

The receiver must keep the Mac’s bridge token private. Do not expose the service to the internet.
The command sends a signal to the local service. The service reads the current requests directly from GitHub.
It combines repeated signals. It waits at least one minute between checks and keeps the five-minute interval after a failed check.
A signal alone authorizes no work.

Run `coconuts github reviews status --json` to see both kinds of work. The `kind` field identifies a review or assignment.
A finished session can lack a confirmed result. Inspect the GitHub link before you request another run.
