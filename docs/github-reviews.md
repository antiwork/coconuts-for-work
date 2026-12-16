# GitHub requests

Coconuts can start a session for a GitHub request. Your company instructions tell the agent what to do, if anything.
The request grants no new permissions. The agent can use its normal tools and spend money.
Coconuts leaves this feature off by default. Enable it only for a private repository whose contributors you trust.

1. Sign in to `gh` on the Mac with the agent account. The runner must use that account.
2. Run `coconuts github reviews --json`. If necessary, add `--company <name>`. Check the account, repository and company.
3. Stop any other handler for those requests. They could start the same work twice.
4. Run `coconuts github reviews status` to find `github-reviews.json` in the service data folder.
5. Create that file. Use `room` for `company`. Copy `repository` and `account` from step 2.

```json
{"company":"<company ID>","repository":"acme/site","account":"juno"}
```

One Mac can handle one company. Coconuts checks GitHub at startup and every five minutes, including requests from before setup.
It checks up to 20 requests per pass and rotates through larger lists. A full queue leaves work on GitHub for later.

Only direct requests from another account with write access qualify. Drafts wait. Forks never run.
Coconuts checks the request again before starting a session. Each new request on the same commit gets its own session.

Remove the file to stop. Coconuts requests cancellation on the next local check.
A GitHub check also stops work for withdrawn requests and changed commits. The agent may already have acted.

The agent gets the request type, link, event ID, requester, account and PR commit when applicable.
Before a write, the agent must check GitHub and the local settings again.

Run `coconuts github reviews status --json` for the last check and 20 recent requests.
Each request has a link to GitHub, a session state, a wait time, a run time and a cost if known.
`finished` means the session ended successfully. The agent can finish without changing anything on GitHub.
The local JSON output includes the first 16,000 characters of the agent's last message, if any.
If a PR changes while it waits, Coconuts checks the new commit on the next pass before starting.
After an interruption, check the agent's work. Coconuts retries only when it knows the session never started.

## Issue assignments

To start a session for an assigned issue, add `"assignments": true`. To skip reviews, add `"reviews": false`.
The same access rules apply. Existing open assignments count. A reassignment gets a new session.

## Webhooks

The five-minute check works without webhooks. To check sooner, use an existing receiver on the Mac.

1. [Verify the signature](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) on the original bytes.
2. Check the repository and event against the receiver’s configuration.
3. Run `coconuts github wake --company <company ID>` with the configured ID. Pass no webhook data.

Keep the local service and its token private. A signal only requests a fresh GitHub check.
Coconuts combines signals, waits at least one minute between checks and keeps the five-minute interval after errors.
