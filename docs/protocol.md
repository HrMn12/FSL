# FineDesk protocol (finedesk/1)

FineDesk clients meet at a private signaling service over TLS 1.2 or newer. Screen video travels on WebRTC after pairing and consent. Signaling never carries screen frames or input events.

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
| `session_request` | viewer to host | Ask to view, and optionally control, the PC |
| `session_consent` | host to viewer | `allow` or `deny` |
| `session_offer` | viewer to host | Signed WebRTC SDP offer |
| `session_answer` | host to viewer | Signed WebRTC SDP answer |
| `ice` | both | ICE candidate |
| `session_end` | both | Stop or failure reason |
| `error` | server to client | Clear failure |

Session actions are `view_screen` and optional `control_input`. A request must include `view_screen`. Files, clipboard, and ring stay unimplemented.

## Pairing PIN proof

The PIN is never sent on the wire. Both devices derive:

`pinKey = HKDF-SHA256(ikm=PIN, salt=inviteId, info="finedesk-pair-v1")`

Then:

`proof = HMAC-SHA256(pinKey, role|fromPublicKey|toPublicKey|inviteId)`

Roles are `host` and `viewer`. Pairing continues only after both proofs verify and both owners confirm the displayed fingerprints.

## SDP wrapping

`session_offer` and `session_answer` include `sdpSig`, an Ed25519 signature over SHA-256 of the SDP text. A signaling relay cannot change media keys without detection.

## Input data channel

After Allow, the phone opens WebRTC data channel `input`. Events are JSON objects with `v: 1` and a `kind`:

- `pointer` — `action` `move`, `down`, or `up`; `button` `left`, `right`, or `middle`; `x` and `y` in 0..1 of the captured screen
- `wheel` — `x`, `y`, `dx`, `dy`
- `key` — `action` `down` or `up`; named key or a single character; optional `ctrl`, `alt`, `shift`, `meta`
- `text` — a short Unicode string
- `release` — liftButtons and modifiers

The Windows host injects those events only while the consented session is active and `control_input` was allowed. Signaling does not carry input.

## Invitation

A QR code carries a `finedesk://invite/` URI whose payload is base64url JSON: protocol version, short code, invite id, host id, host name, host fingerprint, signaling URL, certificate pin, and expiry. The short code alone is enough when the owner also types the signaling address and later checks the certificate pin shown on the PC.
