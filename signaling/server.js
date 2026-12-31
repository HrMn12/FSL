"use strict";

const fs = require("fs");
const https = require("https");
const path = require("path");
const { WebSocketServer } = require("ws");
const {
  PROTOCOL_VERSION,
  PROTOCOL_NAME,
  DEFAULT_PORT,
  deviceIdFromPublicKey,
  fingerprintFromPublicKey,
  verifyEnvelope,
  normalizeSessionActions,
  sessionIsRing,
} = require("../protocol");
const { loadCertificate, listLanAddresses } = require("./certs");
const { loadOrCreateTurnSecret } = require("./turn-secret");
const { startTurnServer } = require("./turn-server");
const {
  DEFAULT_STUN_URLS,
  DEFAULT_TURN_TTL_SEC,
  parseUrlList,
  mintTurnCredential,
  publicIceConfig,
} = require("../protocol/ice");

function defaultDataDir() {
  if (process.env.FINEDESK_DATA) {
    return process.env.FINEDESK_DATA;
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "FineDesk", "signaling");
  }
  return path.join(process.env.HOME || process.cwd(), ".config", "FineDesk", "signaling");
}

function pairKey(a, b) {
  return [a, b].sort().join(":");
}

function send(ws, message) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(message));
  }
}

function serverMessage(type, body, to) {
  return {
    v: PROTOCOL_VERSION,
    type,
    from: "signaling",
    to: to || null,
    ts: Date.now(),
    body: body || {},
  };
}

