# Relay transport

This is how the app talks to a Mac service that a company installed before that service was retired. A company now
lives on a server and the app reaches it over HTTPS with no tunnel ([architecture.md](architecture.md#the-server)). The
Mac end of the tunnel is no longer in this repository: an installed Mac keeps running its own, with no updates. The
app keeps its end (`app/lib/tunnel.ts`, `app/lib/mac.ts`) and the relay keeps forwarding, so its phones stay paired.

The iPhone and the Mac talk only through the Cloudflare relay. The relay forwards ciphertext. It sees route IDs, timing, and sizes, never content. The service of the Mac listens only on `127.0.0.1`, so the Mac needs no VPN and no open port.

For a [widget webhook](mcp.md#a-webhook-for-one-widget) of such a Mac, the hosted connector Worker uses
the private `WidgetData` service binding. Each POST opens one encrypted channel with fresh keys
over the Mac’s existing connection. The sidecar accepts only one `POST /v1/widget-data`
on that channel. The service verifies its secret on every write. The channel cannot pair
or use a member’s credentials. A disconnected Mac refuses the request immediately.

## Encryption

The Mac tunnel sidecar was Swift with CryptoKit only. The app speaks the same protocol in [TypeScript](../app/lib/tunnel.ts).

- **Pairing:** `Noise_IKpsk2_25519_ChaChaPoly_SHA256`. The pre-shared key comes from the one-time secret in the pairing link.
- **Normal sessions:** `Noise_IK_25519_ChaChaPoly_SHA256`.

The iPhone is always the initiator. It knows the Mac's static key from the pairing link, so only that Mac can finish the handshake.

The Mac learns the iPhone's static key from the first message. The service binds that key to the device during pairing.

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

The Mac end of the tunnel is a sidecar of the installed service. It registered a route with the relay, keeps one
WebSocket to it, and passes each stream to the service on `127.0.0.1` as one HTTP request with the phone's static key
in `X-Coconut-Peer`. It sends a text `ping` after 20 silent seconds, and ends a socket that stays silent for 45
seconds. Its code, with its connection events and status file, is in the history of this repository.

### Host socket resets

Cloudflare resets long-lived WebSockets from time to time. It restarts the servers of its network for releases, and a Durable Object restarts for a runtime update or a deploy of the Worker. The sidecar then sees a reset by the peer without a close frame, for example `network_error` with `posix` 54 (`ECONNRESET`) or 96 (`ENODATA`), after a few minutes to about 45 minutes. The relay's own code closes the host socket only with a close frame, which the sidecar logs as `relay_closed`, for example 1000 `replaced`. The text `ping` every 20 silent seconds keeps the socket inside Cloudflare's idle timeout.

A reset ends the Noise sessions. The relay sends `mac_offline` to open phones and the sidecar reconnects.
A paired phone can wait five seconds for the host. Its first messages (about 1 KB, starting with 96 Noise bytes)
survive hibernation in the 2,048-byte socket attachment. The relay forwards them after `open` or sends `mac_offline` on timeout or overflow.
For pairing, the relay answers 503 while the Mac is offline and keeps the ticket. The phone retries automatically when it has a sealed setup.

## Pairing v2

The Mac service reads its route for a version 2 setup. Its `secret` is 32 random bytes.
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

1. The service stores only the secret’s hash. It gives the ticket hash and pre-shared key to the sidecar, which sends the ticket hash to the relay.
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
member. On the Mac, `coconuts member remove <member ID>` of the installed command revokes that member’s devices and outstanding links.

## App

`app/lib/tunnel.ts` handles encrypted requests. `app/lib/mac.ts` connects a paired device and handles
a lost connection. The app keeps pairing data in SecureStore on phones and local storage in a browser.
The background refresh uses the phone’s key after first unlock when the member has a Home Screen widget.
See [the app](app.md#home-screen-widgets).
