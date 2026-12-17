# Coconuts relay

A Cloudflare Worker that delivers encrypted notifications through APNs or FCM and forwards the encrypted phone-to-Mac tunnel. It also holds the sealed one-time setup that a Mac sends to a phone for a pairing code (`docs/relay-transport.md`, "Pairing code from the iPhone"), and the sealed log that the Macs of a company share (`docs/team-log.md`). Users need no Apple key, Developer account or relay account. The relay sees routing IDs, timing and sizes, never content.

## Secrets

Store these with Wrangler. Use an APNs key restricted to Coconuts' bundle ID.

- `APNS_PRODUCTION_KEY` and `APNS_PRODUCTION_KEY_ID` serve TestFlight and App Store builds.
- `APNS_DEVELOPMENT_KEY` and `APNS_DEVELOPMENT_KEY_ID` serve development builds.
- `FCM_SERVICE_ACCOUNT` holds the JSON of a dedicated service account in the Android project's Google Cloud project.
  It needs permission to send FCM HTTP v1 messages and decode Standard Play Integrity tokens. Never use a publishing
  account. Keep the key out of the repository, logs and app.

The APNs key never enters installation packages or iPhone registration responses.

- `REVIEW_KEY_HASH` and `REVIEW_HOST_TOKEN_HASH` turn the review desk on (below). Each is a SHA-256 as 64 hex
  characters. Without both, each route of the desk answers 503.

## Android notifications

Android registration stays off until the service account and three Worker variables are set. `ANDROID_PACKAGE` names
the installed package. `ANDROID_PROJECT_NUMBER` is the decimal number of the project linked to Play Integrity.
`ANDROID_CERT_SHA256` is the signing certificate's SHA-256 fingerprint in lowercase hex, without separators.
Use the certificate on the installed APK.

The relay checks the one-time challenge, the hash of the whole registration, the proof's age, package, certificate
and device integrity. By default the version must be recognized by Play. For a signed beta outside the store,
`ANDROID_BETA_VERSION` can allow a single unrecognized version code. All other checks still apply. A phone also
needs its management token to renew a route. A phone that cannot obtain a valid proof cannot register.

Each FCM message carries the encrypted envelope as a string in `data.coconut_encrypted`. The phone opens it locally.
An explicit `UNREGISTERED` retires that token. An authorization failure leaves the phone's route intact.

## The review desk

`src/review.js` gives an App Review person a pairing link of the review Mac (`docs/review-instance.md`): the routes
`/v1/review/links`, `/v1/review/requests` and `/v1/review/health`. That Mac has no open port, so it asks the relay
for requests and answers them.

This is the one exception to the rules below. The answer of the review Mac is a pairing link in plain text, and the
link holds a one-time pairing code. The owner accepted that on 2026-12-10 for the review company only: that Mac has
sample widgets, and no data of a customer. The relay keeps a link only in the memory of the
two open requests, and never stores or logs it. Do not use these routes for another Mac, and add no other plain-text
route.

```sh
npm test     # the tests of the desk
```

The retired `PublishedSite` class stays in the migration history. It has no binding or public route. An update leaves its old data alone.

## Deploy

```sh
cd relay
npm ci
npm run deploy
```

`wrangler.toml` holds the example company. `npm run deploy` writes `wrangler.company.toml` with the name, the account,
the ids, the team and the zone of your company (`scripts/company.py`, [docs/company.md](../docs/company.md)) and
deploys that file. A `wrangler secret` command names it too: `--config wrangler.company.toml`.

## Rules

- Do not enable request-body logging.
- Do not add a plaintext field to the relay contract. The Mac encrypts each preview and its routing IDs. The phone decrypts them. The review desk above is the only exception.
