#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STORE="${FINEDESK_STORE_FILE:-$ROOT/android/personal.keystore}"
PASS="${FINEDESK_STORE_PASSWORD:-finedesk-personal}"
ALIAS="${FINEDESK_KEY_ALIAS:-finedesk}"
KEYPASS="${FINEDESK_KEY_PASSWORD:-$PASS}"

if [[ ! -f "$STORE" ]]; then
  keytool -genkeypair -v \
    -keystore "$STORE" \
    -alias "$ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 3650 \
    -storepass "$PASS" \
    -keypass "$KEYPASS" \
    -dname "CN=FineDesk Personal, O=FineDesk, C=US"
fi

export FINEDESK_STORE_FILE="$STORE"
export FINEDESK_STORE_PASSWORD="$PASS"
export FINEDESK_KEY_ALIAS="$ALIAS"
export FINEDESK_KEY_PASSWORD="$KEYPASS"

cd "$ROOT/android"
./gradlew assembleRelease assembleDebug
echo "Signed release APK: $ROOT/android/app/build/outputs/apk/release/app-release.apk"
echo "Debug APK: $ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
