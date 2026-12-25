# Relay transport

The iPhone and the Mac talk only through the Cloudflare relay. The relay forwards ciphertext. It sees route IDs, timing, and sizes, never content. The backend listens only on `127.0.0.1`, so the Mac needs no VPN and no open port.

For a [widget webhook](mcp.md#a-webhook-for-one-widget) the hosted connector Worker uses
the private `WidgetData` service binding. Each POST opens one encrypted channel with fresh keys
over the Mac’s existing connection. The sidecar accepts only one `POST /v1/widget-data`
on that channel. The service verifies its secret on every write. The channel cannot pair
or use a member’s credentials. A disconnected Mac refuses the request immediately.

## Encryption

The Mac tunnel sidecar compiles `tunnel/Noise.swift` and `tunnel/TunnelFrames.swift`, with CryptoKit only. The app speaks the same protocol in [TypeScript](../app/lib/tunnel.ts).

- **Pairing:** `Noise_IKpsk2_25519_ChaChaPoly_SHA256`. The pre-shared key comes from the one-time secret in the pairing link.
- **Normal sessions:** `Noise_IK_25519_ChaChaPoly_SHA256`.

The iPhone is always the initiator. It knows the Mac's static key from the pairing link, so only that Mac can finish the handshake.

The Mac learns the iPhone's static key from the first message. The backend binds that key to the device during pairing.

The first handshake message carries no application data. Each WebSocket connection starts with a new handshake.

Nonces count up strictly in each direction. A changed, repeated, or skipped message closes the session. The iPhone then reconnects with a new handshake.

Each side rekeys its send key after 2^16 messages or 30 minutes. It sends a REKEY frame first. A REKEY frame has stream 0, no flags, and no payload.

The handshake accepts any iPhone key. After it reads the first message, the Mac must check the iPhone's static key against its paired devices before it answers.

## Frames

The relay forwards `RelayFrame`: `channel u32 (big-endian) | ciphertext`. A relay frame is at most 65,539 bytes: the channel and one Noise message.

- **Toward the Mac:** the relay sets the channel to the iPhone's socket.
- **Toward the iPhone:** the relay removes the channel.
- **Channel 0:** carries relay control messages from the Mac, never tunnel data.

One ciphertext holds one `TunnelFrame`: `type u8 | stream u32 (big-endian) | flags u8 | payload`. The payload is at most 60 KB, so a frame fits in one Noise message of at most 65,535 bytes.

| Type | Value | Payload |
| --- | --- | --- |
| REQ_HEAD | 1 | JSON `{method, path, headers}` |
| BODY | 2 | Part of a request or response body |
| END | 3 | Empty. The body of the stream is complete. |
| RESP_HEAD | 4 | JSON `{status, headers}` |
| CANCEL | 5 | Empty. The sender no longer wants the stream. |
| PING / PONG | 6 / 7 | Empty |
| REKEY | 8 | Empty. The sender rekeys its send key after this frame. |
| WINDOW | 9 | `u32` bytes that the receiver may now send on the stream |
| ERROR | 10 | JSON `{code}`: `mac_offline`, `backend_down`, or `too_large` |

The iPhone opens odd stream numbers. Each stream starts with a window of 1 MB, so a large state download, file transfers, and long polls share one socket.

## Mac tunnel sidecar

`scripts/tunnel-sidecar.swift` is the Mac end of the tunnel. `scripts/tunnel.py` compiles it with `tunnel/Noise.swift`, `tunnel/TunnelFrames.swift`, and `scripts/tunnel-events.swift`, and installs it as the LaunchAgent `com.acme.coconuts.login.tunnel`.

```bash
python3 scripts/tunnel.py install
```

- `install` creates the Mac's identity key, registers a route with the relay, and starts the LaunchAgent.
- `status` prints `tunnel/status.json`.
- `uninstall` stops the LaunchAgent. The identity key and the route stay.
- `rebuild` is the last step of each deploy. It runs only after the update is complete, so a rollback never leaves a newer sidecar running. When the sidecar is installed and its sources changed, it compiles the sidecar again and restarts it. A failed restart removes the build receipt, so the next `rebuild` tries again. When the deploy reports a failed sidecar build, the host update stays installed. To try again, run `python3 scripts/tunnel.py rebuild`. A Mac without the sidecar gets it, unless `uninstall` removed it.

The deploy package carries `tunnel/*.swift`, so the live install can compile the sidecar. The `coconuts` command carries its own signed sidecar instead, and its service runs it (`mac/README.md`).

The sidecar keeps one WebSocket to the relay. When a socket that was up for more than 60 seconds ends, the sidecar connects again at once. When an attempt fails, it waits 1 second, then up to 60 seconds. A network change or a wake from sleep starts a new connection after 0.2 seconds. The sidecar sends a text `ping` after 20 silent seconds, and ends a socket that stays silent for 45 seconds.

### The same sidecar in TypeScript

`app/service/tunnel.ts` does the same work on Node, for a Mac service that needs no Swift. No installed Mac runs it yet. It takes the same `setup` and `run` commands and keeps the same files in `tunnel/`, so either sidecar can take the place of the other and the paired phones stay paired. Run only one at a time on a data folder. Two things differ:

- It looks for a network change every 5 seconds, where the Swift one hears of it at once.
- It uses the certificate list of Node and no proxy of the system.

From `app/`: `node --import tsx service/tunnel.ts run --data-dir <folder> --backend 127.0.0.1:<port>`.

Its backend can be the service from the Expo project in place of the Python one: `app/service/host.ts --mac <folder>
--tunnel-port <port>` ([company.md](company.md#a-company-on-your-own-computer)). That service writes the ticket of each
link into `tunnel/tickets`, reads `X-Coconut-Peer` only from the tunnel, and ties the token of a phone to that key.

### Host socket resets

Cloudflare resets long-lived WebSockets from time to time. It restarts the servers of its network for releases, and a Durable Object restarts for a runtime update or a deploy of the Worker. The sidecar then sees a reset by the peer without a close frame, for example `network_error` with `posix` 54 (`ECONNRESET`) or 96 (`ENODATA`), after a few minutes to about 45 minutes. The relay's own code closes the host socket only with a close frame, which the sidecar logs as `relay_closed`, for example 1000 `replaced`. The text `ping` every 20 silent seconds keeps the socket inside Cloudflare's idle timeout.

A reset ends the Noise sessions. The relay sends `mac_offline` to open phones and the sidecar reconnects.
A paired phone can wait five seconds for the host. Its first messages (about 1 KB, starting with 96 Noise bytes)
survive hibernation in the 2,048-byte socket attachment. The relay forwards them after `open` or sends `mac_offline` on timeout or overflow.
For pairing, the relay answers 503 while the Mac is offline and keeps the ticket. The phone retries automatically when it has a sealed setup.

The sidecar sends each stream to the backend's plain HTTP listener on `127.0.0.1:8961` as one HTTP request. It sets `X-Coconut-Peer` to the iPhone's static key in lowercase hex. The backend reads this header only on that listener.

The sidecar ends the session when a REQ_HEAD has a control character in its method, path, or a header. Such a character could add a header or a second request. A request body over 7 MB, or more than 32 MB of bodies in the sidecar at one time, gets the ERROR `too_large`. A backend that fails before the end of a response gets the ERROR `backend_down`, never END.

The sidecar writes `status.json` when its state changes, and once a minute. `status.json` also holds `reconnects`, the connected sockets after the first one since the sidecar started, and `last_disconnect`, the end of the last connected socket: `{at, cause, code, domain, reason, detail}`. `coconuts status` prints `last_disconnect` on the line `Last relay disconnect`.

### Connection events

The sidecar writes its connection events to `tunnel/events.log` as JSON lines. Each line has `at`, a UTC ISO 8601 time, and `event`. A private queue writes the lines, so slow disk I/O never blocks the tunnel. At about 256 KB the file becomes `events.log.1`, and the sidecar starts a new file. Both files have mode 0600.

| Event | Fields |
|---|---|
| `start` | `pid` |
| `connect_start` | `attempt`: the attempt number since the last connected socket |
| `connected` | `attempt`, `took_ms`, `reconnects` |
| `disconnected` | `cause`, `code`, `domain`, `reason`, `phase` (`connecting` or `connected`), `uptime_s` or `after_ms`, `channels` |
| `backoff` | `delay_ms` before the next attempt. A network change or a wake during a wait also adds its `cause`. |
| `channel_open` | `channel`, `auth` (`token`, `ticket` or `webhook`), `channels` |
| `channel_close` | `channel`, `by` (`relay` or `mac`), and for `mac` the `reason` (`handshake_failed`, `session_error`, or `seal_failed`) and the session `error`, for example `invalidRekey` or `decryptionFailed` |
| `channel_refused` | `channel`, `reason`: `limit` |
| `backend_unreachable` | `domain`, `code`, `reason`, `failures` since the last line. At most one line a minute. |
| `rotate_failed` | `errno` of the failed rename to `events.log.1`. The sidecar empties `events.log` to keep it bounded, and tries the rotation again at the next limit. |

The `cause` of a disconnect is one of these:

- `relay_closed`: the Worker closed the socket. `code` and `reason` come from its close frame, for example `1000` and `replaced` when another host socket takes the route.
- `network_error`: the network or TLS stack ended the socket. `domain` is `posix`, `dns`, `tls`, or a Foundation error domain, and `code` is the error code.
- `ping_timeout`: the relay sent nothing for 45 seconds.
- `wake`: the Mac woke from sleep.
- `network_changed`: the network status or the primary interface changed. `reason` names the new path, for example `satisfied en0`.
- `invalid_url`: the relay URL in `route.json` is not valid.

The log holds no tokens, keys, routes, ticket hashes, or payloads. The sidecar removes bearer tokens and strings of 22 or more key characters from each reason, and keeps at most 160 characters.

On connection the relay sends `ticket_limits` on channel 0 with `seconds` (86400) and `count` (64).
The sidecar sends `add_ticket` with the ticket hash and the remaining `ttl`. Extra tickets wait on the Mac.
Older relays hold eight tickets for ten minutes each. The sidecar renews them after five minutes while there is room.
At capacity the relay refuses renewals until each slot expires. The sidecar refills it then, up to the original deadline.
The app and member MCP client retry a refused pairing ticket once after a second to cover the gap.

If the sidecar cannot save the new key in `peers.json`, the phone gets the ERROR `backend_down` instead of the pairing answer, and must pair again. Without the saved key, the phone would lose the Mac at the next start of the sidecar.

The sidecar keeps its files in `<data>/tunnel`. Each file has mode 0600, and the folder has mode 0700.

| File | Content |
| --- | --- |
| `identity.key` | The Mac's Curve25519 private key |
| `route.json` | `{relay, route, host_token, mac_key}` |
| `peers.json` | The iPhone keys that paired through the tunnel, each with the hash of its relay client token |
| `revoked.json` | The hashes of the relay client tokens of removed phones. The sidecar asks the relay to remove each one at each connection |
| `tickets/<hash>.json` | `{psk, expires}` for one pairing link, until its use or expiry |
| `status.json` | `{state, relay, route, channels, connected_since, last_error, updated, pid}` |

## Pairing v2

`scripts/pairing.py` reads `tunnel/route.json` for a version 2 setup. Its `secret` is 32 random bytes.
Each invite step gets a separate secret, good once until the same Unix time `expires`, 24 hours from issue.
The JSON encodes `secret` and the Mac’s static public key `mac_key` in unpadded base64url.
In a version 3 link, `coconut://pair/<token>`, the token encodes the following bytes in unpadded lowercase base32 (RFC 4648).

| Bytes | Value |
| --- | --- |
| 1 | Link version, 3 |
| 32 | `route` |
| 32 | `mac_key` |
| 32 | `secret` |
| 4 | `expires`, big-endian |
| 2 | Length of `relay`, big-endian |
| Length of `relay` | `relay`, UTF-8 |
| The rest | `name`, UTF-8 |

The phone and Mac use HKDF-SHA256 with an empty salt and 32 bytes of output.

| Value | Input | Label |
| --- | --- | --- |
| Relay ticket | `secret` | `coconut pairing ticket`, as lowercase hex |
| Noise pre-shared key | `secret` | `coconut pairing psk` |
| Relay client token | Handshake hash of the pairing session | `coconut relay client`, as lowercase hex |

1. The service stores only the secret’s hash. `pairing.py` writes the ticket hash and pre-shared key to `tunnel/tickets`. The sidecar sends the ticket hash to the relay.
2. The phone connects with `Authorization: Ticket <ticket>` and an IKpsk2 handshake. The sidecar permits only `GET /health` and `POST /v1/pair` until pairing succeeds.
3. The phone posts `{code: secret, device_name}` to `/v1/pair`. Across the Mac the service allows 3 failures per minute, 12 per hour and 48 in 24 hours.
4. The service spends the secret and binds the device to `X-Coconut-Peer`, checked on every request. Before replying 200 the sidecar allows the client token on the relay and records the key in `peers.json`.
5. The phone reconnects with `Authorization: Bearer <client token>` and an IK handshake. Only the key bound to that token can connect.

Browsers send either authorization to `POST /v1/tunnels/<route>/client-ticket` for a single-use, 60-second socket ticket.
At `/v1/tunnels/<route>/client?ticket=<ticket>` the relay rechecks authorization and spends the pairing ticket.
Revoked tokens and spent pairing tickets fail even with a fresh socket ticket.

## Pairing code from the iPhone

**Send to my computer** and **Copy** put a one-time code in the URL fragment of `/setup#pair/<code>`.
The web host never receives it. The Mac uses the code to send a version 2 setup through the relay.

The code encodes 16 random bytes (128 bits) as 26 characters of unpadded lowercase base32. Both devices use the same HKDF parameters as above with the code bytes as input.

| Value | Label |
| --- | --- |
| Box ID | `coconut rendezvous id`, as lowercase hex |
| Box key | `coconut rendezvous key` |

Test vector: the code `aaaqeayeaudaocajbifqydiob4` is the bytes 0 to 15. Its box ID is `1d228ab884d178483a0e0e42db07204474f127216879f5b13ccca51c1a965173`, and its box key in hex is `f68c3bdb1899514c12a0964dd1ea608b89d66740c96cfa5f355beba30cc103d2`.

The iPhone also makes a 32-byte phone token, as lowercase hex. The relay checks the token and stores only its hash.

The Mac seals the version 2 JSON with ChaChaPoly, the box key and the 32-byte box ID as additional data.
The message to `relay/src/rendezvous.js` is `random nonce (12 bytes) | ciphertext | tag (16 bytes)`.

| Request | Who | Answer |
| --- | --- | --- |
| `PUT /v1/rendezvous/<id>`, `Authorization: Bearer <phone token>` | iPhone | 201 makes the box for 24 hours. 200 for the same token without extending it. 409 for another token or a deleted box. |
| `HEAD /v1/rendezvous/<id>/message` | Mac | Before setup, 204 if the box can accept a message, 404 if missing or expired, 409 if full. An older relay can return 405. |
| `POST /v1/rendezvous/<id>/message`, body: the sealed message | Mac | 204. 404 for a missing or expired box. 409 for a second message. 400 under 29 bytes, 413 over 4096 bytes. |
| `GET /v1/rendezvous/<id>?wait=<0 to 25>`, same token | iPhone | 200 with the message, 204 when no message comes within the wait, 404 for a missing or expired box, 401 for another token. |
| `DELETE /v1/rendezvous/<id>`, same token | iPhone | 204 erases the contents and reserves the ID until expiry. |

Successful PUT, GET, HEAD and POST replies carry the original Unix deadline in `X-Coconuts-Expires`.
An older relay omits it and drops the box after ten minutes. The Mac cannot tell how much time remains.
The phone keeps its code and token across restarts, collects the sealed setup and pairs when it opens.
Sharing again uses the same code until use or expiry.

Per IP per minute the relay allows 10 box creations, 30 phone reads or deletions, and 24 pairing attempts.
Checks, sends, ticket attempts and failed reads or deletions count as attempts. Attempts and creations share a cap of 300 per UTC day.
Keep the message private. A thief could supply another Mac’s setup. An invite can pair a device as the named
member. Use `coconuts member remove <member ID>` to revoke that member’s devices and outstanding links.

## App

`app/lib/tunnel.ts` handles encrypted requests. `app/lib/mac.ts` connects a paired device and handles
a lost connection. The app keeps pairing data in SecureStore on phones and local storage in a browser.
The background refresh uses the phone’s key after first unlock when the member has a Home Screen widget.
See [the app](app.md#home-screen-widgets).

## Backend listeners

The backend listens with plain HTTP on two loopback ports:

- `127.0.0.1:8960` for the tools on this Mac. A tool reads the service token from `<data>/gateway/bridge.json`.
- `127.0.0.1:8961` for the sidecar. Only this listener reads `X-Coconut-Peer`. The deploy checks `/health` here.
