# FineDesk security notes

These rules apply to the first runnable slice and stay in force as later features land.

## TLS and private signaling

Clients connect only to the owner's signaling endpoint with `wss://`. Cleartext `ws://` is refused. Android denies cleartext traffic. A certificate pin mismatch fails closed. Public MQTT brokers are unused.

The Windows client can host signaling on the LAN. The same process can run on another machine the owner controls.

## Pairing PIN

A new peer joins only with a current invitation, the pairing PIN, and fingerprint confirmation on both devices. The PIN is a join secret for the trust list. It is not a lock-screen PIN and is never typed into another device.

## Consent

The Windows PC asks before any screen capture starts. Allow begins capture for that session. Deny starts no capture. Stop on either device ends capture and the peer connection. A new session asks again.

## Unlock and credentials

This slice does not inject mouse, keyboard, or credentials. A locked PC stays locked. FineDesk does not unlock a device or fill a PIN, password, pattern, or one-time code.

## Local secrets

Identity private keys and the trust store stay on the device. Logs omit PINs, private keys, SDP secrets, and pairing proofs.
