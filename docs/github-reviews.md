# GitHub reviews

Automatic reviews start off. The agent uses its normal tools and can spend money.
Enable reviews only for a private repository whose contributors you trust.

1. Sign in to `gh` on the Mac with the agent account. The runner must use that account.
2. Run `coconuts github reviews --json`. If necessary, add `--company <name>`. Check the account, repository and company.
3. Stop any other handler for those requests. Two handlers can post twice.
4. Run `coconuts github reviews status` to find `github-reviews.json` in the service data folder.
5. Create that file. Use `room` for `company`. Copy `repository` and `account` from step 2.

```json
{"company":"<company ID>","repository":"acme/site","account":"juno"}
```

One Mac can handle one company. Coconuts checks GitHub at startup and every five minutes, including requests from before setup.
It checks up to 20 requests per pass and rotates through larger lists. A full queue leaves work on GitHub for later.

Only direct requests from another account with write access qualify. Drafts wait. Forks never run.
Coconuts checks the request again before starting a session. A new request on the same commit gets its own session.

Remove the file to stop. Coconuts requests cancellation on the next local check.
A GitHub check also stops work for withdrawn requests and changed commits. The agent might already have posted.

Run `coconuts github reviews status --json` for the last check and 20 recent results.
Wait time starts at queue entry. Run time starts at submission. The session supplies the cost, if known.
Coconuts confirms a review by its author, commit and request marker. It retries confirmation for up to 30 minutes.
Inspect GitHub after an interruption. Coconuts never repeats a session that might have posted.

## Issue assignments

To request draft PRs for work on assigned issues, add `"assignments": true`. Add `"reviews": false` to skip reviews.
The same access rules apply. Existing open assignments count. A reassignment gets a new session.
Before each write, the agent must check the account, event and local setting. It reports the result on the issue.
If company rules prohibit a PR, the agent must describe the fix without changing code. Use branch protection to prevent direct pushes.

## Webhooks

The five-minute check works without webhooks. To check sooner, use an existing receiver on the Mac.

1. [Verify the signature](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) on the original bytes.
2. Check the repository and event against the receiver’s configuration.
3. Run `coconuts github wake --company <company ID>` with the configured ID. Pass no webhook data.

Keep the local service and its token private. A signal only requests a fresh GitHub check.
Coconuts combines signals, waits at least one minute between checks and keeps the five-minute interval after errors.
