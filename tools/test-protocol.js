"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const protocol = require("../protocol");

describe("FineDesk protocol", () => {
  it("derives a stable device id and fingerprint from a public key", () => {
    const identity = protocol.generateIdentity();
    assert.equal(protocol.deviceIdFromPublicKey(identity.publicKey), identity.deviceId);
    assert.equal(protocol.fingerprintFromPublicKey(identity.publicKey), identity.fingerprint);
    assert.match(identity.deviceId, /^[0-9a-f]{32}$/);
    assert.match(identity.fingerprint, /^[0-9A-F]{4}( [0-9A-F]{4}){15}$/);
  });

  it("signs and verifies envelopes and rejects a tampered body", () => {
    const identity = protocol.generateIdentity();
    const envelope = protocol.signEnvelope(identity, {
      type: "hello",
      body: { deviceId: identity.deviceId, name: "Lab PC" },
    });
    assert.equal(protocol.verifyEnvelope(envelope, identity.publicKey), true);
    envelope.body.name = "Other";
    assert.equal(protocol.verifyEnvelope(envelope, identity.publicKey), false);
  });

  it("builds matching pairing proofs and rejects a wrong PIN", () => {
    const host = protocol.generateIdentity();
    const viewer = protocol.generateIdentity();
    const inviteId = protocol.randomId();
    const hostProof = protocol.pairProof("246810", inviteId, "host", host.publicKey, viewer.publicKey);
    const viewerProof = protocol.pairProof("246810", inviteId, "viewer", viewer.publicKey, host.publicKey);
    assert.equal(
      protocol.verifyPairProof("246810", inviteId, "host", host.publicKey, viewer.publicKey, hostProof),
      true
    );
    assert.equal(
      protocol.verifyPairProof("246810", inviteId, "viewer", viewer.publicKey, host.publicKey, viewerProof),
      true
    );
    assert.equal(
      protocol.verifyPairProof("000000", inviteId, "host", host.publicKey, viewer.publicKey, hostProof),
      false
    );
  });

  it("round-trips an invitation URI", () => {
    const invite = {
      v: 1,
      code: "AB3K7Q",
      inviteId: "invite-1",
      signaling: "wss://192.168.1.8:47831/signal",
    };
    const parsed = protocol.parseInviteUri(protocol.inviteUri(invite));
    assert.deepEqual(parsed, invite);
  });

  it("normalizes view and control session actions", () => {
    assert.deepEqual(protocol.normalizeSessionActions(["view_screen", "control_input"]), [
      "view_screen",
      "control_input",
    ]);
    assert.equal(protocol.validateInputEvent({ kind: "wheel", x: 0.5, y: 0.5, dy: 1 }).ok, true);
  });

  it("signs SDP so a changed offer fails verification", () => {
    const identity = protocol.generateIdentity();
    const sdp = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n";
    const sig = protocol.signSdp(identity, sdp);
    assert.equal(protocol.verifySdp(identity.publicKey, sdp, sig), true);
    assert.equal(protocol.verifySdp(identity.publicKey, `${sdp}a=changed\r\n`, sig), false);
  });

  it("accepts view_screen with optional control and rejects other actions", () => {
    assert.deepEqual(protocol.normalizeSessionActions(["view_screen"]), ["view_screen"]);
    assert.deepEqual(protocol.normalizeSessionActions(["view_screen", "control"]), ["view_screen", "control"]);
    assert.deepEqual(protocol.normalizeSessionActions(["view_screen", "control_input"]), [
      "view_screen",
      "control_input",
    ]);
    assert.equal(protocol.sessionHasControl(["view_screen", "control"]), true);
    assert.equal(protocol.sessionHasControl(["view_screen", "control_input"]), true);
    assert.equal(protocol.sessionAllowsControl(["view_screen", "control_input"]), true);
    assert.equal(protocol.sessionAllowsControl(["view_screen", "control"]), false);
    assert.equal(protocol.sessionHasControl(["view_screen"]), false);
    assert.equal(protocol.normalizeSessionActions(["control"]), null);
    assert.deepEqual(protocol.normalizeSessionActions(["files"]), ["files"]);
    assert.deepEqual(protocol.normalizeSessionActions(["clipboard"]), ["clipboard"]);
    assert.deepEqual(protocol.normalizeSessionActions(["files", "clipboard"]), ["files", "clipboard"]);
    assert.deepEqual(protocol.normalizeSessionActions(["view_screen", "files"]), ["view_screen", "files"]);
    assert.equal(protocol.normalizeSessionActions(["unlock"]), null);
    assert.deepEqual(protocol.normalizeSessionActions(["ring"]), ["ring"]);
    assert.equal(protocol.normalizeSessionActions([]), null);
  });

  it("accepts a ring-only session and rejects mixed or hidden ring actions", () => {
    assert.deepEqual(protocol.normalizeSessionActions(["ring"]), ["ring"]);
    assert.equal(protocol.sessionIsRing(["ring"]), true);
    assert.equal(protocol.sessionIsRing(["view_screen"]), false);
    assert.equal(protocol.sessionHasControl(["ring"]), false);
    assert.equal(protocol.normalizeSessionActions(["view_screen", "ring"]), null);
    assert.equal(protocol.normalizeSessionActions(["ring", "control"]), null);
    assert.deepEqual(protocol.normalizeSessionActions(["clipboard"]), ["clipboard"]);
    assert.deepEqual(protocol.normalizeSessionActions(["files"]), ["files"]);
    assert.equal(protocol.normalizeSessionActions(["files", "ring"]), null);
  });
});
