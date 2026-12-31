"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tls = require("tls");
const { startSignaling } = require("../signaling/server");
const { randomCode, randomId, pairProof, verifyPairProof } = require("../protocol");
const { DeviceClient } = require("./device-client");
const { connectPinned } = require("./tls-client");

describe("FineDesk private signaling", () => {
  let dataDir;
  let server;
  let url;

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "finedesk-signal-"));
    server = await startSignaling({ dataDir, port: 0, host: "127.0.0.1" });
    url = `wss://127.0.0.1:${server.port}/signal`;
  });

  after(async () => {
    if (server) {
      await server.close();
    }
  });

  it("refuses cleartext WebSocket signaling", async () => {
    await assert.rejects(
      () =>
        new Promise((resolve, reject) => {
          const socket = require("net").connect({ host: "127.0.0.1", port: server.port }, () => {
            socket.write("GET /signal HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
          });
          const timer = setTimeout(() => {
            socket.destroy();
            reject(new Error("cleartext rejected"));
          }, 1500);
          socket.on("data", (chunk) => {
            const text = chunk.toString("utf8");
            clearTimeout(timer);
            socket.destroy();
            if (text.includes("101")) {
              resolve(text);
            } else {
              reject(new Error("cleartext rejected"));
            }
          });
          socket.on("close", () => {
            clearTimeout(timer);
            reject(new Error("cleartext rejected"));
          });
          socket.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
          });
        }),
      /cleartext rejected|socket hang up|ECONNRESET|wrong version number/
    );
  });

  it("fails closed on a TLS pin mismatch", async () => {
    await assert.rejects(
      () => connectPinned({ url, pin: "sha256:deadbeef" }),
      (error) => error.code === "pin_mismatch"
    );
  });

  it("pairs two devices with a PIN, then blocks a session until consent", async () => {
    const host = new DeviceClient({ name: "Studio PC", platform: "windows" });
    const viewer = new DeviceClient({ name: "Pixel", platform: "android" });
    const hostHello = await host.connect(url, server.pin);
    const viewerHello = await viewer.connect(url, server.pin);
    assert.equal(hostHello.type, "hello_ok");
    assert.equal(viewerHello.body.certPin, server.pin);

    const inviteId = randomId();
    const code = randomCode();
    const pin = "135790";
    host.send({
      type: "invite_register",
      body: { inviteId, code, expiresAt: Date.now() + 60_000 },
    });
    await host.wait((message) => message.type === "invite_registered");

    viewer.send({ type: "invite_lookup", body: { code } });
    const info = await viewer.wait((message) => message.type === "invite_info");
    assert.equal(info.body.hostId, host.identity.deviceId);

    viewer.send({
      type: "pair_request",
      to: host.identity.deviceId,
      body: { inviteId, viewerName: viewer.name },
    });
    await host.wait((message) => message.type === "pair_request");

    const hostProof = pairProof(pin, inviteId, "host", host.identity.publicKey, viewer.identity.publicKey);
    const viewerProof = pairProof(pin, inviteId, "viewer", viewer.identity.publicKey, host.identity.publicKey);
    host.send({ type: "pair_proof", to: viewer.identity.deviceId, body: { inviteId, role: "host", proof: hostProof } });
    viewer.send({ type: "pair_proof", to: host.identity.deviceId, body: { inviteId, role: "viewer", proof: viewerProof } });
    const viewerSeesHost = await viewer.wait((message) => message.type === "pair_proof");
    const hostSeesViewer = await host.wait((message) => message.type === "pair_proof");
    assert.equal(
      verifyPairProof(pin, inviteId, "host", host.identity.publicKey, viewer.identity.publicKey, viewerSeesHost.body.proof),
      true
    );
    assert.equal(
      verifyPairProof(pin, inviteId, "viewer", viewer.identity.publicKey, host.identity.publicKey, hostSeesViewer.body.proof),
      true
    );

    host.send({ type: "pair_confirm", to: viewer.identity.deviceId, body: { inviteId } });
    viewer.send({ type: "pair_confirm", to: host.identity.deviceId, body: { inviteId } });
    await host.wait((message) => message.type === "pair_complete");
    await viewer.wait((message) => message.type === "pair_complete");

    const sessionId = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId, actions: ["view_screen"] },
    });
    await host.wait((message) => message.type === "session_request");

    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId, sdp: "v=0", sdpSig: "nope" },
    });
    const blocked = await viewer.wait((message) => message.type === "error");
    assert.equal(blocked.body.code, "consent_required");

    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId, decision: "deny" },
    });
    const denied = await viewer.wait((message) => message.type === "session_consent");
    assert.equal(denied.body.decision, "deny");

    const secondSession = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: secondSession, actions: ["view_screen"] },
    });
    await host.wait((message) => message.type === "session_request" && message.body.sessionId === secondSession);
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: secondSession, decision: "allow" },
    });
    await viewer.wait((message) => message.type === "session_consent" && message.body.decision === "allow");
    viewer.send({
      type: "session_end",
      to: host.identity.deviceId,
      body: { sessionId: secondSession, reason: "viewer_stop" },
    });
    await host.wait((message) => message.type === "session_end");

    const reverseSession = randomId();
    host.send({
      type: "session_request",
      to: viewer.identity.deviceId,
      body: { sessionId: reverseSession, actions: ["view_screen", "control"] },
    });
    await viewer.wait((message) => message.type === "session_request" && message.body.sessionId === reverseSession);

    host.send({
      type: "session_offer",
      to: viewer.identity.deviceId,
      body: { sessionId: reverseSession, sdp: "v=0", sdpSig: "nope" },
    });
    const reverseBlocked = await host.wait((message) => message.type === "error" && message.body.code === "consent_required");
    assert.equal(reverseBlocked.body.code, "consent_required");

    viewer.send({
      type: "session_consent",
      to: host.identity.deviceId,
      body: { sessionId: reverseSession, decision: "deny" },
    });
    const reverseDenied = await host.wait((message) => message.type === "session_consent" && message.body.sessionId === reverseSession);
    assert.equal(reverseDenied.body.decision, "deny");

    const reverseAllowed = randomId();
    host.send({
      type: "session_request",
      to: viewer.identity.deviceId,
      body: { sessionId: reverseAllowed, actions: ["view_screen", "control"] },
    });
    await viewer.wait((message) => message.type === "session_request" && message.body.sessionId === reverseAllowed);
    viewer.send({
      type: "session_consent",
      to: host.identity.deviceId,
      body: { sessionId: reverseAllowed, decision: "allow" },
    });
    await host.wait((message) => message.type === "session_consent" && message.body.sessionId === reverseAllowed);
    host.send({
      type: "session_end",
      to: viewer.identity.deviceId,
      body: { sessionId: reverseAllowed, reason: "viewer_stop" },
    });
    await viewer.wait((message) => message.type === "session_end" && message.body.sessionId === reverseAllowed);

    const controlSession = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: controlSession, actions: ["view_screen", "control_input"] },
    });
    const controlAsk = await host.wait((message) => message.type === "session_request" && message.body.sessionId === controlSession);
    assert.deepEqual(controlAsk.body.actions, ["view_screen", "control_input"]);
    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: controlSession, sdp: "v=0", sdpSig: "nope" },
    });
    const controlBlocked = await viewer.wait((message) => message.type === "error");
    assert.equal(controlBlocked.body.code, "consent_required");
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: controlSession, decision: "allow", actions: ["view_screen", "control_input"] },
    });
    await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === controlSession);
    viewer.send({
      type: "session_end",
      to: host.identity.deviceId,
      body: { sessionId: controlSession, reason: "viewer_stop" },
    });
    await host.wait((message) => message.type === "session_end" && message.body.sessionId === controlSession);

    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: randomId(), actions: ["view_screen", "ring"] },
    });
    const unsupported = await viewer.wait((message) => message.type === "error");
    assert.equal(unsupported.body.code, "unsupported_action");

    const filesSession = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: filesSession, actions: ["files"] },
    });
    await host.wait((message) => message.type === "session_request" && message.body.sessionId === filesSession);
    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: filesSession, sdp: "v=0", sdpSig: "nope" },
    });
    const filesBlocked = await viewer.wait((message) => message.type === "error" && message.body.code === "consent_required");
    assert.equal(filesBlocked.body.code, "consent_required");
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: filesSession, decision: "deny" },
    });
    const filesDenied = await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === filesSession);
    assert.equal(filesDenied.body.decision, "deny");
    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: filesSession, sdp: "v=0", sdpSig: "nope" },
    });
    const afterDeny = await viewer.wait((message) => message.type === "error");
    assert.equal(afterDeny.body.code, "unknown_session");

    host.send({ type: "unpair", to: viewer.identity.deviceId, body: { peerId: viewer.identity.deviceId } });
    await host.wait((message) => message.type === "unpaired");
    await viewer.wait((message) => message.type === "unpaired");

    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: randomId(), actions: ["view_screen"] },
    });
    const afterUnpair = await viewer.wait((message) => message.type === "error");
    assert.equal(afterUnpair.body.code, "not_paired");

    host.close();
    viewer.close();
  });

  it("pairs two Android devices and holds a phone session until consent", async () => {
    const host = new DeviceClient({ name: "Pixel Host", platform: "android" });
    const viewer = new DeviceClient({ name: "Pixel Viewer", platform: "android" });
    await host.connect(url, server.pin);
    await viewer.connect(url, server.pin);

    const inviteId = randomId();
    const code = randomCode();
    const pin = "246810";
    host.send({
      type: "invite_register",
      body: { inviteId, code, expiresAt: Date.now() + 60_000 },
    });
    await host.wait((message) => message.type === "invite_registered");

    viewer.send({ type: "invite_lookup", body: { code } });
    const info = await viewer.wait((message) => message.type === "invite_info");
    assert.equal(info.body.hostId, host.identity.deviceId);
    assert.equal(info.body.hostPlatform, "android");

    viewer.send({
      type: "pair_request",
      to: host.identity.deviceId,
      body: { inviteId, viewerName: viewer.name, viewerPublicKey: viewer.identity.publicKey },
    });
    await host.wait((message) => message.type === "pair_request");

    const hostProof = pairProof(pin, inviteId, "host", host.identity.publicKey, viewer.identity.publicKey);
    const viewerProof = pairProof(pin, inviteId, "viewer", viewer.identity.publicKey, host.identity.publicKey);
    host.send({ type: "pair_proof", to: viewer.identity.deviceId, body: { inviteId, role: "host", proof: hostProof } });
    viewer.send({ type: "pair_proof", to: host.identity.deviceId, body: { inviteId, role: "viewer", proof: viewerProof } });
    await viewer.wait((message) => message.type === "pair_proof");
    await host.wait((message) => message.type === "pair_proof");
    host.send({ type: "pair_confirm", to: viewer.identity.deviceId, body: { inviteId } });
    viewer.send({ type: "pair_confirm", to: host.identity.deviceId, body: { inviteId } });
    const hostDone = await host.wait((message) => message.type === "pair_complete");
    await viewer.wait((message) => message.type === "pair_complete");
    assert.equal(hostDone.body.hostPlatform, "android");
    assert.equal(hostDone.body.viewerPlatform, "android");

    const sessionId = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId, actions: ["view_screen", "control"] },
    });
    const ask = await host.wait((message) => message.type === "session_request" && message.body.sessionId === sessionId);
    assert.deepEqual(ask.body.actions, ["view_screen", "control"]);

    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId, sdp: "v=0", sdpSig: "nope" },
    });
    const blocked = await viewer.wait((message) => message.type === "error" && message.body.code === "consent_required");
    assert.equal(blocked.body.code, "consent_required");

    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId, decision: "deny" },
    });
    const denied = await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === sessionId);
    assert.equal(denied.body.decision, "deny");

    const allowedId = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: allowedId, actions: ["view_screen", "control"] },
    });
    await host.wait((message) => message.type === "session_request" && message.body.sessionId === allowedId);
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: allowedId, decision: "allow" },
    });
    await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === allowedId);
    viewer.send({
      type: "session_end",
      to: host.identity.deviceId,
      body: { sessionId: allowedId, reason: "viewer_stop" },
    });
    await host.wait((message) => message.type === "session_end" && message.body.sessionId === allowedId);

    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: randomId(), actions: ["clipboard", "ring"] },
    });
    const unsupported = await viewer.wait((message) => message.type === "error" && message.body.code === "unsupported_action");
    assert.equal(unsupported.body.code, "unsupported_action");

    const clipSession = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: clipSession, actions: ["clipboard"] },
    });
    await host.wait((message) => message.type === "session_request" && message.body.sessionId === clipSession);
    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: clipSession, sdp: "v=0", sdpSig: "nope" },
    });
    const clipBlocked = await viewer.wait((message) => message.type === "error" && message.body.code === "consent_required");
    assert.equal(clipBlocked.body.code, "consent_required");
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: clipSession, decision: "deny" },
    });
    const clipDenied = await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === clipSession);
    assert.equal(clipDenied.body.decision, "deny");

    host.close();
    viewer.close();
  });

  it("rings a paired phone only after Allow, and a decline starts no hidden session", async () => {
    const host = new DeviceClient({ name: "Pixel Host", platform: "android" });
    const viewer = new DeviceClient({ name: "Desk PC", platform: "windows" });
    await host.connect(url, server.pin);
    await viewer.connect(url, server.pin);

    const inviteId = randomId();
    const code = randomCode();
    const pin = "112233";
    host.send({
      type: "invite_register",
      body: { inviteId, code, expiresAt: Date.now() + 60_000 },
    });
    await host.wait((message) => message.type === "invite_registered");
    viewer.send({ type: "invite_lookup", body: { code } });
    await viewer.wait((message) => message.type === "invite_info");
    viewer.send({
      type: "pair_request",
      to: host.identity.deviceId,
      body: { inviteId, viewerName: viewer.name, viewerPublicKey: viewer.identity.publicKey },
    });
    await host.wait((message) => message.type === "pair_request");
    const hostProof = pairProof(pin, inviteId, "host", host.identity.publicKey, viewer.identity.publicKey);
    const viewerProof = pairProof(pin, inviteId, "viewer", viewer.identity.publicKey, host.identity.publicKey);
    host.send({ type: "pair_proof", to: viewer.identity.deviceId, body: { inviteId, role: "host", proof: hostProof } });
    viewer.send({ type: "pair_proof", to: host.identity.deviceId, body: { inviteId, role: "viewer", proof: viewerProof } });
    await viewer.wait((message) => message.type === "pair_proof");
    await host.wait((message) => message.type === "pair_proof");
    host.send({ type: "pair_confirm", to: viewer.identity.deviceId, body: { inviteId } });
    viewer.send({ type: "pair_confirm", to: host.identity.deviceId, body: { inviteId } });
    await host.wait((message) => message.type === "pair_complete");
    await viewer.wait((message) => message.type === "pair_complete");

    const deniedId = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: deniedId, actions: ["ring"] },
    });
    const ask = await host.wait((message) => message.type === "session_request" && message.body.sessionId === deniedId);
    assert.deepEqual(ask.body.actions, ["ring"]);

    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: deniedId, sdp: "v=0", sdpSig: "nope" },
    });
    const blocked = await viewer.wait((message) => message.type === "error" && message.body.code === "consent_required");
    assert.equal(blocked.body.code, "consent_required");

    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: deniedId, decision: "deny" },
    });
    const denied = await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === deniedId);
    assert.equal(denied.body.decision, "deny");

    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: deniedId, sdp: "v=0", sdpSig: "nope" },
    });
    const afterDeny = await viewer.wait((message) => message.type === "error" && message.body.code === "unknown_session");
    assert.equal(afterDeny.body.code, "unknown_session");

    const allowedId = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: allowedId, actions: ["ring"] },
    });
    await host.wait((message) => message.type === "session_request" && message.body.sessionId === allowedId);
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: allowedId, decision: "allow" },
    });
    await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === allowedId);

    viewer.send({
      type: "session_offer",
      to: host.identity.deviceId,
      body: { sessionId: allowedId, sdp: "v=0", sdpSig: "nope" },
    });
    const noMedia = await viewer.wait((message) => message.type === "error" && message.body.code === "ring_has_no_media");
    assert.equal(noMedia.body.code, "ring_has_no_media");

    viewer.send({
      type: "session_end",
      to: host.identity.deviceId,
      body: { sessionId: allowedId, reason: "viewer_stop" },
    });
    await host.wait((message) => message.type === "session_end" && message.body.sessionId === allowedId);

    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: randomId(), actions: ["view_screen", "ring"] },
    });
    const mixed = await viewer.wait((message) => message.type === "error" && message.body.code === "unsupported_action");
    assert.equal(mixed.body.code, "unsupported_action");

    const clipSession = randomId();
    viewer.send({
      type: "session_request",
      to: host.identity.deviceId,
      body: { sessionId: clipSession, actions: ["clipboard"] },
    });
    await host.wait((message) => message.type === "session_request" && message.body.sessionId === clipSession);
    host.send({
      type: "session_consent",
      to: viewer.identity.deviceId,
      body: { sessionId: clipSession, decision: "deny" },
    });
    const clipDenied = await viewer.wait((message) => message.type === "session_consent" && message.body.sessionId === clipSession);
    assert.equal(clipDenied.body.decision, "deny");

    host.close();
    viewer.close();
  });

  it("rejects pairing when the PIN proof does not match", async () => {
    const host = new DeviceClient({ name: "Desk PC", platform: "windows" });
    const viewer = new DeviceClient({ name: "Phone", platform: "android" });
    await host.connect(url, server.pin);
    await viewer.connect(url, server.pin);
    const inviteId = randomId();
    const code = randomCode();
    host.send({
      type: "invite_register",
      body: { inviteId, code, expiresAt: Date.now() + 60_000 },
    });
    await host.wait((message) => message.type === "invite_registered");
    viewer.send({ type: "invite_lookup", body: { code } });
    await viewer.wait((message) => message.type === "invite_info");
    viewer.send({
      type: "pair_request",
      to: host.identity.deviceId,
      body: { inviteId },
    });
    await host.wait((message) => message.type === "pair_request");
    const badProof = pairProof("111111", inviteId, "viewer", viewer.identity.publicKey, host.identity.publicKey);
    viewer.send({
      type: "pair_proof",
      to: host.identity.deviceId,
      body: { inviteId, role: "viewer", proof: badProof },
    });
    const relayed = await host.wait((message) => message.type === "pair_proof");
    assert.equal(
      verifyPairProof("222222", inviteId, "viewer", viewer.identity.publicKey, host.identity.publicKey, relayed.body.proof),
      false
    );
    host.send({ type: "pair_reject", to: viewer.identity.deviceId, body: { inviteId, reason: "pin_mismatch" } });
    const rejected = await viewer.wait((message) => message.type === "pair_reject");
    assert.equal(rejected.body.reason, "pin_mismatch");
    host.close();
    viewer.close();
  });

  it("serves health over TLS 1.2+", async () => {
    const pin = await new Promise((resolve, reject) => {
      const socket = tls.connect(
        { host: "127.0.0.1", port: server.port, rejectUnauthorized: false, minVersion: "TLSv1.2" },
        () => {
          socket.write("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
        }
      );
      let data = "";
      socket.on("data", (chunk) => {
        data += chunk.toString("utf8");
      });
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
    });
    assert.match(pin, /FineDesk/);
    assert.match(pin, /finedesk\/1/);
  });
});
