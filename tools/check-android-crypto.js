"use strict";

// Prints pairing vectors so the Android and Node implementations can be compared.
const protocol = require("../protocol");

const pin = "246810";
const inviteId = "invite-vector-1";
const hostPub = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const viewerPub = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";

process.stdout.write(
  JSON.stringify(
    {
      hostProof: protocol.pairProof(pin, inviteId, "host", hostPub, viewerPub),
      viewerProof: protocol.pairProof(pin, inviteId, "viewer", viewerPub, hostPub),
      hostId: protocol.deviceIdFromPublicKey(hostPub),
      hostFingerprint: protocol.fingerprintFromPublicKey(hostPub),
    },
    null,
    2
  ) + "\n"
);
