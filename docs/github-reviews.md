# Automatic GitHub reviews

Automatic reviews are off by default. Enable them only for a private repository whose contributors you trust with the agent’s tools and data.
Each session runs with the normal permissions of the company agent. It can spend money and post a review. Coconuts excludes fork PRs.

## Enable reviews

1. Run `coconuts github reviews --json`. If the Mac has more than one company, add `--company <name>`.
2. Check the company, repository and account. Sign in to `gh` on the Mac with a dedicated agent account. The runner must use the same login.
   The read-only list can use a service token. Automatic reviews require the Mac’s `gh` login.
3. Stop any other handler for these requests. Two handlers can post twice.
4. Run `coconuts github reviews status` to find the configuration file.
5. In that file, set `company` to the returned `room`. Copy `repository` and `account` from the same result.

```json
{"company":"<company ID>","repository":"acme/site","account":"juno"}
```

Coconuts reads the file on the Mac. It has no token. The Mac can enable one company at a time.
The service checks outstanding requests at startup and every five minutes. This includes requests that predate setup.
If the repository or account differs, Coconuts pauses. To stop automatic reviews, remove the file.
Coconuts requests cancellation on the next configuration check. A GitHub check also cancels reviews for withdrawn requests and changed commits.
An agent can already have posted before cancellation. Inspect the PR before requesting another review.

## Which requests run

A direct request must come from another account with at least write access. A draft waits until it leaves draft status.
Coconuts checks the PR, request and requester again before the session starts. It uses the same queue as other sessions.
It checks up to 20 requests per pass and rotates through larger sets. A full queue leaves work on GitHub until a later check.

Each request event can start one session. A new request for the same commit has its own event ID.
The agent follows the company rules and posts its review on GitHub.

## Check the result

Run `coconuts github reviews status`. Add `--json` for event IDs, timestamps and links.
The command shows the last check and the 20 most recent deliveries. It reads local records.
The wait starts when Coconuts queues the request. It excludes the time until Coconuts first sees the request.
The run starts when Coconuts submits the turn. The cost comes from the session usage. An unknown cost stays unknown.

A finished session does not prove that the agent posted a review.
Coconuts looks for a review from the account on the same commit with the matching request marker.
For up to 30 minutes, later checks can confirm a result that GitHub did not return at first.
If confirmation fails, check the PR. After an interruption, inspect the PR before requesting another review.
Coconuts will not repeat a session that might have posted.
