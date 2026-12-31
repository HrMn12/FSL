"use strict";

const { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, safeStorage } = require("electron");
const os = require("os");
const path = require("path");
const QRCode = require("qrcode");
const {
  DEFAULT_PORT,
  randomCode,
  randomId,
  inviteUri,
  pairProof,
  verifyPairProof,
  fingerprintFromPublicKey,
  deviceIdFromPublicKey,
  verifySdp,
  signSdp,
  verifyEnvelope,
  normalizeSessionActions,
  sessionAllowsControl,
  sessionAllowsFiles,
  sessionAllowsClipboard,
  sessionHasView,
  sessionIsDataOnly,
  sessionIsRing,
  ACTION_VIEW,
} = require("../protocol");
const { startSignaling } = require("../signaling/server");
const { listLanAddresses } = require("../signaling/certs");
const store = require("./src/store");
const { SignalClient } = require("./src/signal-client");
const { InputController } = require("./src/input-controller");
const { createHostInput } = require("./src/host-input");
const { ShareSession } = require("./src/share-session");
const { ICE_FAIL_MESSAGE, iceServersFromConfig, DEFAULT_STUN_URLS } = require("../protocol");

let mainWindow = null;
let signaling = null;
let client = null;
let identity = null;
let pendingInvite = null;
let pendingPair = null;
let pendingSession = null;
let activeSession = null;
let pendingOffer = null;
let pendingViewer = null;
let activeViewer = null;
const iceQueue = [];
const logLines = [];
const online = new Set();
const hostInput = createHostInput();
const inputController = new InputController({
  injector: hostInput.injector,
  probe: hostInput.probe,
});
const shareSession = new ShareSession();
let shareFolder = "";
let iceConfig = { stun: DEFAULT_STUN_URLS.slice(), turn: null, iceServers: DEFAULT_STUN_URLS.map((url) => ({ urls: url })), failMessage: ICE_FAIL_MESSAGE };

function log(line) {
  const stamp = new Date().toLocaleTimeString();
  logLines.unshift(`${stamp}  ${line}`);
  if (logLines.length > 80) {
    logLines.pop();
  }
  pushState();
}

function snapshot() {
  const lan = listLanAddresses()[0] || "127.0.0.1";
  const port = signaling ? signaling.port : DEFAULT_PORT;
  return {
    identity,
    signalingReady: Boolean(signaling && client),
    status: signaling ? "Signaling started" : "Starting signaling",
    signalingUrl: `wss://${lan}:${port}/signal`,
    certPin: signaling ? signaling.pin : "",
    peers: store.loadTrust().peers.map((peer) => ({
      ...peer,
      online: online.has(peer.deviceId),
    })),
    invite: pendingInvite
      ? {
          code: pendingInvite.code,
          qrDataUrl: pendingInvite.qrDataUrl,
        }
      : null,
    pendingPair: pendingPair
      ? {
          name: pendingPair.name,
          fingerprint: pendingPair.fingerprint,
          readyToConfirm: pendingPair.proofOk,
        }
      : null,
    pendingSession: pendingSession
      ? {
          name: pendingSession.name,
          sessionId: pendingSession.sessionId,
          actions: pendingSession.actions,
          control: sessionAllowsControl(pendingSession.actions),
          files: sessionAllowsFiles(pendingSession.actions),
          clipboard: sessionAllowsClipboard(pendingSession.actions),
          view: sessionHasView(pendingSession.actions),
        }
      : null,
    activeSession: activeSession
      ? {
          name: activeSession.name,
          sessionId: activeSession.sessionId,
          actions: activeSession.actions,
          control: sessionAllowsControl(activeSession.actions),
          files: sessionAllowsFiles(activeSession.actions),
          clipboard: sessionAllowsClipboard(activeSession.actions),
          view: sessionHasView(activeSession.actions),
        }
      : null,
    pendingViewer: pendingViewer
      ? {
          name: pendingViewer.name,
          sessionId: pendingViewer.sessionId,
          control: pendingViewer.control,
          files: Boolean(pendingViewer.files),
          clipboard: Boolean(pendingViewer.clipboard),
          view: pendingViewer.view !== false,
          ring: Boolean(pendingViewer.ring),
        }
      : null,
    activeViewer: activeViewer
      ? {
          name: activeViewer.name,
          sessionId: activeViewer.sessionId,
          control: activeViewer.control,
          files: Boolean(activeViewer.files),
          clipboard: Boolean(activeViewer.clipboard),
          view: activeViewer.view !== false,
          ring: Boolean(activeViewer.ring),
        }
      : null,
    shareFolder,
    pendingClipboard: shareSession.pendingClipboard(),
    iceServers: iceConfig.iceServers,
    iceStatus: iceStatusText(),
    iceFailMessage: ICE_FAIL_MESSAGE,
    log: logLines,
  };
}

