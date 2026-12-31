# FineDesk protocol (finedesk/1)

FineDesk clients meet at a private signaling service over TLS 1.2 or newer. Screen video, input, files, and clipboard travel on WebRTC after pairing and consent. Signaling never carries screen frames, input events, file contents, or clipboard text.

Default LAN port: `47831`. URL form: `wss://<host>:47831/signal`.

## Envelope

Every signaling message is JSON:

```json
{
  "v": 1,
  "type": "hello",
  "from": "device-id",
  "to": null,
  "ts": 0,
  "body": {},
  "sig": "base64-ed25519"
}
```

`sig` is Ed25519 over the canonical JSON of `v`, `type`, `from`, `to`, `ts`, and `body` (sorted object keys, no extra whitespace). `from` is the first 32 hex characters of SHA-256 of the raw 32-byte public key.

Server replies use `from: "signaling"` and are not device-signed.

## Messages

| Type | Direction | Purpose |
| --- | --- | --- |
| `hello` | client to server | Device id, public key, name, platform, protocol |
| `hello_ok` | server to client | Certificate pin and assigned presence |
| `invite_register` | host to server | Short code, invite id, expiry |
| `invite_lookup` | viewer to server | Resolve a short code |
| `invite_info` | server to viewer | Host id, keys, invite id, expiry, host platform |
| `pair_request` | viewer to host | Ask to pair with a current invite |
| `pair_proof` | both | HMAC proof of the pairing PIN |
| `pair_confirm` | both | Owner confirmed the peer fingerprint |
| `pair_reject` | both | Pairing cancelled |
| `pair_complete` | server to both | Trust may be stored |
| `unpair` | either | Drop the pair |
| `presence` | server to paired peers | Online or offline |
| `session_request` | viewer to host | Ask to view the screen, control it, browse files, use clipboard, or ring an Android phone |
| `session_consent` | host to viewer | `allow` or `deny` |
| `session_offer` | viewer to host | Signed WebRTC SDP offer |
| `session_answer` | host to viewer | Signed WebRTC SDP answer |
| `ice` | both | ICE candidate |
| `session_end` | both | Stop or failure reason |
| `error` | server to client | Clear failure |

Allowed session actions are `view_screen`, optional `control` for an Android host, optional `control_input` for a Windows host, `files`, and `clipboard`. A request must include `view_screen`, `files`, or `clipboard`, unless it is a ring-only request. Control still requires `view_screen`. A ring request is `["ring"]` only, and it may target an Android phone or tablet. Ring is not mixed with view, control, files, or clipboard. A locked phone may still show its lock screen; remote input is ignored while the keyguard is showing.

Deny starts no capture, input, file transfer, clipboard copy, or ring. An offer, answer, or ICE candidate before Allow is refused with `consent_required`. After Deny, signaling drops the session, so a later offer cannot start capture, input, or a hidden ring. After Allow, a ring session plays a local ring. Screen, input, file, and clipboard channels stay closed for that ring session.

## Pairing PIN proof

The PIN is never sent on the wire. Both devices derive:

`pinKey = HKDF-SHA256(ikm=PIN, salt=inviteId, info="finedesk-pair-v1")`

Then:

`proof = HMAC-SHA256(pinKey, role|fromPublicKey|toPublicKey|inviteId)`

Roles are `host` and `viewer`. Pairing continues only after both proofs verify and both owners confirm the displayed fingerprints.

Any FineDesk client can create an invitation. Phone-to-phone and phone-to-tablet pairing uses the same invitation, PIN, and fingerprint confirm as phone-to-PC pairing. Both devices must reach the same private signaling endpoint.

## SDP wrapping

`session_offer` and `session_answer` include `sdpSig`, an Ed25519 signature over SHA-256 of the SDP text. A signaling relay cannot change media keys without detection.

## Input data channel

After Allow for a control session, the viewer opens a WebRTC data channel named `input`. Signaling does not carry input.

When the host is an Android phone or tablet, messages are JSON:

| kind | Fields | Meaning |
| --- | --- | --- |
| `pointer` | `phase` (`down`, `move`, `up`), `x`, `y` | Normalized 0–1 coordinates on the captured screen |
| `text` | `text` | Characters to insert in the focused non-password field |
| `key` | `key` (`Backspace`, `Enter`, `Tab`) | Editing keys for a non-password field |
| `nav` | `key` (`Back`, `Home`, `Recents`) | System navigation |

The Android host ignores input unless a consented control session is active. It also ignores input on the lock screen and on password or PIN fields. There is no unlock, PIN, password, or pattern message.

When the host is a Windows PC, events are JSON objects with `v: 1` and a `kind`:

- `pointer` — `action` `move`, `down`, or `up`; `button` `left`, `right`, or `middle`; `x` and `y` in 0..1 of the captured screen
- `wheel` — `x`, `y`, `dx`, `dy`
- `key` — `action` `down` or `up`; named key or a single character; optional `ctrl`, `alt`, `shift`, `meta`
- `text` — a short Unicode string
- `release` — lift buttons and modifiers

The Windows host injects those events only while the consented session is active and `control_input` was allowed.

## Files data channel

After Allow for a `files` session, the viewer opens a WebRTC data channel named `files`. Each device serves only its owner-chosen folder. Paths are relative to that folder. `..`, absolute paths, and names with separators are refused.

Messages are JSON with `v: 1` and a `kind`:

| kind | Purpose |
| --- | --- |
| `list` / `list_ok` | Browse one folder |
| `pull` / `pull_ok` | Download a file from the other device into the local chosen folder |
| `push` / `push_ok` | Upload a local file into the other device's current folder |
| `chunk` | Base64 file bytes, at most 12 KiB each |
| `done` | Transfer finished |
| `error` | Refusal, including `consent_required` |

A file may be at most 16 MiB. Transfer starts only while the files session is allowed.

## Clipboard data channel

After Allow for a `clipboard` session, the viewer opens a WebRTC data channel named `clipboard`. Copy is an explicit action on the sending device. The receiving device stores the text and writes the system clipboard only after an explicit Paste. Android also opens a focus screen when the platform requires the app to be in front before clipboard access.

| kind | Purpose |
| --- | --- |
| `copy` | Sender copied text after an explicit Copy |
| `copy_ack` | Receiver stored the text and is waiting for Paste |

Clipboard text is limited to 64 KiB. There is no automatic clipboard sync.

## ICE

`hello_ok` includes an `ice` object with STUN URLs and, when the owner enabled TURN, a time-limited TURN username and credential. Clients may send `ice_refresh` to get a fresh credential. The TURN host secret is not part of this message. Default STUN URLs are `stun:stun.cloudflare.com:3478` and `stun:stun.l.google.com:19302`.

## Invitation

A QR code carries a `finedesk://invite/` URI whose payload is base64url JSON: protocol version, short code, invite id, host id, host name, host fingerprint, host platform, signaling URL, certificate pin, and expiry. The short code alone is enough when the owner also types the signaling address and later checks the certificate pin shown on the inviting device.
