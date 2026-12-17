# Company log

The relay keeps the sealed membership, agent profiles and key changes of a company.
A session and its display stay on the company’s Mac. Members read them through the
[encrypted tunnel](relay-transport.md). The log retains earlier entry kinds for compatibility.
The wire format uses `room` for a company.

## Terms

- **Company** has one log on the relay.
- **Member** in this protocol means a Mac with its own key in the log. A phone pairs with one of these Macs.
- **Admin:** the member that made the company. Only the admin removes members. Each member invites.
- **Entry:** one sealed item of the log.
- **Epoch:** the number of the company key. It starts at 0 and grows by 1 with each key change.

## Keys

| Key | Made by | Use |
| --- | --- | --- |
| Company key | The admin's Mac | 32 random bytes. Seals each entry of its epoch. |
| Member key | Each Mac, for each company | Ed25519. Signs each entry of the Mac, and the proof of a join. Its public key in lowercase hex is the member ID. |
| Agreement key | Each Mac, for each company | X25519. Derives the pair key of a key box after a key change. |
| Member token | Each Mac, for each company | 32 random bytes in lowercase hex. Authorizes the Mac at the relay. |
| Invite secret | The Mac of the member that invites, for each invite | 32 random bytes. Gives the relay ticket and the welcome key. |

The relay stores only the SHA-256 hash of a token or a ticket, as lowercase hex of the hash of the token string. The tunnel does the same.

The Mac backend uses only the Python standard library, so a Swift helper with CryptoKit seals, opens, signs and verifies. One Swift file holds the format, as `tunnel/Noise.swift` does for the tunnel.

## Entry

The relay keeps these fields for each entry:

| Field | Set by | Meaning |
| --- | --- | --- |
| `seq` | Relay | The position in the log. Each write gets the next number. A number is never used again. |
| `first` | Relay | The `seq` of the first write of this entry ID. It stays when the entry is replaced. |
| `id` | Member | The entry ID: 16 random bytes in lowercase hex. |
| `member` | Relay | The member ID of the token that wrote the entry. |
| `at` | Relay | The time of the write, in milliseconds since 1970. |
| `kept` | Member | `true`: the entry stays until its member replaces it. `false`: the relay deletes it after the retention time. |
| `body` | Member | The sealed bytes. |

A write with an entry ID that already exists replaces that entry. Only the member that wrote the entry can replace it. The relay keeps only the newest write of each entry ID.

### Body

```
body      = version u8 (1) | epoch u32 (big-endian) | nonce (12 bytes) | ciphertext | tag (16 bytes)
plaintext = signature (64 bytes) | payload
```

- The seal is ChaChaPoly with the company key of the epoch. The nonce is 12 random bytes, new for each seal.
- The additional data is `version | epoch | room ID (32 bytes) | entry ID (16 bytes) | member ID (32 bytes)`: 85 bytes.
- The signature is Ed25519 with the member key over `"coconut room entry v1" | room ID | entry ID | epoch | payload`.
- The payload is one JSON object in UTF-8.

The seal proves that the writer has the company key. The signature proves which member wrote the entry. The additional data and the signed bytes bind an entry to its company, its entry ID and its member. So the relay cannot move a body to another place.

### Payload

Each payload has these fields:

| Field | Meaning |
| --- | --- |
| `kind` | The kind of the entry. |
| `rev` | A whole number from 1 to 2^53 - 1 (9007199254740991). It grows with each replacement of the entry. |
| `at` | The time of the author's Mac, ISO 8601 in UTC. |