function iceStatusText() {
  const stun = (iceConfig.stun || []).join(", ") || "STUN unset";
  if (iceConfig.turn && iceConfig.turn.urls) {
    return `STUN ${stun}; owner TURN with time-limited credentials`;
  }
  return `STUN ${stun}; TURN off`;
}

function pushState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("finedesk:event", { type: "state", state: snapshot() });
  }
}

function emit(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("finedesk:event", payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 760,
    title: "FineDesk",
    backgroundColor: "#10151c",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

async function boot() {
  identity = store.loadIdentity(safeStorage);
  shareFolder = store.loadSettings().shareFolder;
  const dataDir = path.join(store.dataRoot(), "signaling");
  signaling = await startSignaling({
    dataDir,
    port: Number(process.env.FINEDESK_PORT || DEFAULT_PORT),
    host: "0.0.0.0",
    turn: process.env.FINEDESK_TURN !== "0",
  });
  client = new SignalClient(identity);
  client.onMessage(onSignal);
  client.onStatus((status) => {
    if (status === "dropped") {
      log("Signaling dropped. The current session stopped. Control is not restored on reconnect.");
      endSession("signaling_dropped", false);
    }
    if (status === "reconnecting") {
      log("Reconnecting to private TLS signaling. Start a new session after it returns.");
    }
    if (status === "reconnected") {
      log("Signaling reconnected. A new session still needs Allow. Input was not restored.");
    }
    pushState();
  });
  const localUrl = `wss://127.0.0.1:${signaling.port}/signal`;
  await client.connect(localUrl, signaling.pin);
  log(`Signaling listening on port ${signaling.port}`);
  log(`Certificate pin ${signaling.pin}`);
  if (signaling.turnEnabled) {
    log(`Owner TURN listening on UDP ${signaling.turnPort}`);
  } else {
    log("TURN is off. STUN is still used for NAT traversal.");
  }
  pushState();
}

function peerName(deviceId) {
  const trusted = store.loadTrust().peers.find((peer) => peer.deviceId === deviceId);
  if (trusted) {
    return trusted.name;
  }
  if (pendingPair && pendingPair.deviceId === deviceId) {
    return pendingPair.name;
  }
  return deviceId;
}

function onSignal(message) {
  if (message.type === "hello_ok" || message.type === "ice_config") {
    if (message.body && message.body.ice) {
      iceConfig = message.body.ice;
    } else if (message.type === "ice_config" && message.body) {
      iceConfig = message.body;
    }
    if (iceConfig && iceConfig.iceServers) {
      iceConfig.iceServers = iceServersFromConfig(iceConfig);
    }
    pushState();
    return;
  }
  if (message.type === "invite_registered" || message.type === "pong") {
    return;
  }
  if (message.from && message.from !== "signaling") {
    const peerKey =
      (message.type === "pair_request" && message.body && message.body.viewerPublicKey) ||
      (pendingPair && pendingPair.deviceId === message.from && pendingPair.publicKey) ||
      (store.loadTrust().peers.find((peer) => peer.deviceId === message.from) || {}).publicKey;
    if (!peerKey || !verifyEnvelope(message, peerKey)) {
      log("Dropped a signaling message with a bad signature.");
      return;
    }
  }
  switch (message.type) {
    case "pair_request":
      handlePairRequest(message);
      break;
    case "pair_proof":
      handlePairProof(message);
      break;
    case "pair_confirm":
      if (pendingPair) {
        pendingPair.peerConfirmed = true;
        log(`${pendingPair.name} confirmed the fingerprints.`);
      }
      break;
    case "pair_reject":
      log("Pairing was rejected.");
      pendingPair = null;
      pushState();
      break;
    case "pair_complete":
      handlePairComplete(message);
      break;
    case "presence":
      if (message.body.online) {
        online.add(message.body.deviceId);
      } else {
        online.delete(message.body.deviceId);
      }
      pushState();
      break;
    case "unpaired":
      store.removePeer(message.body.peerId);
      log("A paired device unpaired.");
      endSession("unpaired", false);
      break;
    case "session_request":
      handleSessionRequest(message);
      break;
    case "session_consent":
      handleSessionConsent(message);
      break;
    case "session_offer":
      handleSessionOffer(message);
      break;
    case "session_answer":
      handleSessionAnswer(message);
      break;
    case "ice":
      handleIce(message);
      break;
    case "session_end":
      log(`Session ended: ${message.body.reason || "stop"}`);
      endSession(message.body.reason || "remote_stop", false);
      break;
    case "error":
      log(`Signaling error: ${message.body.message}`);
      break;
    default:
      break;
  }
}

function handlePairRequest(message) {
  if (!pendingInvite || message.body.inviteId !== pendingInvite.inviteId) {
    client.send({
      type: "pair_reject",
      to: message.from,
      body: { inviteId: message.body.inviteId, reason: "no_invite" },
    });
    return;
  }
  const publicKey = message.body.viewerPublicKey;
  if (!publicKey || deviceIdFromPublicKey(publicKey) !== message.from) {
    client.send({
      type: "pair_reject",
      to: message.from,
      body: { inviteId: pendingInvite.inviteId, reason: "bad_identity" },
    });
    return;
  }
  pendingPair = {
    deviceId: message.from,
    name: message.body.viewerName || "Android phone",
    publicKey,
    fingerprint: fingerprintFromPublicKey(publicKey),
    proofOk: false,
    localConfirmed: false,
    peerConfirmed: false,
  };
  client.send({
    type: "pair_proof",
    to: message.from,
    body: {
      inviteId: pendingInvite.inviteId,
      role: "host",
      proof: pairProof(pendingInvite.pin, pendingInvite.inviteId, "host", identity.publicKey, publicKey),
      hostPublicKey: identity.publicKey,
      hostFingerprint: identity.fingerprint,
      hostName: identity.name,
    },
  });
  log(`Pairing request from ${pendingPair.name}.`);
  pushState();
}

function handlePairProof(message) {
  if (!pendingPair || !pendingInvite) {
    return;
  }
  const ok = verifyPairProof(
    pendingInvite.pin,
    pendingInvite.inviteId,
    "viewer",
    pendingPair.publicKey,
    identity.publicKey,
    message.body.proof
  );
  if (!ok) {
    client.send({
      type: "pair_reject",
      to: pendingPair.deviceId,
      body: { inviteId: pendingInvite.inviteId, reason: "pin_mismatch" },
    });
    log("Pairing PIN check failed.");
    pendingPair = null;
    pushState();
    return;
  }
  pendingPair.proofOk = true;
  log("Pairing PIN matched. Confirm the phone fingerprint.");
  pushState();
}

function handlePairComplete(message) {
  const viewerId = message.body.viewerId;
  const peer = {
    deviceId: viewerId,
    name: message.body.viewerName || (pendingPair && pendingPair.name) || "Android phone",
    publicKey: message.body.viewerPublicKey || (pendingPair && pendingPair.publicKey),
    fingerprint: message.body.viewerFingerprint || (pendingPair && pendingPair.fingerprint),
    platform: message.body.viewerPlatform || "android",
    pairedAt: Date.now(),
  };
  store.upsertPeer(peer);
  pendingPair = null;
  pendingInvite = null;
  log(`Paired with ${peer.name}.`);
  pushState();
}

function handleSessionRequest(message) {
  if (!store.isTrusted(message.from)) {
    client.send({
      type: "session_end",
      to: message.from,
      body: { sessionId: message.body.sessionId, reason: "not_paired" },
    });
    return;
  }
  if (activeSession || pendingSession || activeViewer || pendingViewer) {
    client.send({
      type: "session_end",
      to: message.from,
      body: { sessionId: message.body.sessionId, reason: "busy" },
    });
    return;
  }
  const actions = normalizeSessionActions(message.body.actions || [ACTION_VIEW]);
  if (!actions) {
    client.send({
      type: "session_end",
      to: message.from,
      body: { sessionId: message.body.sessionId, reason: "unsupported_action" },
    });
    return;
  }
  if (sessionIsRing(actions)) {
    client.send({
      type: "session_end",
      to: message.from,
      body: { sessionId: message.body.sessionId, reason: "ring_not_available" },
    });
    log("Refused a ring request. This PC cannot be rung.");
    return;
  }
  pendingSession = {
    sessionId: message.body.sessionId,
    deviceId: message.from,
    name: peerName(message.from),
    actions,
  };
  log(`${pendingSession.name} asked to ${describeActions(actions)} on this PC.`);
  pushState();
}

function describeActions(actions) {
  const parts = [];
  if (sessionHasView(actions) && sessionAllowsControl(actions)) {
    parts.push("view and control");
  } else if (sessionHasView(actions)) {
    parts.push("view this screen");
  }
  if (sessionAllowsFiles(actions)) {
    parts.push("browse and transfer files");
  }
  if (sessionAllowsClipboard(actions)) {
    parts.push("copy or paste clipboard text");
  }
  return parts.join(", ") || "start a session";
}

function handleSessionConsent(message) {
  if (!pendingViewer || pendingViewer.sessionId !== message.body.sessionId || pendingViewer.deviceId !== message.from) {
    return;
  }
  if (message.body.decision === "deny") {
    log(
      pendingViewer.ring
        ? `${pendingViewer.name} denied the ring. No session started.`
        : `${pendingViewer.name} denied the session. No capture or transfer started.`
    );
    pendingViewer = null;
    emit({ type: "viewer-stop" });
    pushState();
    return;
  }
  if (message.body.decision !== "allow") {
    return;
  }
  activeViewer = { ...pendingViewer, answerSet: false };
  pendingViewer = null;
  if (activeViewer.ring) {
    log(`${activeViewer.name} allowed the ring.`);
    pushState();
    return;
  }
  if (sessionAllowsFiles(activeViewer.actions) || sessionAllowsClipboard(activeViewer.actions)) {
    shareSession.start({ folder: shareFolder, actions: activeViewer.actions });
  }
  if (sessionHasView(activeViewer.actions)) {
    log(`${activeViewer.name} allowed the phone session. Waiting for the Android capture prompt.`);
  } else {
    log(`${activeViewer.name} allowed files or clipboard.`);
  }
  emit({
    type: "viewer-start",
    session: {
      name: activeViewer.name,
      control: activeViewer.control,
      files: Boolean(activeViewer.files),
      clipboard: Boolean(activeViewer.clipboard),
      view: activeViewer.view !== false,
    },
  });
  pushState();
}

function handleSessionAnswer(message) {
  if (!activeViewer || activeViewer.sessionId !== message.body.sessionId || activeViewer.deviceId !== message.from) {
    return;
  }
  if (activeViewer.ring) {
    log("Ignored a screen answer during a ring session.");
    endViewer("unexpected_media", true);
    return;
  }
  const peer = store.loadTrust().peers.find((item) => item.deviceId === activeViewer.deviceId);
  if (!peer || !verifySdp(peer.publicKey, message.body.sdp, message.body.sdpSig)) {
    log("Rejected a phone answer with a bad SDP signature.");
    endViewer("bad_sdp", true);
    return;
  }
  activeViewer.answerSet = true;
  emit({
    type: "rtc-answer",
    answer: { sdp: message.body.sdp, iceQueue: iceQueue.splice(0, iceQueue.length) },
  });
}

function handleSessionOffer(message) {
  if (!activeSession || activeSession.sessionId !== message.body.sessionId) {
    return;
  }
  const peer = store.loadTrust().peers.find((item) => item.deviceId === activeSession.deviceId);
  if (!peer || !verifySdp(peer.publicKey, message.body.sdp, message.body.sdpSig)) {
    log("Rejected a session offer with a bad SDP signature.");
    endSession("bad_sdp", true);
    return;
  }
  pendingOffer = {
    sdp: message.body.sdp,
    iceQueue: iceQueue.splice(0, iceQueue.length),
    actions: activeSession.actions,
    view: sessionHasView(activeSession.actions),
    files: sessionAllowsFiles(activeSession.actions),
    clipboard: sessionAllowsClipboard(activeSession.actions),
  };
  emit({ type: "rtc-offer", offer: pendingOffer });
}

function handleIce(message) {
  const candidate = {
    candidate: message.body.candidate,
    sdpMid: message.body.sdpMid,
    sdpMLineIndex: message.body.sdpMLineIndex,
  };
  if (activeViewer && activeViewer.sessionId === message.body.sessionId) {
    if (!activeViewer.answerSet) {
      iceQueue.push(candidate);
      return;
    }
    emit({ type: "rtc-ice", candidate });
    return;
  }
  if (!pendingOffer && !(activeSession && activeSession.answerSent)) {
    iceQueue.push(candidate);
    return;
  }
  emit({ type: "rtc-ice", candidate });
}

function currentPeerSession() {
  return activeSession || pendingSession || activeViewer || pendingViewer;
}

function endViewer(reason, notifyPeer) {
  if (notifyPeer && (activeViewer || pendingViewer) && client) {
    const session = activeViewer || pendingViewer;
    try {
      client.send({
        type: "session_end",
        to: session.deviceId,
        body: { sessionId: session.sessionId, reason },
      });
    } catch {
      /* ignore */
    }
  }
  pendingViewer = null;
  activeViewer = null;
  iceQueue.length = 0;
  shareSession.stop();
  emit({ type: "viewer-stop" });
  pushState();
}

function endSession(reason, notifyPeer) {
  if (activeViewer || pendingViewer) {
    endViewer(reason, notifyPeer);
    return;
  }
  if (notifyPeer && (activeSession || pendingSession) && client) {
    const session = activeSession || pendingSession;
    try {
      client.send({
        type: "session_end",
        to: session.deviceId,
        body: { sessionId: session.sessionId, reason },
      });
    } catch {
      /* ignore */
    }
  }
  pendingSession = null;
  activeSession = null;
  pendingOffer = null;
  iceQueue.length = 0;
  shareSession.stop();
  inputController.clearSession();
  Promise.resolve(inputController.release())
    .then(() => hostInput.stop())
    .catch(() => {});
  emit({ type: "rtc-stop" });
  pushState();
}

ipcMain.handle("state:get", () => snapshot());

ipcMain.handle("invite:create", async (_event, pin) => {
  const clean = String(pin || "").trim();
  if (clean.length < 6) {
    throw new Error("Choose a pairing PIN with at least 6 characters.");
  }
  const inviteId = randomId();
  const code = randomCode();
  const expiresAt = Date.now() + 10 * 60 * 1000;
  const lan = listLanAddresses()[0] || "127.0.0.1";
  const payload = {
    v: 1,
    app: "FineDesk",
    code,
    inviteId,
    hostId: identity.deviceId,
    hostName: identity.name,
    hostFingerprint: identity.fingerprint,
    signaling: `wss://${lan}:${signaling.port}/signal`,
    certPin: signaling.pin,
    expiresAt,
  };
  const qrDataUrl = await QRCode.toDataURL(inviteUri(payload), { margin: 1, width: 240 });
  pendingInvite = { inviteId, code, expiresAt, pin: clean, qrDataUrl, payload };
  client.send({ type: "invite_register", body: { inviteId, code, expiresAt } });
  log(`Invitation ${code} created.`);
  pushState();
  return snapshot();
});

ipcMain.handle("invite:cancel", () => {
  if (pendingInvite) {
    client.send({ type: "invite_cancel", body: { inviteId: pendingInvite.inviteId } });
  }
  pendingInvite = null;
  pendingPair = null;
  pushState();
});

ipcMain.handle("pair:confirm", () => {
  if (!pendingPair || !pendingInvite || !pendingPair.proofOk) {
    return;
  }
  pendingPair.localConfirmed = true;
  client.send({
    type: "pair_confirm",
    to: pendingPair.deviceId,
    body: { inviteId: pendingInvite.inviteId },
  });
  log("Confirmed the phone fingerprint.");
});

ipcMain.handle("pair:reject", () => {
  if (pendingPair && pendingInvite) {
    client.send({
      type: "pair_reject",
      to: pendingPair.deviceId,
      body: { inviteId: pendingInvite.inviteId, reason: "rejected" },
    });
  }
  pendingPair = null;
  log("Pairing rejected on this PC.");
  pushState();
});

ipcMain.handle("pair:unpair", (_event, deviceId) => {
  client.send({ type: "unpair", to: deviceId, body: { peerId: deviceId } });
  store.removePeer(deviceId);
  log("Unpaired a device.");
  endSession("unpaired", true);
});

ipcMain.handle("session:allow", async () => {
  if (!pendingSession) {
    return;
  }
  activeSession = { ...pendingSession, answerSent: false };
  pendingSession = null;
  inputController.setSession({
    sessionId: activeSession.sessionId,
    actions: activeSession.actions,
    active: true,
  });
  if (sessionAllowsFiles(activeSession.actions) || sessionAllowsClipboard(activeSession.actions)) {
    shareSession.start({ folder: shareFolder, actions: activeSession.actions });
  }
  if (sessionAllowsControl(activeSession.actions)) {
    try {
      await hostInput.start();
    } catch (error) {
      log(`Input helper failed to start: ${error.message}`);
    }
  }
  client.send({
    type: "session_consent",
    to: activeSession.deviceId,
    body: {
      sessionId: activeSession.sessionId,
      decision: "allow",
      actions: activeSession.actions,
    },
  });
  log(`Allowed ${describeActions(activeSession.actions)} for ${activeSession.name}.`);
  if (sessionIsDataOnly(activeSession.actions)) {
    emit({
      type: "share-host",
      session: {
        name: activeSession.name,
        files: sessionAllowsFiles(activeSession.actions),
        clipboard: sessionAllowsClipboard(activeSession.actions),
      },
    });
  }
  pushState();
});

ipcMain.handle("session:deny", () => {
  if (!pendingSession) {
    return;
  }
  client.send({
    type: "session_consent",
    to: pendingSession.deviceId,
    body: { sessionId: pendingSession.sessionId, decision: "deny" },
  });
  log(`Denied the session for ${pendingSession.name}. No capture, input, file, or clipboard transfer started.`);
  pendingSession = null;
  shareSession.stop();
  pushState();
});

ipcMain.handle("session:stop", () => {
  log("Stopped the session on this PC.");
  endSession(activeViewer || pendingViewer ? "viewer_stop" : "host_stop", true);
});

ipcMain.handle("session:view-phone", (_event, payload) => {
  const deviceId = payload && payload.deviceId;
  const control = Boolean(payload && payload.control);
  const peer = store.loadTrust().peers.find((item) => item.deviceId === deviceId);
  if (!peer) {
    throw new Error("Pair a phone before viewing it.");
  }
  if (currentPeerSession()) {
    throw new Error("Stop the current session first.");
  }
  const actions = control ? ["view_screen", "control"] : ["view_screen"];
  if (!normalizeSessionActions(actions)) {
    throw new Error("That phone session is not allowed.");
  }
  const sessionId = randomId();
  pendingViewer = {
    sessionId,
    deviceId: peer.deviceId,
    name: peer.name,
    control,
    files: false,
    clipboard: false,
    view: true,
    ring: false,
    actions,
  };
  client.send({
    type: "session_request",
    to: peer.deviceId,
    body: { sessionId, actions },
  });
  log(`Asked ${peer.name} to share the phone screen.`);
  pushState();
});

ipcMain.handle("session:share", (_event, payload) => {
  const deviceId = payload && payload.deviceId;
  const files = Boolean(payload && payload.files);
  const clip = Boolean(payload && payload.clipboard);
  const peer = store.loadTrust().peers.find((item) => item.deviceId === deviceId);
  if (!peer) {
    throw new Error("Pair a device before opening files or clipboard.");
  }
  if (currentPeerSession()) {
    throw new Error("Stop the current session first.");
  }
  const actions = [];
  if (files) {
    actions.push("files");
  }
  if (clip) {
    actions.push("clipboard");
  }
  if (!normalizeSessionActions(actions)) {
    throw new Error("That files or clipboard session is not allowed.");
  }
  const sessionId = randomId();
  pendingViewer = {
    sessionId,
    deviceId: peer.deviceId,
    name: peer.name,
    control: false,
    files,
    clipboard: clip,
    view: false,
    ring: false,
    actions,
  };
  client.send({
    type: "session_request",
    to: peer.deviceId,
    body: { sessionId, actions },
  });
  log(`Asked ${peer.name} to allow ${describeActions(actions)}.`);
  pushState();
});

ipcMain.handle("session:ring-phone", (_event, payload) => {
  const deviceId = payload && payload.deviceId;
  const peer = store.loadTrust().peers.find((item) => item.deviceId === deviceId);
  if (!peer) {
    throw new Error("Pair a phone before ringing it.");
  }
  if (peer.platform && peer.platform !== "android") {
    throw new Error("Ring is only available for a paired phone or tablet.");
  }
  if (currentPeerSession()) {
    throw new Error("Stop the current session first.");
  }
  const actions = ["ring"];
  if (!sessionIsRing(actions)) {
    throw new Error("That ring request is not allowed.");
  }
  const sessionId = randomId();
  pendingViewer = {
    sessionId,
    deviceId: peer.deviceId,
    name: peer.name,
    control: false,
    files: false,
    clipboard: false,
    view: false,
    ring: true,
    actions,
  };
  client.send({
    type: "session_request",
    to: peer.deviceId,
    body: { sessionId, actions },
  });
  log(`Asked ${peer.name} to ring.`);
  pushState();
});

ipcMain.handle("folder:choose", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose the FineDesk folder",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) {
    return snapshot();
  }
  shareFolder = store.saveSettings({ shareFolder: result.filePaths[0] }).shareFolder;
  shareSession.setFolder(shareFolder);
  log(`Files will use ${shareFolder}.`);
  pushState();
  return snapshot();
});

