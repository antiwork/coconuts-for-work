# Install and update Coconuts on an iPhone

The app is `app/`, built with Expo (`docs/app.md`). There is no TestFlight build (the owner, 2026-12-16: "we can go
to full OTA", or "connect phone to Mac directly").

For over-the-air updates, set `app_updates.url` and `app_updates.certificate` in the [company file](company.md) before the build.
Use the public certificate. The phone never needs the private key.
Without `app_updates`, the build disables updates. Adding the settings later requires another install.

- **Install**: connect the iPhone to a Mac with a cable and run `python3 scripts/app.py iphone`. The app is signed by
  the Apple team of the company (`apple_team_id` of the [company file](company.md)).
- **Update**: `python3 scripts/app.py update` publishes an over-the-air update, and each compatible build takes it the
  next time it is open. Only a change of native code needs the cable again.
- **The web**: the same update puts the app online at the address of its Worker (`app_updates.url`).

After the install, pair the phone with the Mac. See [One invite per member](install-and-update.md#one-invite-per-member).
An app update does not update the backend. `coconuts update` on the Mac updates the backend.

The app that phones have from TestFlight (built with Exact, gone from this repository) keeps working and gets no new
build or update. A phone that installs this app pairs again.

## Notifications

Release builds register production APNs tokens. Development builds register sandbox tokens.
Coconuts' shared relay holds the Apple push keys. Each Mac encrypts previews before sending them to the relay.
Users do not need their own Apple Developer account or push key.
Open an updated app once to register its token.
