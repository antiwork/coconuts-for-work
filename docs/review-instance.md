# The review Mac

App Review has only an iPhone. An older build of the app needs a Mac to pair with, so we run one Mac for the
reviewers: the review Mac. A reviewer opens a web page, enters a password, and gets a pairing link. The iPhone then
pairs with the review Mac as with any Mac. No model runs on it: its desk saves widgets with sample figures and labels
each one as a sample. The password is in the sign-in information of the submission in App Store Connect, and in no
file of this repository.

## What is still here

| Part | Where | What it does |
| --- | --- | --- |
| The page | `links/src/worker.js`, `/review` of the links host | Asks for the password. Shows the link as a button "Open Coconuts" and as text. |
| The desk of the relay | `relay/src/review.js`, routes `/v1/review/*` | Checks the password. Holds the request until the review Mac answers. Keeps the limits. |

`GET /v1/review/health` of the relay says when the review Mac last asked for requests.

One exception to the rule that the relay sees no secret: the pairing link of the review company passes the relay in
plain text. The relay keeps it only in memory, for the request that asked for it.

## What runs on the review Mac

The Mac service is retired: a company lives on the hosted server, or on a server it deploys
([company.md](company.md)). The review Mac keeps running the Mac service and the desk (`scripts/review_desk.py`) of the
checkout it has, under its own macOS user, and gets no updates. Do not `git pull` that checkout: the service and the
desk are no longer in this repository. To read them, or the guide to set up a review Mac again, check out the commit
before the one that removed them:

```sh
git log --diff-filter=D --format='%h %s' -1 -- scripts/review_desk.py
```

The review Mac goes when no build in review needs a Mac.
