# Pairing FineDesk

1. Start FineDesk on the Windows PC. The PC hosts private TLS signaling and shows its LAN address, port, and certificate pin.
2. On the PC, choose a pairing PIN and create an invitation. The PC shows a QR code, a short code, and the PIN entry reminder.
3. On the Android phone, scan the QR code or type the PC address and short code.
4. Enter the same pairing PIN on the phone.
5. Compare the peer name and fingerprint on both screens, then confirm on both.
6. The phone can ask to view the PC. The PC shows Allow or Deny.
7. After Allow, the phone shows the live PC screen. Stop on the phone or the PC ends the session.
8. The PC can ask to view, or view and control, the phone. The phone shows Allow or Deny, then Android asks to share the screen. Control also needs FineDesk input turned on in Accessibility settings.
9. After the phone allows, the PC shows the live phone screen. Stop on either device ends the session.

Unpair on either device deletes the stored peer key. That device cannot start another session until a new pairing.

Keep FineDesk open on the phone, or leave the FineDesk ready notification running, so the PC can reach it. A locked phone stays locked until someone unlocks it on the phone.
