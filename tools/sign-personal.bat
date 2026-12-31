@echo off
setlocal
set ROOT=%~dp0..
if "%FINEDESK_STORE_FILE%"=="" set FINEDESK_STORE_FILE=%ROOT%\android\personal.keystore
if "%FINEDESK_STORE_PASSWORD%"=="" set FINEDESK_STORE_PASSWORD=finedesk-personal
if "%FINEDESK_KEY_ALIAS%"=="" set FINEDESK_KEY_ALIAS=finedesk
if "%FINEDESK_KEY_PASSWORD%"=="" set FINEDESK_KEY_PASSWORD=%FINEDESK_STORE_PASSWORD%

if not exist "%FINEDESK_STORE_FILE%" (
  keytool -genkeypair -v -keystore "%FINEDESK_STORE_FILE%" -alias %FINEDESK_KEY_ALIAS% -keyalg RSA -keysize 2048 -validity 3650 -storepass %FINEDESK_STORE_PASSWORD% -keypass %FINEDESK_KEY_PASSWORD% -dname "CN=FineDesk Personal, O=FineDesk, C=US"
)

cd /d "%ROOT%\android"
call gradlew.bat assembleRelease assembleDebug
echo Signed release APK: %ROOT%\android\app\build\outputs\apk\release\app-release.apk
echo Debug APK: %ROOT%\android\app\build\outputs\apk\debug\app-debug.apk
