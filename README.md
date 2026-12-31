# FineDesk

FineDesk is a personal remote-access app for the owner's own Android phone and Windows PC. This repository currently contains private TLS signaling, PIN pairing, consent, a live Windows screen on the phone, and PC view or control of the phone.

This build does not include phone-to-phone sessions, files, clipboard, ring, or remote mouse and keyboard on the Windows PC.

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

## Install the Android app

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

Keep FineDesk running on the phone after pairing so the PC can ask to view it. The ready notification can stay up until you Stop it.

## View the PC screen

1. On the phone, choose **View PC screen**.
2. On the PC, choose **Allow** or **Deny**. Deny starts no capture.
3. After Allow, the phone shows the live PC screen.
4. Choose **Stop** on the phone or the PC to end the session.

A new session asks for Allow again.

## View or control the phone

1. On the phone, turn on **FineDesk input** in Accessibility settings if the PC should tap, swipe, or type.
2. On the PC, choose **View phone** or **View and control**.
3. On the phone, choose **Allow** or **Deny**. Deny starts no capture.
4. Android then asks to share the screen. That prompt appears every session.
5. After Allow and the capture prompt, the PC shows the live phone screen.
6. Choose **Stop** on the PC or the phone to end the session.

If the phone is locked, the PC may see the lock screen. Unlock, PIN, password, and pattern stay on the phone. FineDesk does not enter them from the PC.

## Protocol and security

See `docs/protocol.md`, `docs/pairing.md`, and `docs/security.md`.