async function startSignaling(options = {}) {
  const dataDir = options.dataDir || defaultDataDir();
  const port = options.port === 0 || options.port ? Number(options.port) : Number(process.env.FINEDESK_PORT || DEFAULT_PORT);
  const host = options.host || "0.0.0.0";
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const tls = loadCertificate(dataDir);
  const pairsPath = path.join(dataDir, "pairs.json");
  const stunUrls = parseUrlList(options.stunUrls || process.env.FINEDESK_STUN, DEFAULT_STUN_URLS);
  const turnSecret = loadOrCreateTurnSecret(dataDir, options.turnSecret || process.env.FINEDESK_TURN_SECRET);
  const turnTtl = Number(options.turnTtl || process.env.FINEDESK_TURN_TTL || DEFAULT_TURN_TTL_SEC);
  const turnWanted = options.turn === true || process.env.FINEDESK_TURN === "1" || Boolean(options.turnPort);
  let turn = null;
  if (turnWanted) {
    const advertised = (listLanAddresses()[0] || "127.0.0.1");
    try {
      turn = await startTurnServer({
        secret: turnSecret,
        host: options.turnHost || "0.0.0.0",
        port: options.turnPort === 0 || options.turnPort ? Number(options.turnPort) : Number(process.env.FINEDESK_TURN_PORT || 3478),
        advertisedAddress: advertised,
      });
    } catch (error) {
      if (options.turnRequired) {
        throw error;
      }
      turn = null;
    }
  }
  const turnUrls = parseUrlList(
    options.turnUrls || process.env.FINEDESK_TURN_URLS,
    turn ? [`turn:127.0.0.1:${turn.port}`, ...listLanAddresses().map((ip) => `turn:${ip}:${turn.port}`)] : []
  );

  function iceFor(deviceId) {
    const credential = turnUrls.length ? mintTurnCredential(turnSecret, deviceId, turnTtl) : null;
    return publicIceConfig({ stunUrls, turnUrls, credential });
  }

  const clients = new Map();
  const invitesByCode = new Map();
  const invitesById = new Map();
  const pendingPairs = new Map();
  const pairs = new Set(loadPairs(pairsPath));
  const sessions = new Map();

  function persistPairs() {
    fs.writeFileSync(pairsPath, JSON.stringify([...pairs]), { mode: 0o600 });
  }

  function isPaired(a, b) {
    return pairs.has(pairKey(a, b));
  }

  function clientById(id) {
    return clients.get(id) || null;
  }

  function broadcastPresence(deviceId) {
    const online = clients.has(deviceId);
    for (const [peerId, peer] of clients.entries()) {
      if (isPaired(deviceId, peerId)) {
        send(peer.ws, serverMessage("presence", { deviceId, online }, peerId));
      }
    }
  }

  function reject(ws, to, code, message) {
    send(ws, serverMessage("error", { code, message }, to));
  }

  const server = https.createServer(
    {
      key: tls.keyPem,
      cert: tls.certPem,
      minVersion: "TLSv1.2",
    },
    (req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, product: "FineDesk", protocol: PROTOCOL_NAME }));
        return;
      }
      if (req.url === "/pin") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ pin: tls.pin, protocol: PROTOCOL_NAME }));
        return;
      }
      res.writeHead(404);
      res.end();
    }
  );

  const wss = new WebSocketServer({ server, path: "/signal" });

  wss.on("connection", (ws) => {
    ws.deviceId = null;
    ws.on("message", (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        reject(ws, null, "bad_json", "Signaling message was not JSON.");
        return;
      }
      handleMessage(ws, message);
    });
    ws.on("close", () => {
      if (ws.deviceId && clients.get(ws.deviceId)?.ws === ws) {
        clients.delete(ws.deviceId);
        broadcastPresence(ws.deviceId);
      }
    });
  });

  function handleMessage(ws, message) {
    if (!message || message.v !== PROTOCOL_VERSION) {
      reject(ws, message && message.from, "protocol_mismatch", "This FineDesk build speaks finedesk/1 only.");
      return;
    }

    if (message.type === "hello") {
      handleHello(ws, message);
      return;
    }

    if (!ws.deviceId) {
      reject(ws, null, "hello_required", "Send hello before other signaling messages.");
      return;
    }

    const client = clients.get(ws.deviceId);
    if (!client || !verifyEnvelope(message, client.publicKey)) {
      reject(ws, ws.deviceId, "bad_signature", "Message signature check failed.");
      return;
    }

    switch (message.type) {
      case "invite_register":
        handleInviteRegister(client, message);
        break;
      case "invite_lookup":
        handleInviteLookup(client, message);
        break;
      case "invite_cancel":
        handleInviteCancel(client, message);
        break;
      case "pair_request":
      case "pair_proof":
      case "pair_confirm":
      case "pair_reject":
        handlePairRelay(client, message);
        break;
      case "unpair":
        handleUnpair(client, message);
        break;
      case "session_request":
      case "session_consent":
      case "session_offer":
      case "session_answer":
      case "ice":
      case "session_end":
        handleSessionRelay(client, message);
        break;
      case "ice_refresh":
        send(ws, serverMessage("ice_config", iceFor(client.deviceId), client.deviceId));
        break;
      case "ping":
        send(ws, serverMessage("pong", { t: message.body && message.body.t }, client.deviceId));
        break;
      default:
        reject(ws, client.deviceId, "unknown_type", `Unknown signaling type ${message.type}.`);
    }
  }

  function handleHello(ws, message) {
    const body = message.body || {};
    if (!body.publicKey || !body.deviceId || !body.name) {
      reject(ws, null, "bad_hello", "Hello requires deviceId, publicKey, and name.");
      return;
    }
    if (body.protocol && body.protocol !== PROTOCOL_NAME) {
      reject(ws, body.deviceId, "protocol_mismatch", "Peer protocol does not match finedesk/1.");
      return;
    }
    if (deviceIdFromPublicKey(body.publicKey) !== body.deviceId || message.from !== body.deviceId) {
      reject(ws, body.deviceId, "bad_identity", "Device id does not match the public key.");
      return;
    }
    if (!verifyEnvelope(message, body.publicKey)) {
      reject(ws, body.deviceId, "bad_signature", "Hello signature check failed.");
      return;
    }
    const previous = clients.get(body.deviceId);
    if (previous && previous.ws !== ws) {
      try {
        previous.ws.close();
      } catch {
        /* ignore */
      }
    }
    ws.deviceId = body.deviceId;
    clients.set(body.deviceId, {
      ws,
      deviceId: body.deviceId,
      publicKey: body.publicKey,
      name: String(body.name).slice(0, 64),
      platform: body.platform || "unknown",
      fingerprint: fingerprintFromPublicKey(body.publicKey),
    });
    send(
      ws,
      serverMessage(
        "hello_ok",
        {
          protocol: PROTOCOL_NAME,
          certPin: tls.pin,
          deviceId: body.deviceId,
          ice: iceFor(body.deviceId),
        },
        body.deviceId
      )
    );
    broadcastPresence(body.deviceId);
    for (const [peerId] of clients.entries()) {
      if (peerId !== body.deviceId && isPaired(body.deviceId, peerId)) {
        send(ws, serverMessage("presence", { deviceId: peerId, online: true }, body.deviceId));
      }
    }
  }

  function handleInviteRegister(client, message) {
    const { inviteId, code, expiresAt } = message.body || {};
    if (!inviteId || !code || !expiresAt) {
      reject(client.ws, client.deviceId, "bad_invite", "Invite needs inviteId, code, and expiresAt.");
      return;
    }
    if (expiresAt < Date.now()) {
      reject(client.ws, client.deviceId, "invite_expired", "Invitation already expired.");
      return;
    }
    const record = {
      inviteId,
      code: String(code).toUpperCase(),
      expiresAt,
      hostId: client.deviceId,
    };
    invitesByCode.set(record.code, record);
    invitesById.set(inviteId, record);
    send(client.ws, serverMessage("invite_registered", { inviteId, code: record.code, expiresAt }, client.deviceId));
  }

  function lookupInvite(codeOrId) {
    const now = Date.now();
    const record = invitesByCode.get(String(codeOrId || "").toUpperCase()) || invitesById.get(codeOrId);
    if (!record) {
      return { error: ["invite_unknown", "No current invitation matches that code."] };
    }
    if (record.expiresAt < now) {
      invitesByCode.delete(record.code);
      invitesById.delete(record.inviteId);
      return { error: ["invite_expired", "That invitation has expired."] };
    }
    const host = clientById(record.hostId);
    if (!host) {
      return { error: ["host_offline", "The inviting device is offline."] };
    }
    return { record, host };
  }

  function handleInviteLookup(client, message) {
    const found = lookupInvite(message.body && (message.body.code || message.body.inviteId));
    if (found.error) {
      reject(client.ws, client.deviceId, found.error[0], found.error[1]);
      return;
    }
    send(
      client.ws,
      serverMessage(
        "invite_info",
        {
          inviteId: found.record.inviteId,
          code: found.record.code,
          expiresAt: found.record.expiresAt,
          hostId: found.host.deviceId,
          hostName: found.host.name,
          hostPublicKey: found.host.publicKey,
          hostFingerprint: found.host.fingerprint,
          hostPlatform: found.host.platform,
        },
        client.deviceId
      )
    );
  }

  function handleInviteCancel(client, message) {
    const record = invitesById.get(message.body && message.body.inviteId);
    if (record && record.hostId === client.deviceId) {
      invitesByCode.delete(record.code);
      invitesById.delete(record.inviteId);
    }
  }

  function handlePairRelay(client, message) {
    const inviteId = message.body && message.body.inviteId;
    const record = invitesById.get(inviteId);
    if (!record || record.expiresAt < Date.now()) {
      reject(client.ws, client.deviceId, "invite_expired", "Pairing needs a current invitation.");
      return;
    }
    const peerId = message.to;
    if (!peerId) {
      reject(client.ws, client.deviceId, "missing_peer", "Pairing messages need a destination device.");
      return;
    }
    const allowed =
      (client.deviceId === record.hostId && peerId !== record.hostId) ||
      (peerId === record.hostId && client.deviceId !== record.hostId);
    if (!allowed) {
      reject(client.ws, client.deviceId, "pair_denied", "Pairing is limited to the inviting device and the joining device.");
      return;
    }

    if (message.type === "pair_request") {
      pendingPairs.set(inviteId, {
        inviteId,
        hostId: record.hostId,
        viewerId: client.deviceId,
        proofs: {},
        confirms: new Set(),
      });
    }

    const pending = pendingPairs.get(inviteId);
    if (!pending) {
      reject(client.ws, client.deviceId, "pair_missing", "No pairing is in progress for that invitation.");
      return;
    }

    if (message.type === "pair_proof") {
      pending.proofs[client.deviceId] = true;
    }

    if (message.type === "pair_reject") {
      pendingPairs.delete(inviteId);
      const peer = clientById(peerId);
      if (peer) {
        send(peer.ws, message);
      }
      return;
    }

    if (message.type === "pair_confirm") {
      pending.confirms.add(client.deviceId);
    }

    const peer = clientById(peerId);
    if (!peer) {
      reject(client.ws, client.deviceId, "peer_offline", "The other device is offline.");
      return;
    }
    send(peer.ws, message);

    if (
      pending.proofs[pending.hostId] &&
      pending.proofs[pending.viewerId] &&
      pending.confirms.has(pending.hostId) &&
      pending.confirms.has(pending.viewerId)
    ) {
      pairs.add(pairKey(pending.hostId, pending.viewerId));
      persistPairs();
      pendingPairs.delete(inviteId);
      invitesByCode.delete(record.code);
      invitesById.delete(record.inviteId);
      const host = clientById(pending.hostId);
      const viewer = clientById(pending.viewerId);
      const body = {
        inviteId,
        hostId: pending.hostId,
        viewerId: pending.viewerId,
        hostName: host ? host.name : "",
        viewerName: viewer ? viewer.name : "",
        hostPublicKey: host ? host.publicKey : "",
        viewerPublicKey: viewer ? viewer.publicKey : "",
        hostFingerprint: host ? host.fingerprint : "",
        viewerFingerprint: viewer ? viewer.fingerprint : "",
        hostPlatform: host ? host.platform : "",
        viewerPlatform: viewer ? viewer.platform : "",
      };
      if (host) {
        send(host.ws, serverMessage("pair_complete", body, host.deviceId));
      }
      if (viewer) {
        send(viewer.ws, serverMessage("pair_complete", body, viewer.deviceId));
      }
      if (host) {
        broadcastPresence(host.deviceId);
      }
      if (viewer) {
        broadcastPresence(viewer.deviceId);
      }
    }
  }

  function handleUnpair(client, message) {
    const peerId = message.to || (message.body && message.body.peerId);
    if (!peerId || !isPaired(client.deviceId, peerId)) {
      reject(client.ws, client.deviceId, "not_paired", "Those devices are not paired.");
      return;
    }
    pairs.delete(pairKey(client.deviceId, peerId));
    persistPairs();
    send(client.ws, serverMessage("unpaired", { peerId }, client.deviceId));
    const peer = clientById(peerId);
    if (peer) {
      send(peer.ws, serverMessage("unpaired", { peerId: client.deviceId }, peerId));
    }
  }

  function handleSessionRelay(client, message) {
    const peerId = message.to;
    if (!peerId || !isPaired(client.deviceId, peerId)) {
      reject(client.ws, client.deviceId, "not_paired", "A session needs a paired device.");
      return;
    }
    const sessionId = message.body && message.body.sessionId;
    if (!sessionId) {
      reject(client.ws, client.deviceId, "missing_session", "Session messages need a sessionId.");
      return;
    }

    if (message.type === "session_request") {
      const actions = normalizeSessionActions((message.body && message.body.actions) || []);
      if (!actions) {
        reject(
          client.ws,
          client.deviceId,
          "unsupported_action",
          "This FineDesk build allows view_screen, files, or clipboard, with optional control or control_input, or a ring-only session."
        );
        return;
      }
      sessions.set(sessionId, {
        sessionId,
        viewerId: client.deviceId,
        hostId: peerId,
        actions,
        allowed: false,
        actions,
      });
    }

    const session = sessions.get(sessionId);
    if (!session) {
      reject(client.ws, client.deviceId, "unknown_session", "That session is not active.");
      return;
    }
    if (client.deviceId !== session.viewerId && client.deviceId !== session.hostId) {
      reject(client.ws, client.deviceId, "session_denied", "This device is not part of the session.");
      return;
    }

    if (message.type === "session_consent") {
      const decision = message.body && message.body.decision;
      if (client.deviceId !== session.hostId || (decision !== "allow" && decision !== "deny")) {
        reject(client.ws, client.deviceId, "bad_consent", "Only the host can allow or deny.");
        return;
      }
      session.allowed = decision === "allow";
      if (decision === "deny") {
        sessions.delete(sessionId);
      }
    }

    if ((message.type === "session_offer" || message.type === "session_answer" || message.type === "ice") && !session.allowed) {
      reject(client.ws, client.deviceId, "consent_required", "Session setup waits for Allow on the host.");
      return;
    }

    if ((message.type === "session_offer" || message.type === "session_answer" || message.type === "ice") && sessionIsRing(session.actions)) {
      reject(client.ws, client.deviceId, "ring_has_no_media", "A ring session does not open screen, input, file, or clipboard channels.");
      return;
    }

    const peer = clientById(peerId);
    if (!peer) {
      reject(client.ws, client.deviceId, "peer_offline", "The other device is offline.");
      return;
    }
    send(peer.ws, message);

    if (message.type === "session_end") {
      sessions.delete(sessionId);
    }
  }

  return new Promise((resolve, reject) => {
    server.listen(port, host, () => {
      const address = server.address();
      resolve({
        port: address.port,
        host,
        pin: tls.pin,
        certPem: tls.certPem,
        lanAddresses: listLanAddresses(),
        dataDir,
        stunUrls,
        turnPort: turn ? turn.port : 0,
        turnEnabled: Boolean(turn),
        close: () =>
          new Promise(async (done) => {
            for (const client of clients.values()) {
              try {
                client.ws.terminate();
              } catch {
                /* ignore */
              }
            }
            wss.close();
            if (turn) {
              try {
                await turn.close();
              } catch {
                /* ignore */
              }
            }
            server.close(() => done());
          }),
      });
    });
    server.on("error", reject);
  });
}

function loadPairs(pairsPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(pairsPath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function main() {
  const started = await startSignaling();
  const urls = ["127.0.0.1", ...started.lanAddresses].map((ip) => `wss://${ip}:${started.port}/signal`);
  process.stdout.write(`FineDesk signaling listening with TLS\n`);
  process.stdout.write(`Certificate pin: ${started.pin}\n`);
  process.stdout.write(`STUN: ${(started.stunUrls || []).join(", ")}\n`);
  if (started.turnEnabled) {
    process.stdout.write(`TURN listening on UDP ${started.turnPort} with time-limited credentials\n`);
  } else {
    process.stdout.write(`TURN is off. Set FINEDESK_TURN=1 to host FineDesk TURN, or set FINEDESK_TURN_URLS for your own TURN.\n`);
  }
  for (const url of urls) {
    process.stdout.write(`  ${url}\n`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  startSignaling,
  defaultDataDir,
};
