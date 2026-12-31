# FineDesk

FineDesk is a personal remote-access app for the owner's own Android phone and Windows PC. This repository currently contains pairing, consent, live Windows screen view, and consented mouse and keyboard control from the phone.

This build does not include phone-as-host capture, phone-to-phone sessions, files, clipboard, or ring.

## What you need

- A Windows PC and an Android phone on the same LAN
- Node.js 20+ on the PC
- Android Studio or a local Android SDK to install the phone app

## Start signaling and the Windows client

On the Windows PC, from this repository:

```bat
npm install
npm install --prefix windows
npm start --prefix windows
```

The Windows client starts private TLS signaling on port `47831` and shows:

- the LAN signaling address, for example `wss://192.168.1.8:47831/signal`
- the certificate pin
- this PC's fingerprint

You can also run signaling alone:

```bat
npm run signaling
```

Clients refuse cleartext `ws://` and fail closed if the certificate pin does not match.

## Install the Android viewer

```bat
cd android
gradlew.bat assembleDebug
```

Install `android/app/build/outputs/apk/debug/app-debug.apk` on the phone. The application id is `app.finedesk.client`.

## Pair with a PIN

1. On the PC, enter a pairing PIN of at least 6 characters and choose **Create invitation**.
2. The PC shows a QR code and a short code. The PIN is not inside the QR code.
3. On the phone, open FineDesk and choose **Pair with a PC**.
4. Scan the QR code, or type the PC address, certificate pin, and short code.
5. Enter the same pairing PIN.
6. Compare the name and fingerprint on both screens, then confirm on both devices.

Unpair on either device to drop the stored peer key.

## View and control the PC

1. On the phone, choose **View and control PC**.
2. On the PC, choose **Allow** or **Deny**. Deny starts no capture and no input.
3. After Allow, the phone shows the live PC screen.
4. Tap, drag, hold for right-click, scroll with two fingers, and type with the on-screen keys.
5. Choose **Stop** on the phone or the PC to end the session.

Remote input works only while that consented session is active. FineDesk does not control the Windows lock screen, UAC prompts, or password fields. Unlock and credential entry stay on the PC.

A new session asks for Allow again.

## Protocol and security

See `docs/protocol.md`, `docs/pairing.md`, and `docs/security.md`.
