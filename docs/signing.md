# Sign a personal FineDesk build

FineDesk is for sideload on the owner's own devices. Debug signing or a personal key is enough. Do not reuse another product's keystore, package id, or certificate.

The application id stays `app.finedesk.client`.

## Android personal key

Create a keystore once and keep it off the repository:

```bat
keytool -genkeypair -v -keystore android/personal.keystore -alias finedesk -keyalg RSA -keysize 2048 -validity 3650 -storepass change-this -keypass change-this -dname "CN=FineDesk Personal, O=FineDesk, C=US"
```

`android/personal.keystore` is gitignored. Change the passwords before you use this on a real phone.

Build and sign a release APK:

```bat
set FINEDESK_STORE_FILE=personal.keystore
set FINEDESK_STORE_PASSWORD=change-this
set FINEDESK_KEY_ALIAS=finedesk
set FINEDESK_KEY_PASSWORD=change-this
cd android
gradlew.bat assembleRelease
```

The signed APK is `android/app/build/outputs/apk/release/app-release.apk`.

A debug build is also signed with the Android debug key:

```bat
cd android
gradlew.bat assembleDebug
```

That APK is `android/app/build/outputs/apk/debug/app-debug.apk`.

Or run:

```bat
tools\sign-personal.bat
```

On Linux or macOS:

```bash
tools/sign-personal.sh
```

Install with `adb install -r` or copy the APK to the phone and allow install from that source. FineDesk does not request the install-packages permission.

Verify the signature:

```bat
apksigner verify --print-certs android/app/build/outputs/apk/release/app-release.apk
```

## Windows personal signing

The Windows client can run unsigned from this repository with `npm start --prefix windows`. For a sideload folder, pack it and optionally sign with a personal code-signing certificate:

```bat
npm install --prefix windows
npx --prefix windows electron-packager windows FineDesk --platform=win32 --arch=x64 --out=windows/dist --overwrite
```

If you have a personal `.pfx`:

```bat
signtool sign /f personal.pfx /p change-this /fd SHA256 windows\dist\FineDesk-win32-x64\FineDesk.exe
```

A self-signed certificate is enough for personal use. Windows SmartScreen may still warn until that certificate is trusted on the PC.

See `tools/pack-windows.js` for a small pack helper that writes `windows/dist` when Electron is installed.