ipcMain.handle("files:local-list", (_event, rel) => shareSession.listLocal(rel || ""));
ipcMain.handle("files:list-remote", (_event, payload) => shareSession.listRemote(payload.id, payload.path || ""));
ipcMain.handle("files:pull", (_event, payload) => shareSession.pullRemote(payload.id, payload.path));
ipcMain.handle("files:push", (_event, payload) => shareSession.pushLocal(payload.id, payload.path, payload.dest || ""));
ipcMain.handle("files:incoming", (_event, payload) => shareSession.handleFiles(payload));
ipcMain.handle("clipboard:read", () => ({ text: clipboard.readText() || "" }));
ipcMain.handle("clipboard:copy", (_event, payload) => shareSession.copyClipboard(payload.id, payload.text));
ipcMain.handle("clipboard:incoming", (_event, payload) => shareSession.handleClipboard(payload));
ipcMain.handle("clipboard:paste", () => {
  const pasted = shareSession.pasteClipboard();
  if (pasted.ok) {
    clipboard.writeText(pasted.text);
    log("Pasted clipboard text from the paired device.");
    pushState();
  }
  return pasted;
});

ipcMain.handle("input:event", async (_event, payload) => {
  if (!activeSession) {
    return { ok: false, reason: "no_session" };
  }
  const result = await inputController.handle(payload);
  if (!result.ok && result.reason && result.reason !== "rate_limited" && result.reason !== inputController.lastLogged) {
    if (["lock_screen", "secure_desktop", "uac", "credential_ui", "credential_field", "control_not_allowed"].includes(result.reason)) {
      log(`Ignored remote input: ${result.reason.replace(/_/g, " ")}.`);
      inputController.lastLogged = result.reason;
    }
  }
  if (result.ok) {
    inputController.lastLogged = "";
  }
  return result;
});

