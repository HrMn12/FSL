# FineDesk

FineDesk is a personal remote-access app for the owner's own Android phone or tablet and Windows PC. This repository currently contains private TLS signaling, PIN pairing, consent, live screen view, phone control of the Windows PC, PC view or control of the phone, phone-to-phone or phone-to-tablet view and control, consented file browse and transfer, explicit clipboard Copy and Paste, and ring-the-phone.

## What you need

- A Windows PC and one or more Android phones or tablets
- Private TLS signaling on the LAN, either from the Windows client or from `npm run signaling`
- Node.js 20+ on the machine that hosts signaling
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

Install `android/app/build/outputs/apk/debug/app-debug.apk` on each phone or tablet. The application id is `app.finedesk.client`. Tablets use the same Android client.

For a personal signed release APK, see `docs/signing.md`. Debug signing is enough for sideload on your own phone.

## Pair with a PIN

1. On the inviting device, enter a pairing PIN of at least 6 characters and create an invitation. On the PC this is **Create invitation**. On a phone or tablet this is **Create invitation** after connecting to the private signaling address and certificate pin.
2. The inviting device shows a QR code and a short code. The PIN is not inside the QR code.
3. On the joining phone or tablet, open FineDesk and choose **Pair a device**.
4. Scan the QR code, or type the signaling address, certificate pin, and short code.
5. Enter the same pairing PIN.
6. Compare the name and fingerprint on both screens, then confirm on both devices.

A phone can pair with a PC, with another phone, or with a tablet. Unpair on either device to drop the stored peer key.

Keep FineDesk running on an Android device after pairing so another paired device can ask to view it. The ready notification can stay up until you Stop it.

## View and control the PC

1. On the phone, choose **View and control PC**.
2. On the PC, choose **Allow** or **Deny**. Deny starts no capture and no input.
3. After Allow, the phone shows the live PC screen.
4. Tap, drag, hold for right-click, scroll with two fingers, and type with the on-screen keys.
5. Choose **Stop** on the phone or the PC to end the session.

Remote input works only while that consented session is active. FineDesk does not control the Windows lock screen, UAC prompts, or password fields. Unlock and credential entry stay on the PC.

A new session asks for Allow again.

## View or control the phone

1. On the phone, turn on **FineDesk input** in Accessibility settings if another device should tap, swipe, or type.
2. On the PC, choose **View phone** or **View and control**. On another paired phone or tablet, choose **View** or **View and control**.
3. On the phone, choose **Allow** or **Deny**. Deny starts no capture.
4. Android then asks to share the screen. That prompt appears every session.
5. After Allow and the capture prompt, the other device shows the live phone screen.
6. Choose **Stop** on either device to end the session.

If the phone is locked, the other device may see the lock screen. Unlock, PIN, password, and pattern stay on the phone. FineDesk does not enter them from the other device.

## Phone to phone or tablet

1. Start private signaling. Both Android devices connect to that same signaling address.
2. One device creates an invitation. The other pairs with the PIN and fingerprint confirm.
3. Either device can ask to view or control the other.
4. The device being viewed shows Allow or Deny, then the Android screen-share prompt.
5. Control also needs FineDesk input turned on on the device being controlled.

A tablet uses the same steps as a phone.

## Files and clipboard

1. On each device, choose the folder FineDesk may browse and write. On the PC this is **Choose folder**. On a phone or tablet this is **Choose folder**. Until you pick one, FineDesk uses its own FineDesk folder.
2. Pair as usual. On a paired device, choose **Files** or **Clipboard**.
3. The other device shows Allow or Deny. Deny starts no transfer.
4. After Allow for files, browse the other device's chosen folder, download a file into your chosen folder, or send a local file.
5. After Allow for clipboard, choose **Copy** on the sending device. The receiving device holds the text until you choose **Paste**. On Android, Copy and Paste use a focused FineDesk screen because the platform requires the app to be in front.

Stop on either device ends the files or clipboard session.

## Ring the phone

1. Pair the phone or tablet with a PC, or with another phone or tablet.
2. On the requesting device, choose **Ring phone** or **Ring** for that Android device.
3. On the phone, choose **Allow** or **Deny**. Deny starts no ring and no hidden session.
4. After Allow, the phone shows a loud ring screen and plays a local alarm sound.
5. Choose **Stop** on the phone, press a volume key, or choose **Stop** on the requesting device.

Ring is not offered toward the PC. A ring Allow does not start screen capture.

## Reach other networks

FineDesk uses STUN so two devices can find each other across NAT. The Windows client also tries to host TURN on UDP `3478` and gives paired clients time-limited credentials. The long-lived TURN secret stays on the signaling host.

If a session cannot connect, check that both devices can reach the private TLS signaling address. For a stricter NAT, keep TURN enabled, or run your own TURN with the secret in the signaling data folder. Set `FINEDESK_TURN=0` to leave TURN off. Set `FINEDESK_TURN_URLS` if TURN runs on another machine that shares that secret.

If signaling drops, FineDesk reconnects the signaling link and stops the current session. It does not restore remote input. Start a new session and Allow again.

## Protocol and security

See `docs/protocol.md`, `docs/pairing.md`, `docs/security.md`, and `docs/signing.md`.
