# FineDesk security notes

These rules apply to the current FineDesk build and stay in force as later features land.

## TLS and private signaling

Clients connect only to the owner's signaling endpoint with `wss://`. Cleartext `ws://` is refused. Android denies cleartext traffic. A certificate pin mismatch fails closed. Public MQTT brokers are unused.

The Windows client can host signaling on the LAN. The same process can run on another machine the owner controls, including for phone-to-phone sessions away from the PC.

## Pairing PIN

A new peer joins only with a current invitation, the pairing PIN, and fingerprint confirmation on both devices. The PIN is a join secret for the trust list. It is not a lock-screen PIN and is never typed into another device.

## Consent

The device that will be captured or rung asks before any screen or ring session starts. Allow begins only the requested actions for that session. Deny starts no capture, no input, and no ring. A decline is final for that request: it does not leave a hidden session, and a later screen offer on the denied session is refused. Stop on either device ends capture, input, ring, and the peer connection. A new session asks again.

A ring plays only on the phone after Allow. The phone shows a loud local ring screen with Stop. A volume key also stops the ring. The requesting device cannot silence a decline into a hidden session, and a ring Allow does not open screen, input, file, or clipboard channels.

On Android, screen capture also shows the system MediaProjection prompt every session. Remembering a paired device never skips that prompt.

## Unlock and credentials

A locked phone, tablet, or PC stays locked. FineDesk does not unlock a device, dismiss the keyguard, or fill a PIN, password, pattern, or one-time code.

When a paired device controls a phone or tablet, the accessibility service injects tap, swipe, and type only during an allowed control session. It ignores input while the keyguard is showing and ignores password or PIN fields. The accessibility description does not claim credential entry.

Remote mouse and keyboard work on the Windows PC only during an allowed control session. On Windows, the input helper refuses injection when the lock screen or another secure desktop is active, including UAC. Keyboard and text events are dropped while a password field or Windows credential UI has focus. The person at the PC unlocks it and types credentials locally.

## Local secrets

Identity private keys and the trust store stay on the device. Logs omit PINs, private keys, SDP secrets, pairing proofs, and typed remote text.