ipcMain.handle("capture:source", async () => {
  const sources = await desktopCapturer.getSources({ types: ["screen"] });
  if (!sources.length) {
    throw new Error("No desktop source is available to capture.");
  }
  return { id: sources[0].id, name: sources[0].name };
});

ipcMain.handle("rtc:answer", (_event, payload) => {
  if (!activeSession) {
    return;
  }
  client.send({
    type: "session_answer",
    to: activeSession.deviceId,
    body: {
      sessionId: activeSession.sessionId,
      sdp: payload.sdp,
      sdpSig: signSdp(identity, payload.sdp),
    },
  });
  activeSession.answerSent = true;
  log("Sent the screen answer to the phone.");
});

ipcMain.handle("rtc:offer", (_event, payload) => {
  if (!activeViewer) {
    return;
  }
  client.send({
    type: "session_offer",
    to: activeViewer.deviceId,
    body: {
      sessionId: activeViewer.sessionId,
      sdp: payload.sdp,
      sdpSig: signSdp(identity, payload.sdp),
    },
  });
  log("Sent a phone-view offer.");
});

ipcMain.handle("rtc:ice", (_event, payload) => {
  const session = activeSession || activeViewer;
  if (!session) {
    return;
  }
  client.send({
    type: "ice",
    to: session.deviceId,
    body: {
      sessionId: session.sessionId,
      candidate: payload.candidate,
      sdpMid: payload.sdpMid,
      sdpMLineIndex: payload.sdpMLineIndex,
    },
  });
});

app.whenReady().then(async () => {
  createWindow();
  try {
    await boot();
  } catch (error) {
    log(`Startup failed: ${error.message}`);
  }
});

app.on("window-all-closed", () => {
  inputController.clearSession();
  Promise.resolve(hostInput.stop()).catch(() => {});
  if (client) {
    client.close();
  }
  if (signaling) {
    signaling.close();
  }
  app.quit();
});
