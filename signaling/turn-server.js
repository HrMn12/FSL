"use strict";

const crypto = require("crypto");
const dgram = require("dgram");
const {
  METHOD,
  CLASS,
  ATTR,
  messageType,
  encodeStun,
  decodeStun,
  findAttr,
  attrText,
  encodeXorAddress,
  decodeXorAddress,
  longTermKey,
  addMessageIntegrity,
  checkMessageIntegrity,
  encodeError,
  encodeChannelData,
  decodeChannelData,
  randomNonce,
} = require("./stun-codec");
const { verifyTurnCredential } = require("../protocol/ice");

const REALM = "finedesk";
const DEFAULT_LIFETIME = 600;

function keyOf(rinfo) {
  return `${rinfo.address}:${rinfo.port}`;
}

function startTurnServer(options = {}) {
  const secret = options.secret;
  if (!secret) {
    return Promise.reject(new Error("TURN needs a host secret."));
  }
  const host = options.host || "0.0.0.0";
  const advertisedAddress = options.advertisedAddress || "127.0.0.1";
  const port = options.port === 0 || options.port ? Number(options.port) : 3478;
  const now = options.now || (() => Date.now());
  const socket = dgram.createSocket("udp4");
  const allocations = new Map();
  const channels = new Map();

  function sendTo(buffer, rinfo) {
    socket.send(buffer, rinfo.port, rinfo.address);
  }

  function errorResponse(request, rinfo, code, reason, extra = []) {
    const attrs = [
      { type: ATTR.ERROR_CODE, value: encodeError(code, reason) },
      { type: ATTR.SOFTWARE, value: Buffer.from("FineDesk TURN", "utf8") },
      ...extra,
    ];
    sendTo(encodeStun(messageType(request.method, CLASS.ERROR), request.transactionId, attrs), rinfo);
  }

  function challenge(request, rinfo) {
    errorResponse(request, rinfo, 401, "Unauthorized", [
      { type: ATTR.REALM, value: Buffer.from(REALM, "utf8") },
      { type: ATTR.NONCE, value: Buffer.from(randomNonce(), "utf8") },
    ]);
  }

  function authenticate(request) {
    const username = attrText(request, ATTR.USERNAME);
    const realm = attrText(request, ATTR.REALM);
    if (!username || realm !== REALM) {
      return null;
    }
    const split = username.indexOf(":");
    if (split <= 0) {
      return null;
    }
    const expiresAt = Number(username.slice(0, split));
    if (!Number.isFinite(expiresAt) || expiresAt * 1000 < now()) {
      return null;
    }
    const password = crypto.createHmac("sha1", String(secret)).update(username).digest("base64");
    if (!verifyTurnCredential(secret, username, password, now())) {
      return null;
    }
    const key = longTermKey(username, REALM, password);
    if (!checkMessageIntegrity(request, key)) {
      return null;
    }
    return { username, key };
  }

  function success(request, rinfo, key, attrs) {
    const raw = encodeStun(messageType(request.method, CLASS.SUCCESS), request.transactionId, [
      ...attrs,
      { type: ATTR.SOFTWARE, value: Buffer.from("FineDesk TURN", "utf8") },
    ]);
    sendTo(addMessageIntegrity(raw, key), rinfo);
  }

  function closeAllocation(id) {
    const allocation = allocations.get(id);
    if (!allocation) {
      return;
    }
    allocations.delete(id);
    try {
      allocation.relay.close();
    } catch {
      /* ignore */
    }
    for (const [channelKey, bound] of channels.entries()) {
      if (bound.allocationId === id) {
        channels.delete(channelKey);
      }
    }
  }

  function lifetimeOf(request) {
    const attr = findAttr(request, ATTR.LIFETIME);
    if (!attr || attr.value.length < 4) {
      return DEFAULT_LIFETIME;
    }
    const value = attr.value.readUInt32BE(0);
    if (value === 0) {
      return 0;
    }
    return Math.min(Math.max(value, 60), 3600);
  }

  function handleAllocate(request, rinfo, auth) {
    const existing = allocations.get(keyOf(rinfo));
    if (existing) {
      errorResponse(request, rinfo, 437, "Allocation Mismatch");
      return;
    }
    const transport = findAttr(request, ATTR.REQUESTED_TRANSPORT);
    if (!transport || transport.value[0] !== 17) {
      errorResponse(request, rinfo, 442, "Unsupported Transport");
      return;
    }
    const relay = dgram.createSocket("udp4");
    const allocation = {
      id: keyOf(rinfo),
      client: { address: rinfo.address, port: rinfo.port },
      username: auth.username,
      key: auth.key,
      permissions: new Set(),
      channelsByPeer: new Map(),
      peersByChannel: new Map(),
      relay,
      expiresAt: now() + lifetimeOf(request) * 1000,
    };
    relay.on("message", (payload, peer) => {
      const peerId = `${peer.address}:${peer.port}`;
      if (!allocation.permissions.has(peer.address) && !allocation.permissions.has(peerId)) {
        return;
      }
      const channel = allocation.channelsByPeer.get(peerId);
      if (channel) {
        sendTo(encodeChannelData(channel, payload), allocation.client);
        return;
      }
      const indication = encodeStun(messageType(METHOD.DATA, CLASS.INDICATION), request.transactionId, [
        { type: ATTR.XOR_PEER_ADDRESS, value: encodeXorAddress(peer.address, peer.port, request.transactionId) },
        { type: ATTR.DATA, value: payload },
      ]);
      sendTo(indication, allocation.client);
    });
    relay.bind(0, "0.0.0.0", () => {
      const relayAddr = relay.address();
      allocations.set(allocation.id, allocation);
      success(request, rinfo, auth.key, [
        { type: ATTR.XOR_RELAYED_ADDRESS, value: encodeXorAddress(relayAddr.address === "0.0.0.0" ? advertisedAddress : relayAddr.address, relayAddr.port, request.transactionId) },
        { type: ATTR.XOR_MAPPED_ADDRESS, value: encodeXorAddress(rinfo.address, rinfo.port, request.transactionId) },
        { type: ATTR.LIFETIME, value: (() => {
          const buf = Buffer.alloc(4);
          buf.writeUInt32BE(Math.floor((allocation.expiresAt - now()) / 1000), 0);
          return buf;
        })() },
      ]);
    });
  }

  function allocationFor(rinfo, auth) {
    const allocation = allocations.get(keyOf(rinfo));
    if (!allocation || allocation.username !== auth.username) {
      return null;
    }
    if (allocation.expiresAt < now()) {
      closeAllocation(allocation.id);
      return null;
    }
    return allocation;
  }

  function handleRefresh(request, rinfo, auth) {
    const allocation = allocationFor(rinfo, auth);
    if (!allocation) {
      errorResponse(request, rinfo, 437, "Allocation Mismatch");
      return;
    }
    const lifetime = lifetimeOf(request);
    if (lifetime === 0) {
      closeAllocation(allocation.id);
      const zero = Buffer.alloc(4);
      success(request, rinfo, auth.key, [{ type: ATTR.LIFETIME, value: zero }]);
      return;
    }
    allocation.expiresAt = now() + lifetime * 1000;
    const buf = Buffer.alloc(4);
    buf.writeUInt32BE(lifetime, 0);
    success(request, rinfo, auth.key, [{ type: ATTR.LIFETIME, value: buf }]);
  }

  function peerFromRequest(request) {
    const attr = findAttr(request, ATTR.XOR_PEER_ADDRESS);
    return attr ? decodeXorAddress(attr.value) : null;
  }

  function handlePermission(request, rinfo, auth) {
    const allocation = allocationFor(rinfo, auth);
    const peer = peerFromRequest(request);
    if (!allocation || !peer) {
      errorResponse(request, rinfo, 400, "Bad Request");
      return;
    }
    allocation.permissions.add(peer.address);
    allocation.permissions.add(`${peer.address}:${peer.port}`);
    success(request, rinfo, auth.key, []);
  }

  function handleChannelBind(request, rinfo, auth) {
    const allocation = allocationFor(rinfo, auth);
    const peer = peerFromRequest(request);
    const channelAttr = findAttr(request, ATTR.CHANNEL_NUMBER);
    if (!allocation || !peer || !channelAttr || channelAttr.value.length < 2) {
      errorResponse(request, rinfo, 400, "Bad Request");
      return;
    }
    const channel = channelAttr.value.readUInt16BE(0);
    if (channel < 0x4000 || channel > 0x7fff) {
      errorResponse(request, rinfo, 400, "Bad Request");
      return;
    }
    const peerId = `${peer.address}:${peer.port}`;
    allocation.permissions.add(peer.address);
    allocation.channelsByPeer.set(peerId, channel);
    allocation.peersByChannel.set(channel, { address: peer.address, port: peer.port });
    success(request, rinfo, auth.key, []);
  }

  function handleSend(request, rinfo) {
    const allocation = allocations.get(keyOf(rinfo));
    const peer = peerFromRequest(request);
    const data = findAttr(request, ATTR.DATA);
    if (!allocation || !peer || !data) {
      return;
    }
    if (!allocation.permissions.has(peer.address) && !allocation.permissions.has(`${peer.address}:${peer.port}`)) {
      return;
    }
    allocation.relay.send(data.value, peer.port, peer.address);
  }

  function handleChannel(packet, rinfo) {
    const allocation = allocations.get(keyOf(rinfo));
    const decoded = decodeChannelData(packet);
    if (!allocation || !decoded) {
      return;
    }
    const peer = allocation.peersByChannel.get(decoded.channel);
    if (!peer) {
      return;
    }
    allocation.relay.send(decoded.payload, peer.port, peer.address);
  }

  function handleBinding(request, rinfo) {
    const raw = encodeStun(messageType(METHOD.BINDING, CLASS.SUCCESS), request.transactionId, [
      { type: ATTR.XOR_MAPPED_ADDRESS, value: encodeXorAddress(rinfo.address, rinfo.port, request.transactionId) },
      { type: ATTR.SOFTWARE, value: Buffer.from("FineDesk TURN", "utf8") },
    ]);
    sendTo(raw, rinfo);
  }

  socket.on("message", (packet, rinfo) => {
    if (packet.length >= 4 && packet.readUInt16BE(0) >= 0x4000 && packet.readUInt16BE(0) <= 0x7fff) {
      handleChannel(packet, rinfo);
      return;
    }
    const request = decodeStun(packet);
    if (!request) {
      return;
    }
    if (request.method === METHOD.BINDING && request.class === CLASS.REQUEST) {
      handleBinding(request, rinfo);
      return;
    }
    if (request.class === CLASS.INDICATION && request.method === METHOD.SEND) {
      handleSend(request, rinfo);
      return;
    }
    if (request.class !== CLASS.REQUEST) {
      return;
    }
    const auth = authenticate(request);
    if (!auth) {
      challenge(request, rinfo);
      return;
    }
    if (request.method === METHOD.ALLOCATE) {
      handleAllocate(request, rinfo, auth);
      return;
    }
    if (request.method === METHOD.REFRESH) {
      handleRefresh(request, rinfo, auth);
      return;
    }
    if (request.method === METHOD.CREATE_PERMISSION) {
      handlePermission(request, rinfo, auth);
      return;
    }
    if (request.method === METHOD.CHANNEL_BIND) {
      handleChannelBind(request, rinfo, auth);
    }
  });

  const sweeper = setInterval(() => {
    const current = now();
    for (const allocation of allocations.values()) {
      if (allocation.expiresAt < current) {
        closeAllocation(allocation.id);
      }
    }
  }, 15000);
  if (typeof sweeper.unref === "function") {
    sweeper.unref();
  }

  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(port, host, () => {
      const address = socket.address();
      resolve({
        port: address.port,
        host,
        close: () =>
          new Promise((done) => {
            clearInterval(sweeper);
            for (const id of [...allocations.keys()]) {
              closeAllocation(id);
            }
            socket.close(() => done());
          }),
      });
    });
  });
}

module.exports = {
  startTurnServer,
  REALM,
};
