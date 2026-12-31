# Pairing FineDesk

1. Start private TLS signaling. The Windows client can host it, or `npm run signaling` can run on a machine the owner controls. Signaling shows its address, port, and certificate pin.
2. On the inviting device, choose a pairing PIN and create an invitation. That device shows a QR code and a short code. The PIN is not inside the QR code.
3. On the joining Android phone or tablet, scan the QR code or type the signaling address, certificate pin, and short code.
4. Enter the same pairing PIN.
5. Compare the peer name and fingerprint on both screens, then confirm on both.
6. A phone can ask to view and control a paired PC. The PC shows Allow or Deny.
7. After Allow, the phone shows the live PC screen and can send mouse and keyboard input. Stop on the phone or the PC ends the session. Lock screen, UAC, and password fields stay local.
8. A paired PC, phone, or tablet can ask to view, or view and control, an Android phone or tablet. The Android host shows Allow or Deny, then Android asks to share the screen. Control also needs FineDesk input turned on in Accessibility settings.
9. After the Android host allows, the viewer shows the live screen. Stop on either device ends the session.
10. Choose a files folder on each device. Files or Clipboard asks the other device to Allow or Deny. Deny starts no transfer. Incoming files land in the chosen folder. Clipboard text arrives only after Copy on one device and Paste on the other.
11. A paired PC, phone, or tablet can ask to ring an Android phone or tablet. The phone shows Allow or Deny. Deny starts no ring. After Allow, the phone shows a loud ring screen. Stop on the phone, a volume key, or Stop on the requesting device ends the ring. Ring is not offered toward the PC.
12. If signaling drops, the current session stops. Reconnect does not restore input. Start a new session and Allow again.

Unpair on either device deletes the stored peer key. That device cannot start another session until a new pairing.

Keep FineDesk open on the Android device, or leave the FineDesk ready notification running, so a paired device can reach it. A locked phone or tablet stays locked until someone unlocks it on that device.
