# FineDesk security notes

These rules apply to the current FineDesk build and stay in force as later features land.

## TLS and private signaling

Clients connect only to the owner's signaling endpoint with `wss://`. Cleartext `ws://` is refused. Android denies cleartext traffic. A certificate pin mismatch fails closed. Public MQTT brokers are unused.

The Windows client can host signaling on the LAN. The same process can run on another machine the owner controls, including for phone-to-phone sessions away from the PC.

## Pairing PIN

A new peer joins only with a current invitation, the pairing PIN, and fingerprint confirmation on both devices. The PIN is a join secret for the trust list. It is not a lock-screen PIN and is never typed into another device.

## Consent

The device that will be captured, browsed, written, asked for clipboard text, or rung asks before any session starts. Allow begins only the requested actions for that session. Deny starts no capture, no input, no file transfer, no clipboard copy, and no ring. A decline is final for that request: it does not leave a hidden session, and a later offer on the denied session is refused. Stop on either device ends capture, input, data channels, ring, and the peer connection. A new session asks again.

Files stay inside the folder the owner chose on that device. Incoming files are written only into that folder. Clipboard text from another device is held until the owner chooses Paste. On Android, Copy and Paste use a focused FineDesk screen when the platform requires focus.

A ring plays only on the phone after Allow. The phone shows a loud local ring screen with Stop. A volume key also stops the ring. The requesting device cannot silence a decline into a hidden session, and a ring Allow does not open screen, input, file, or clipboard channels.

On Android, screen capture also shows the system MediaProjection prompt every session. Remembering a paired device never skips that prompt.

## Unlock and credentials

A locked phone, tablet, or PC stays locked. FineDesk does not unlock a device, dismiss the keyguard, or fill a PIN, password, pattern, or one-time code.

When a paired device controls a phone or tablet, the accessibility service injects tap, swipe, and type only during an allowed control session. It ignores input while the keyguard is showing and ignores password or PIN fields. The accessibility description does not claim credential entry.

Remote mouse and keyboard work on the Windows PC only during an allowed control session. On Windows, the input helper refuses injection when the lock screen or another secure desktop is active, including UAC. Keyboard and text events are dropped while a password field or Windows credential UI has focus. The person at the PC unlocks it and types credentials locally.

## ICE, STUN, and TURN

Clients use host candidates on the LAN and STUN otherwise. Public STUN hosts are allowed because STUN only helps ICE discover addresses. TURN, when needed, is the owner's self-hosted relay. Signaling mints time-limited TURN credentials after hello. The long-lived TURN secret stays on the signaling host and is never stored in the Android or Windows clients. If ICE fails, FineDesk says the session could not connect and suggests the owner's TURN or a network check. It does not fall back to a public relay.

## Reconnect

A signaling drop stops the current session. Capture, input, files, clipboard, and ring do not resume on reconnect. A new control session asks Allow again.

## Local secrets

Identity private keys stay in the Android Keystore or Windows DPAPI / Electron `safeStorage`. The Android trust store is wrapped with the same keystore key. Logs omit PINs, private keys, SDP secrets, pairing proofs, typed remote text, file contents, clipboard text, and TURN secrets.
