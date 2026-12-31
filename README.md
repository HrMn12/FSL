# FineDesk

FineDesk is a personal remote-access app for the owner's own Android phone and Windows PC. This repository currently contains the first runnable slice: private TLS signaling, PIN pairing, consent on the PC, and a live Windows screen on the phone.

This slice does not include remote mouse or keyboard, phone-as-host capture, phone-to-phone sessions, files, clipboard, or ring.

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

## View the PC screen

1. On the phone, choose **View PC screen**.
2. On the PC, choose **Allow** or **Deny**. Deny starts no capture.
3. After Allow, the phone shows the live PC screen.
4. Choose **Stop** on the phone or the PC to end the session.

A new session asks for Allow again.

## Protocol and security

See `docs/protocol.md`, `docs/pairing.md`, and `docs/security.md`.
