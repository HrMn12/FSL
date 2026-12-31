# FineDesk protocol (finedesk/1)

FineDesk clients meet at a private signaling service over TLS 1.2 or newer. Screen video travels on WebRTC after pairing and consent. Signaling never carries screen frames.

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
| `invite_info` | server to viewer | Host id, keys, invite id, expiry |
| `pair_request` | viewer to host | Ask to pair with a current invite |
| `pair_proof` | both | HMAC proof of the pairing PIN |
| `pair_confirm` | both | Owner confirmed the peer fingerprint |
| `pair_reject` | both | Pairing cancelled |
| `pair_complete` | server to both | Trust may be stored |
| `unpair` | either | Drop the pair |
| `presence` | server to paired peers | Online or offline |
| `session_request` | viewer to host | Ask to view the screen, and optionally to control it |
| `session_consent` | host to viewer | `allow` or `deny` |
| `session_offer` | viewer to host | Signed WebRTC SDP offer |
| `session_answer` | host to viewer | Signed WebRTC SDP answer |
| `ice` | both | ICE candidate |
| `session_end` | both | Stop or failure reason |
| `error` | server to client | Clear failure |

Allowed session actions are `view_screen` and `control`. Every request must include `view_screen`. `control` is optional and only injects input after Allow. Files, clipboard, and ring stay unused. A locked phone may still show its lock screen; remote input is ignored while the keyguard is showing.

## Input data channel

After Allow for a control session, the viewer opens a WebRTC data channel named `input`. Messages are JSON:

| kind | Fields | Meaning |
| --- | --- | --- |
| `pointer` | `phase` (`down`, `move`, `up`), `x`, `y` | Normalized 0–1 coordinates on the captured screen |
| `text` | `text` | Characters to insert in the focused non-password field |
| `key` | `key` (`Backspace`, `Enter`, `Tab`) | Editing keys for a non-password field |
| `nav` | `key` (`Back`, `Home`, `Recents`) | System navigation |

The host ignores input unless a consented control session is active. It also ignores input on the lock screen and on password or PIN fields. There is no unlock, PIN, password, or pattern message.

## Pairing PIN proof

The PIN is never sent on the wire. Both devices derive:

`pinKey = HKDF-SHA256(ikm=PIN, salt=inviteId, info="finedesk-pair-v1")`

Then:

`proof = HMAC-SHA256(pinKey, role|fromPublicKey|toPublicKey|inviteId)`

Roles are `host` and `viewer`. Pairing continues only after both proofs verify and both owners confirm the displayed fingerprints.

## SDP wrapping

`session_offer` and `session_answer` include `sdpSig`, an Ed25519 signature over SHA-256 of the SDP text. A signaling relay cannot change media keys without detection.

## Invitation

A QR code carries a `finedesk://invite/` URI whose payload is base64url JSON: protocol version, short code, invite id, host id, host name, host fingerprint, signaling URL, certificate pin, and expiry. The short code alone is enough when the owner also types the signaling address and later checks the certificate pin shown on the PC.