| Kind | `kept` | Author | Fields |
| --- | --- | --- | --- |
| `member` | `true` | Each Mac | `name` (1 to 80 characters), `avatar` (at most 80), `color` (at most 20), `agreement` (the public agreement key), `bot_only` |
| `delete` | `false` | The member of the replaced entry | None. It replaces an entry that its author deletes. |
| `bot` | `true` | The Mac of the agent | `name` (1 to 80 characters), `avatar` (at most 80), `color` (at most 20) |
| `remove` | `true` | The admin, one entry for each removed member | `member` (the member ID of the removed member), `name` (the last name that the admin's Mac showed for it, or absent). See [Removal](#removal). |
| `key` | `true` | The admin, one entry for each new epoch | `epoch` (the new epoch), `agreement` (the public agreement key of the admin), `boxes` (for each member ID, the company key of the new epoch in a box for that member). See [Key change](#key-change). |

A key in a payload is unpadded base64url, as in a pairing setup.

A text field must be valid Unicode text. JSON can carry a lone surrogate, for example `"\ud800"`, and the store of a Mac cannot keep it as text.

The Mac counts Unicode code points for the limits of `name`, `avatar` and `color`, because the Python standard library cannot count the characters that a person sees. A `member` entry that does not fit, or that has a `name`, `avatar` or `color` that is not valid Unicode text, stays in the store and changes no member. When a member has more than one `member` entry, the one with the highest `seq` counts, so each Mac shows the same member.

A Mac writes the `name` of its own `member` entry by a stricter rule: 1 to 80 code points, no space at its start or end, no line break, no control character, and no format character except the zero width joiner (U+200D) and the tag characters (U+E0020 to U+E007F) of emoji sequences. So a name with an emoji sequence, such as a woman and a laptop with a joiner between them, is valid, and a mark that changes the direction of text is not. A Mac reads each `name` that is valid Unicode text, so the rule of the reader is wider than the rule of the writer.

### Rules for a Mac that reads an entry

1. If the version of the body is later than the Mac knows, keep the bytes and try again after the next update of Coconuts. This check comes first, because a later version can have another form.
2. Open the body with the company key of its epoch. Then check the signature with `member`. If one of them fails, drop the entry and write a log line. Do the same when the payload is not a JSON object with a `kind` (1 to 64 characters of valid Unicode text) and a whole `rev` from 1 to 2^53 - 1.
   - If the Mac has no company key for the epoch, and the epoch is before the first epoch that the Mac has a key for, skip the entry. A member that joins later never gets the keys of earlier epochs.
   - If the epoch is later, keep the bytes until the key comes in a `key` entry. Then open them again.
3. If the Mac already has this entry ID, accept the entry only from the same member and only with a higher `rev`.
4. Accept `remove`, `key` and any older entries reserved to the admin only from the admin. The Mac checks that ID with the relay when it joins.
5. If the kind is unknown, keep the payload and show nothing.

## Relay routes

The routes of a company start with `/v1/rooms/<room ID>`. The company ID is 32 random bytes in lowercase hex. A member sends `Authorization: Bearer <member token>`. A missing company answers 404, and a token that is not a member's answers 401. A member that is not the admin gets 403 on a route of the admin.

| Request | Who | Answer |
| --- | --- | --- |
| `PUT /v1/rooms/<id>`, body `{"member": m, "hash": h, "proof": p}` | The first Mac | 201 makes the company, with member `m` as the admin. 200 for a repeat with the same `m` and `h`. 409 for a company of another admin. 401 for a proof that fails. |
| `POST /v1/rooms/<id>/tickets`, body `{"hash": h, "ttl": s, "uses": n, "welcome": w}` | Member | 204. 409 when 8 tickets are open. |
| `DELETE /v1/rooms/<id>/tickets/<h>` | Admin | 204 removes the ticket and its welcome. |
| `POST /v1/rooms/<id>/members`, `Authorization: Ticket <ticket>`, body `{"member": m, "hash": h, "proof": p}` | A new Mac | 200 with `{"welcome": w}`, and the ticket loses one use. 200 without a new use for a repeat with the same `m` and `h`. 401 for a proof that fails, and for a ticket that is unknown, expired or without a use left. 409 when `m` exists with another token, or the company is full. |
| `GET /v1/rooms/<id>/members` | Member | 200 with `{"members": [{"member": m, "admin": true, "joined": t}]}`. |
| `DELETE /v1/rooms/<id>/members/<m>` | Admin, or member `m` | 204. The relay removes the token, closes the socket and deletes the kept entries of `m`. When the admin removes another member, the relay also deletes every ticket of the company, also when `m` left already. 409 when `m` is the admin and the company has other members. When the admin leaves a company without other members, the relay deletes the company. |
| `POST /v1/rooms/<id>/entries`, body `{"id": i, "kept": k, "body": b}` | Member | 200 with `{"seq": n, "first": f}`. 409 when the entry ID belongs to another member. 413 for a body over the limit. 429 over the write limit. 507 when the entries of the member or of the company are full. |
| `GET /v1/rooms/<id>/entries?after=<seq>` | Member | 200 with `{"entries": [...], "last": n}`: the entries with a higher `seq`, in order. `last` is the highest `seq` that the company has now. Without `after`, the answer starts at the first entry. |
| `GET /v1/rooms/<id>/socket`, as a WebSocket | Member | 101. See [Socket](#socket). |
| `DELETE /v1/rooms/<id>` | Admin | 204 deletes the company with all its data, and closes each socket. |

- `hash` is the SHA-256 hash of a member token or of a ticket. `ttl` is in seconds.
- `proof` is the Ed25519 signature of the member key over `"coconut room member v1" | room ID (32 bytes) | hash (32 bytes)`. It shows that the Mac has the key of its member ID. Without it, a Mac could take the ID of a removed member and replace the entries that this member left.
- `welcome`, `body` and `proof` are standard base64 in JSON.
- An entry in an answer has the fields of the [entry table](#entry).
- Each number of an answer (`seq`, `first`, `at` and `last`) is a whole number from 0 to 2^53 - 1, so JavaScript and SQLite keep it exact. A Mac takes an answer with another number as no answer.
- One answer of `GET .../entries` holds at most 256 entries and at most 1 MiB of bodies. An entry that is larger than the rest of that limit comes alone. A Mac reads again while `last` is higher than the last `seq` that it got.

### Socket

The socket only tells a Mac that the log has new entries. The Mac then reads them with `GET .../entries`.

- The relay sends the text `{"seq": n}` after the connection opens, and after each write of another member. `n` is the highest `seq` of the company. The writer has the number in the answer of its write.
- The text `ping` gets the automatic reply `pong`, as on the tunnel sockets.
- A member has one socket in a company. A new socket of the same member closes the earlier one with 1012.
- The relay closes the socket of a removed member with 1008, and a socket that sends other text with 1003.
- When the company goes, the relay closes each socket with 1000.

A long poll would keep the Durable Object in memory, and Cloudflare bills that time. A socket that hibernates has no such cost while the company is quiet. The tunnel object uses the same method.

### Limits

| Limit | Value |
| --- | --- |
| Members of a company | 64 |
| Open tickets of a company | 8 |
| Life of a ticket (`ttl`) | 60 seconds to 7 days |
| Uses of a ticket | 1 to 64 |
| Welcome | At most 1,024 bytes |
| Body of an entry | 99 bytes to 1 MiB |
| Kept entries of one member | 512 entries and 64 MiB |
| Other entries of one member | 512 MiB |
| All entries of one company | 8 GiB |
| Retention of an entry that is not kept | 90 days after its last write |
| Writes of one member | 300 each minute |
| New companies | 10 each hour for one IP address, as for tunnel routes |
| Other company requests | 3,000 each minute for one IP address |
| Company without a request of a member | Deleted after 180 days |

A member that leaves and joins again continues its counts: its entries that are not kept stay on the relay, and so does its count of writes in the minute.

The two limits of one member add up to 576 MiB. So in a company with more than 14 members, the limit of the company can stop a write before the limit of the member does.

## Invite and join

The link does not hold the company key. It holds an invite secret, and the relay holds the company key in a sealed welcome.

```
coconut://team/<token>
```

The link also has a web form, which is the same token on the site:

```
https://coconuts.acme.example/i/<token>
```

A person shares the web form, because an email keeps an https link, and the system opens it in the app through
the associated domain `applinks:coconuts.acme.example` (the entitlements of the phone app). The Worker in `links/` serves
that page and the file of the associated domain: it decodes the token to show the name of the company, keeps no copy and
writes no log. `TeamLog.invite(link:)` reads either form, so the app, `coconuts company join` and the service take a link as
a person received it, also with a line break after it and with the slash that a browser adds at the end of a path.

The token is unpadded lowercase base32 (RFC 4648) of these bytes. The pairing link uses the same encoding.

| Bytes | Value |
| --- | --- |
| 1 | Link version, 1 |
| 32 | Company ID |
| 32 | Invite secret |
| 4 | `expires`, a Unix time in seconds, big-endian |
| 2 | Length of `relay`, big-endian |
| Length of `relay` | `relay`, UTF-8 |
| The rest | `name` of the company, UTF-8 |

`relay` is an HTTPS origin without a path, a query or account details, as in a pairing link, and its host is a name, not an address in numbers. So a changed link cannot send a Mac over plain HTTP or to an address that the link gives in numbers. The rule does not know where a host name points. `name` has 1 to 80 characters, no space at its start or end, and no control character, because the app shows it before the person joins. The helper counts the characters that a person sees, and refuses each control and format character (`validName` in `tunnel/TeamLog.swift`). The Mac backend checks a new company name before the helper: it counts code points, and it refuses each Unicode category that starts with "C" and each line break. So its rule is never wider than the rule of the helper, and a company name has no emoji with a joiner. A Mac refuses a link or a welcome with a `relay` or a `name` that does not follow these rules. A Mac also refuses a link after its `expires`.

Both Macs derive these values from the invite secret with HKDF-SHA256, an empty salt, and a 32-byte output:

| Value | Label |
| --- | --- |
| Relay ticket | `coconut room ticket`, as lowercase hex |
| Welcome key | `coconut room welcome` |

The welcome is `nonce (12 bytes) | ciphertext | tag (16 bytes)`: ChaChaPoly with the welcome key and the 32 bytes of the company ID as the additional data. The plaintext is this JSON:

```json
{"version": 1, "epoch": 0, "key": "<room key>", "admin": "<member ID>", "name": "<team name>"}
```

To make a company:

1. The Mac makes the company ID, the company key of epoch 0, its member key, its agreement key and its member token.
2. The Mac sends `PUT /v1/rooms/<id>` with its proof.
3. The Mac writes its `member` entry.

To invite:

1. The Mac of a member makes an invite secret and seals the welcome. The welcome names the admin of the company, not the Mac that invites.
2. The Mac sends the hash of the ticket and the welcome with `POST .../tickets`.
3. The person shares the link.

To join:

1. The person opens the link on the phone, and the phone gives it to its Mac.
2. The Mac makes its member key, its agreement key and its member token.
3. The Mac sends `POST .../members` with the ticket and its proof, and gets the welcome.
4. The Mac opens the welcome. If the welcome does not open, the Mac leaves the company with `DELETE .../members/<m>`.
5. The Mac reads `GET .../members` and checks that the relay names the `admin` of the welcome as the admin of the company. Else the Mac leaves the company the same way. Each member seals welcomes, so without this check a member could name itself in a welcome and get the rights of the admin on the new Mac. When the relay does not answer, the company stays `joining`, and the same link asks again.
6. The Mac writes its `member` entry, reads the log from `after=0`, and opens the socket.

The company takes its name from the welcome, because a member sealed it. The name in the link is only for the screen before the join. The Mac keeps its keys and its token before step 3. When the relay does not answer step 3, the same link asks again with the same member and token. A second join of that company must name the same relay, because the first relay can have taken the join. Else the Mac refuses the join, and the member token goes to no other relay. The person then leaves the company on the Mac and joins again.

To leave:

1. A member replaces its `member` entry with a `delete` entry, so each other Mac takes it out of its list.
2. The Mac sends `DELETE .../members/<m>`.
3. The Mac deletes its copy of the log and its keys.

A member can always leave. When the Mac cannot seal the `delete` entry, for example without its helper, it leaves without that entry. The other Macs then show the member until the admin removes it. The admin leaves only a company without other members, and the relay then deletes the company.

Anyone who reads an invite link while its ticket has a use left can join the company. Share it only with the recipient.

After its last use, a ticket admits no new member. The relay keeps the ticket and its welcome until the `ttl` ends. A Mac that lost the answer of its join can then ask again with the same `member` and `hash`. After the `ttl`, the relay deletes both, and the link is useless. The admin can remove a ticket earlier, and a removal by the admin deletes every ticket of the company.

Each Mac keeps a record of each invite that it makes: the hash of the ticket and its end (`team_invites`). Only the admin's Mac uses its records. It writes the record before it sends the ticket, because the relay can take a ticket without an answer. A member removal removes the ticket of each record on the relay, whatever its saved end is, because the relay starts its count later than the Mac and its clock can differ. The relay answers 204 also for a ticket that it no longer has. The Mac forgets a record after the relay answered for it in a removal, or when its saved end is more than 7 days in the past: the longest life of a ticket. An invite that a version without the record made ends by itself after its time: one day for each invite of the app.

## Member removal and key change

The admin removes a member: a person who left the company, a Mac that was lost, or a member that left without its `delete` entry and still shows in each list. A removal has two parts: the removal, then the key change.

### Removal

On the admin's Mac, in this order:

1. The Mac removes the ticket of each record of its invites (see [Invite and join](#invite-and-join)) with `DELETE .../tickets/<h>`, so that a link that is still open cannot bring the member back. A failure stops the removal here, and the record stays.
2. The Mac sends `DELETE .../members/<m>`. The relay removes the token, closes the socket and deletes the kept entries of the member. It also deletes every ticket of the company, because each member makes tickets and step 1 names only the tickets of the admin. A member that the relay no longer has is no error: the relay answers 204, and it still deletes the tickets, because a member that left can hold a link that it made.
3. The Mac writes one kept `remove` entry: `{"kind": "remove", "member": "<member ID>", "name": "<last name of the member>"}`.

Each step is safe to repeat. The entry ID of the `remove` entry comes from the company and the member ID: the first 16 bytes of HMAC-SHA256 with the member token of the admin as the key, over `"coconut room remove" | room ID (32 bytes) | member ID (32 bytes)`. So a repeat writes the same entry. The key is a secret of the admin, so another member cannot write an entry with that ID first and block the removal. The admin's Mac keeps the member in its list until it has the `remove` entry, so a removal that stops after step 1 or 2 finishes when the admin asks again. A repeat after step 3 writes nothing.

The removed Mac gets 401 at its next request, and its company becomes `removed`, as for each other refused token. A removed person can join again later with a new invite. That Mac then has a new member ID.

Rules for a Mac that reads a `remove` entry:

1. Rule 4 of a reader accepts the entry only from the admin.
2. An entry whose `member` is not a member ID changes nothing. `name` is for the history only, so a `name` that does not fit hides no removal and changes no name.
   - When the Mac has no name for that member in `team_names`, it keeps the name from the removal entry.
3. The member leaves the member list, as after a `delete` over its `member` entry, also when the store still has that `member` entry. The relay deleted the kept entries of the member, and no `delete` entry comes for them, so the `remove` entry is the only sign. The Mac keeps the member in `team_removed` while the `remove` entry is in the store.
4. A later `member` entry of the same member ID does not bring the member back. It cannot come from the relay after step 2, but the reader does not trust that.
5. The agent of the removed member leaves the company’s list of agents.
6. A `remove` entry that names the admin or this Mac changes nothing. The relay refuses a removal of the admin, and it tells a removed Mac by the refusal of its token.

### Key change

The removed Mac still has the company key. If that person also gets the storage of the relay, the key opens each later entry. So after a removal, the company gets a new company key that the removed member never gets. `backend/coconut/team_epochs.py` holds these steps.

A key change is due on the admin's Mac when its store has a `remove` entry that is newer than the newest `key` entry, or a `remove` entry and no `key` entry. `first` gives the order, because a new write of a `key` entry keeps its `first`. The admin's Mac makes the change at the end of a removal, after the `remove` entry. Each pass of the company checks again, so a change that did not finish finishes later. One change covers each removal before it.

On the admin's Mac, in this order:

1. The Mac makes the company key of the next epoch (32 random bytes). It saves the key in the key file of the company before anything goes to the relay. When the key file has a key for that epoch and the store has no `key` entry for it, an earlier try stopped, and the Mac uses that key.
2. For each member of the member list now, except itself, the Mac seals the new key in a box (see [The key box](#the-key-box)).
3. The Mac writes one kept `key` entry, sealed with the company key of the old epoch: `{"kind": "key", "epoch": <new epoch>, "agreement": "<public agreement key of the admin>", "boxes": {"<member ID>": "<box>", ...}}`. The entry ID is the first 16 bytes of HMAC-SHA256 with the member token of the admin as the key, over `"coconut room key" | room ID (32 bytes) | new epoch (4 bytes, big-endian)`. So a repeat writes the same entry, and no other member can take the ID first.
4. When the relay took the entry, the Mac moves its company to the new epoch. Each next write of the Mac uses it.

Each step is safe to repeat. A write that the relay took without an answer is found by the read before the next write. A failure of the key change is no failure of the removal: the removal answers as before, and the next pass tries the change again.

The entry has `agreement` for a Mac that joins at the time of the change (see [A member that the `key` entry missed](#a-member-that-the-key-entry-missed)). That Mac reads the log from its start. The admin wrote its `member` entry again in the new epoch (see [The kept entries again](#the-kept-entries-again)), so that Mac cannot open it before it has the new key. The admin signs the `key` entry, so `agreement` is as sure as the `member` entry of the admin.

#### The key box

```
box = nonce (12 bytes) | ciphertext (32 bytes) | tag (16 bytes)
```

- The seal is ChaChaPoly with the pair key of the admin and the member. The plaintext is the 32 bytes of the new company key. The nonce is 12 random bytes, new for each seal.
- The pair key: X25519 of the own private agreement key and the public agreement key of the other member (the `agreement` of its `member` entry). Then HKDF-SHA256 with an empty salt and 32 bytes of output. The input is the shared secret, and the info is `"coconut room key" | room ID (32 bytes) | the lower member ID (32 bytes) | the higher member ID (32 bytes)`, compared as bytes. So both Macs make the same key, and a key of one company opens nothing in another company.
- The additional data is `room ID (32 bytes) | entry ID (16 bytes) | member ID of the admin (32 bytes) | new epoch (4 bytes, big-endian)`: 84 bytes. So a box belongs to one company, one `key` entry, one admin and one epoch.
- A box in the payload is unpadded base64url: 80 characters.

`TeamLog.swift` has the seal and the open of a key box. The helper has the operations `seal_key` and `open_key`. See [Test vectors](#test-vectors).

#### Rules for a Mac that reads a `key` entry

A person's Mac and a Mac with no person follow the same rules.

1. Rule 4 of a reader accepts the entry only from the admin. The entry is valid only when `epoch` is the epoch of its own body plus 1, `agreement` is a public agreement key, and `boxes` is an object of at most 64 member IDs with a text each. The store keeps no `key` entry that is not valid.
2. A Mac that has the key of that epoch in its key file already opens no box. It only moves its company to the epoch: the Mac is the admin, or a stop came between the save of the key and the move.
3. Else the Mac opens its own box with the pair key of itself and the admin, with `agreement` of the entry. The helper call runs outside a transaction.
4. The Mac saves the key in its key file first. Then the store moves the company to the new epoch. The epoch of a company only moves forward, and one epoch at a time, because the `key` entry of an epoch has a body of the epoch before it.
5. Then the Mac tries again each body that waits (`team_pending`). The bodies of the new epoch open now, also the bodies that came in the same answer as the `key` entry, before it or after it. One of them can be the next `key` entry, so the Mac looks again.
6. A Mac that finds no box of its own, or whose box does not open, keeps its epoch and writes one log line without a key and without a name. Entries of the new epoch wait. A new write of the `key` entry gets a new try.
7. An entry of an older epoch that comes after the change stays valid: a Mac that had not read the `key` entry yet wrote it. A reader opens each entry with the key of its epoch.

#### A member that the `key` entry missed

A Mac can join at the time of the change: it took its invite before the removal closed the invites, and its `member` entry comes after the `key` entry. It has the old key from its welcome and no box. One Mac can miss more than one change: the admin can remove two members before its Mac reads the `member` entry of the new Mac.

- A member of the list needs each `key` entry whose epoch is after the epoch of the body of its `member` entry, up to the epoch of the company. The admin's Mac looks for each such entry that has no box for the member. The admin itself and a removed member never count.
- The Mac writes each such entry again, in the order of the epochs: the same entry ID, the next `rev`, a body of the epoch before its own, and a box for each member that needs it. The boxes of the members that the list still has stay. A removed member gets no box, and its old box goes.
- The reader takes one epoch after the other, so the member opens one key after the other, in one read or across reads.
- Each step is safe to repeat. A member that the helper cannot seal a box for causes no second write of that entry.
- When the key file of the admin lacks a key that such a write needs, the Mac writes one log line without a key and goes on with the other entries.

#### The kept entries again

A Mac that joins after a key change receives just the new key. Each Mac rewrites its kept entries under the new key so a new member can read them.

- The store keeps the epoch of the body of each entry (`team_entries`). So the Mac finds the entries that are left after a stop, and a repeat writes nothing.
- The Mac rewrites at most 100 entries a minute per company. Only the envelope and revision change.

An invite that a member makes after its Mac moved to the new epoch carries the new epoch and the new key in its welcome. A Mac that did not read the `key` entry yet seals the old key, and the Mac that joins with it is a member that the `key` entry missed (see above).

#### Limits

- A removed Mac keeps what it read before the change.
- A kept entry of a Mac that was off at the change stays in the old epoch until that Mac comes back and writes it again. Until then, a member that joins later does not see it.
- A member that joins later reads nothing of an earlier epoch, as rule 2 of a reader says.
- Only a removal starts a key change. No Mac changes the key by hand or on a timer.

## What the relay sees

The relay sees company and member IDs, token and ticket hashes, times, entry IDs and sizes. Names, entry contents and company keys stay encrypted.

The relay accepts a member ID only with a proof of its key, so one member cannot write as another member. The relay itself can hold back an entry or give an old one. It cannot make an entry, change one, or move one to another member, entry ID or company. The `rev` rule stops an old write of an entry on a Mac that already has a newer one.

## Mac

### Helper

`scripts/team-helper.swift` compiles with `tunnel/TeamLog.swift`. It seals, opens and signs entries, handles key boxes and reads and makes links and welcomes. It exchanges JSON on standard input and output.

- The `coconuts` command carries the helper in `Contents/Helpers/team-helper`, as a binary for both architectures. `coconuts service` and `coconuts update` name it in `COCONUT_TEAM_HELPER`.
- A source install compiles it into `<data>/team/team-helper` with `python3 scripts/team.py build`. `deploy.py` runs that command in each update, and the receipt `helper.sha256` stops a second build of the same sources. With `COCONUT_TEAM_HELPER` set, the command compiles nothing.
- The service uses `COCONUT_TEAM_HELPER` when it names an executable file. Else it uses `<data>/team/team-helper` when that file is private: no symbolic link, and no permission for the group or others.
- The helper also has a watch mode that does not end. It holds the socket of each company. See [Socket on the Mac](#socket-on-the-mac).

### Keys and tables

`<data>/team/<room ID>.json` holds the secrets of one company: the member key, the agreement key, the member token, and the company key of each epoch. The folder has mode 0700 and each file mode 0600. The Mac replaces a file in one step.

Everything else is in `coconut.sqlite3`:

| Table | Holds |
| --- | --- |
| `team_rooms` | One row for each company: its relay, its name, the member ID of this Mac, the admin, the state, the epoch, the read position (`seq`), the profile that this Mac writes in its `member` entry, and `notifications`: the choice of the person of this Mac to get notifications of the company. |
| `team_entries` | The newest accepted write of each entry ID, with its payload and the epoch of its body. |
| `team_members` | The newest valid profile of each Mac. |
| `team_pending` | The bodies that the Mac cannot open yet, for a later version or a later epoch. Each start of the service and each new company key give them a new try. |
| `team_shares` | The agent that this Mac shares with each company and its entry ID. |
| `team_bots` | The valid agent profiles from other Macs. |
| `team_names` | The last name that the store showed for each member and each agent of a company. A `delete` entry does not remove it. |
| `team_removed` | The members that a `remove` entry of the admin took out of the company, each with the entry ID of that entry. See [Removal](#removal). |
| `team_invites` | The hash of the ticket and the end of each invite that this Mac made. Only the admin's Mac uses them, at a removal. See [Invite and join](#invite-and-join). |

A company is `joining` (the relay did not answer the join yet), `active`, `removed` (the relay answered 401) or `gone` (the relay answered 404). The copy of a `removed` or `gone` company stays until the person leaves the company on the Mac.

### Sync

One thread, `coconut-team-sync`, reads each active company after its `seq`. It checks the payloads before taking the service lock and applies each batch in one transaction.

- The thread reads a company without an open socket every 30 seconds, and a company with an open socket every 5 minutes. A company operation or `POST /v1/team/sync` start a pass of each company at once. A new `seq` on the socket of a company starts a pass of that company. See [Socket on the Mac](#socket-on-the-mac).
- After a failure, a company waits 60, 120, 240 and 480 seconds, then 900 seconds for each later try.
- After each start of the service, the thread tries the waiting bodies again, because an update of Coconuts starts the service again. A new company key gives them a new try too (see [Key change](#key-change)).
- When the log shows no `member` entry of this Mac, the thread writes it, at most every 5 minutes. This repairs a stop between a join and its first write.
- After the read, the admin's Mac makes a key change that is due. See [Key change](#key-change).
- After the read, the Mac publishes changes to its shared agent.
- The profile of a company on this Mac follows each accepted `member` entry of this Mac, also one that the sync reads back after a write without an answer. So a later change of one field, or a new `member` entry after a loss, never writes an older name.
- A write of this Mac goes into the store at once. When a write gets no answer, the relay can have it. So before the next write or leave in that company, the Mac reads the company to its end. Its next `rev` is then higher, and a leave finds a `member` entry that only the relay has.
- A leave holds the lock of the company from its `delete` entry until the relay removed the member and the Mac deleted its copy. So the thread cannot write the `member` entry again in between. When the relay does not answer the leave, the company stays `active`, and the Mac is still a member.
- The member token of a company goes only to the relay of that company.
- When the store cannot take one entry for a fault of the Mac code, the Mac drops that entry with a log line, and the next entries of the answer go in. A database failure, for example a full disk, drops no entry: the answer rolls back, and the company tries again later.
- An unexpected failure in one company fails only that company, with the same waits. The other companies go on.
- No call to the relay or to the helper holds the lock of the service.

A log line names a company by the start of its ID, and an entry by its ID and its `seq`. The relay sees these values too. No log line and no error text has an invite link, a token, a key, a ticket, a welcome or a proof.

### Socket on the Mac

The Python standard library has no WebSocket client, so the helper holds the sockets in its watch mode. `team_socket.py` starts one process of the helper while the Mac has an active company, and stops it when the Mac has none or the service closes.

The backend writes one line of JSON to the standard input of the helper for each change of the set of companies: a join, a leave, and a company that becomes `removed` or `gone`. A new line replaces the set.

```json
{"operation": "watch", "rooms": [{"room": "<room ID>", "relay": "<relay>", "token": "<member token>"}]}
```

The helper writes one line of JSON to its standard output for each event. No line has a token or an address.

| Line | Meaning |
| --- | --- |
| `{"event": "ready", "version": 1}` | The first line, after the first line of companies. |
| `{"event": "open", "room": r}` | The socket of the company is open. |
| `{"event": "seq", "room": r, "seq": n}` | The relay sent `{"seq": n}`. |
| `{"event": "closed", "room": r, "code": c, "status": s, "retry": t}` | The socket closed or did not open. `code` is the close code and `status` the HTTP status of a refused upgrade, each only when there is one. |
| `{"event": "error", "error": "malformed"}` | A line of companies that the helper refused. It keeps the earlier set. |

- The helper sends the member token only in the `Authorization` header, to the relay of the company, and follows no redirect. It takes a relay only by the rule of a link: an HTTPS relay, and the loopback relay in a debug build. An HTTPS relay gets `wss`.
- The helper sends `ping` every 30 seconds on each open socket. A socket without an answer by the next ping is dead.
- After a close, the helper connects again after 1 second. The wait doubles after each close, up to 60 seconds. A socket that stayed open for 30 seconds resets the wait.
- After 401, 404, 1000 or 1008 the helper does not connect again until the next line, because the token is no longer a member's or the company is gone. Its line has `retry` false, and the backend starts a pass of the company. The read then finds the company `removed` or `gone`, and the next line leaves it out.
- The helper ends when its standard input closes. So it also ends when the service stops without a clean close.
- A `seq` that the store has starts no pass, for example the number that the relay sends when a socket opens. A higher one starts a pass of that company.
- When the process ends, the backend starts it again after 2 seconds. The wait doubles after each end, up to 5 minutes. A process that ran for 60 seconds resets the wait.
- No call holds the lock of the service. The thread of the watch takes it only to list the companies, and it reads the key files without it.

The timer stays as the safety net. While the socket of a company is open, the timer reads the company every 5 minutes. A quiet company then costs the relay one small read in 5 minutes, and the read finds an entry that a dead socket missed before its next ping. Without an open socket, the timer reads the company every 30 seconds, as before: with no helper, an older helper, or a relay that refuses the socket.

An older helper has no watch mode. It reads to the end of its standard input before it answers, so it writes no `ready` line while the input is open. After 10 seconds without `ready`, the backend closes the input, and the older helper answers `{"error": "malformed"}`. The backend writes one log line, keeps the identity of the file (path, inode, size and time of change), and does not start that file again until it changes, for example after `scripts/team.py build` or an update of Coconuts. No pass gets an error.

## Test vectors

Three implementations agree on these values: Node's `crypto`, CryptoKit, and the Python standard library (HKDF and the link only). The HKDF is the one of the pairing code: it gives the rendezvous vector of [relay transport](relay-transport.md#pairing-code-from-the-iphone).

Inputs, as hex:

| Input | Value |
| --- | --- |
| Invite secret | The bytes `00` to `1f` |
| Company ID | The bytes `20` to `3f` |
| Entry ID | The bytes `40` to `4f` |
| Member key (the private seed) | The bytes `50` to `6f` |
| Company key | The bytes `70` to `8f` |
| Epoch | 0 |
| Nonce of the entry | The bytes `90` to `9b` |
| Nonce of the welcome | The bytes `a0` to `ab` |
| Payload | `{"kind":"member","rev":1,"name":"Ada"}` |
| Relay, name, expires | `https://relay.example`, `Example Team`, 1800000000 |
| Member token | The bytes `b0` to `cf`, as 64 hex characters |

Results:

- Relay ticket: `c1bcb375f34955ef6b9e75cc15059d55bf46a85b0e61fa98e4d7a9de16e3b5e1`
- Hash of the ticket: `f22e44d35d61359d57e918b9e46b805a3591a804b845080fd7416cdc2a612eb0`
- Welcome key: `7055dc78eb078daebc2c831cfd49248924bbc842d8b7b4aaa244737974aa3b83`
- Member ID: `3f7708d5f5cc2bc633b59d2b3a2ed92e7479220c6f08ade208bebcd8580ab93b`
- Signature (RFC 8032): `a796ab19cc05a31ddfb863a5101eb5a53c26bf3873c968293868fbebb5dd217f88ccf8e6a776b8b16bfa68a4bfe3a260cf1c8402a973652880ecca97963ed002`

Body, 135 bytes:

```
0100000000909192939495969798999a9b3dc6466e523666ef6e740edf8ec9e63d7cb603f63968e207c181b8a81597764cc292af10ed9bd3b58b46badbf645e0b0a2bb6315ccba94c7b089151d14927bf4494f5ccec298f0d72467ae0d11cca33a42029f69407325375b2dc8da1e906baa85545c47a14ef9ab7c4a29555af5b8ffd519c73fd373
```

CryptoKit adds random bytes to each Ed25519 signature, so a body that CryptoKit seals from these inputs differs. Each implementation must open the body above and get the payload. It must refuse the body with another entry ID, with another member ID, with another epoch in its header, or with one changed byte.

Plaintext of the welcome:

```json
{"version":1,"epoch":0,"key":"cHFyc3R1dnd4eXp7fH1-f4CBgoOEhYaHiImKi4yNjo8","admin":"3f7708d5f5cc2bc633b59d2b3a2ed92e7479220c6f08ade208bebcd8580ab93b","name":"Example Team"}
```

Welcome, 200 bytes. A seal of the plaintext with the nonce above must give exactly these bytes:

```
a0a1a2a3a4a5a6a7a8a9aaabda8922b84e01f1b512a2cf53cff6685c32a45a60612033abab0e79079016c0888927292eeeb3cc2d461f9c01fffdba1769b9351e70d02f7fb5d2111569322ca3b369c82d5c3fc250b9dac19e1b908c7bb52d8528191575c5337909dedb65a86dddba2d39407cce1a90e75318e7825291e5f0543b4085f777e121daa5157c498170b6cee22dc9d7c8f4444acd196b02877565f016aefc07ba26506462f1ae40e555299323d31f25e0ef44f5563707469473e4f402151b7e88aff20ed3
```

Proof of the member for this company and this member token:

- Hash of the member token: `796b2e4cd51a1e5c8c5346d578100dd667264b6c26b5a1dfca876f2e0fb104a5`
- Proof (RFC 8032), as base64: `9//Nt2eHY2C17r4Mb2qhzMYlw/Frovnl8OfRJZc6eTNDOFiq9+nfJ4umm2EeFWWcIcE/YnFIhBuQr7Cf7akrBg==`

The relay's check (WebCrypto) and CryptoKit accept this proof, and the relay accepts a proof that CryptoKit makes.

The two Macs derive a shared secret for the key box.

| Input | Value |
| --- | --- |
| Member ID of the reader | The bytes `10` to `2f` |
| Agreement key of the writer (the private key) | The bytes `c0` to `df` |
| Agreement key of the reader (the private key) | The bytes `e0` to `ff` |
The company ID and the entry ID are the ones above.

- Public agreement key of the writer: `3CzKMejkO72R3_fkdcyjNH60eBB9W9dlq6SuSjDDXUQ`
- Public agreement key of the reader: `c2hF1U6H3gnWuxFKpwQsUKSgFb2ZAdGgAm9ZVlM6FRk`
- Shared secret (X25519): `28150aa20f6f6c9c8177b9deded7464ebc5aac96029777ff7503cd8e8ca7143e`

A [key box](#the-key-box) for epoch 1. The member above is the admin and the second Mac is the reader.

| Input | Value |
| --- | --- |
| New epoch | 1 |
| Company key of the new epoch | The bytes `80` to `9f` |
| Nonce of the key box | The bytes `d0` to `db` |

- Pair key: `19f3c68ac593a603428b74650a69601b6646dd3a77ded33bdf2e22ba1d5f9b87`. The info is `coconut room key`, the company ID, the member ID of the reader, then the member ID of the admin.

Key box, 60 bytes. A seal of the company key with the nonce above must give exactly these bytes:

```
d0d1d2d3d4d5d6d7d8d9dadb2c4dba36e7ae9260e0a7363b61bb113381f5cbf96e6a3986abf2aaeeb4e46564f9f6c1eb25ceffad16bc4c1cf077c77c
```

Each implementation must open the key box with the reader’s pair key and recover the company key. Changing the company ID, entry ID, admin, epoch, pair key or one byte of the box must make the check fail.

Link:

```
coconut://team/aeqccirdeqssmjzifevcwlbnfyxtamjsgm2dknrxha4tuoz4hu7d6aabaibqibiga4eascqlbqgq4dyqcejbgfavcylrqgi2dmob2hq7nne5eaaacvuhi5dqom5c6l3smvwgc6jomv4gc3lqnrsuk6dbnvygyzjakrswc3i
```
