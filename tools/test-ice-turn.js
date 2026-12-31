"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("dgram");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  mintTurnCredential,
  verifyTurnCredential,
  publicIceConfig,
  iceServersFromConfig,
  ICE_FAIL_MESSAGE,
} = require("../protocol");
const { startTurnServer } = require("../signaling/turn-server");
const { startSignaling } = require("../signaling/server");
const { DeviceClient } = require("./device-client");
const {
  METHOD,
  CLASS,
  ATTR,
  messageType,
  encodeStun,
  decodeStun,
  findAttr,
  encodeXorAddress,
  decodeXorAddress,
  longTermKey,
  addMessageIntegrity,
  randomTransactionId,
} = require("../signaling/stun-codec");

function sendUdp(socket, buffer, port) {
  return new Promise((resolve, reject) => {
    socket.send(buffer, port, "127.0.0.1", (error) => (error ? reject(error) : resolve()));
  });
}

function waitUdp(socket, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("UDP timed out")), timeoutMs);
    socket.once("message", (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

async function stunRoundTrip(port, buffer) {
  const socket = dgram.createSocket("udp4");
  await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
  const pending = waitUdp(socket);
  await sendUdp(socket, buffer, port);
  const reply = await pending;
  socket.close();
  return reply;
}

function allocateRequest(username, password, realm, nonce) {
  const tx = randomTransactionId();
  const transport = Buffer.from([17, 0, 0, 0]);
  const attrs = [
    { type: ATTR.REQUESTED_TRANSPORT, value: transport },
    { type: ATTR.USERNAME, value: Buffer.from(username, "utf8") },
    { type: ATTR.REALM, value: Buffer.from(realm, "utf8") },
    { type: ATTR.NONCE, value: Buffer.from(nonce, "utf8") },
  ];
  const raw = encodeStun(messageType(METHOD.ALLOCATE, CLASS.REQUEST), tx, attrs);
  return addMessageIntegrity(raw, longTermKey(username, realm, password));
}

describe("FineDesk ICE credentials", () => {
  it("mints time-limited TURN credentials and rejects expired or forged ones", () => {
    const secret = "host-only-turn-secret";
    const minted = mintTurnCredential(secret, "device-a", 120, 1_700_000_000_000);
    assert.equal(verifyTurnCredential(secret, minted.username, minted.credential, 1_700_000_000_000), true);
    assert.equal(verifyTurnCredential(secret, minted.username, minted.credential, 1_700_000_200_000), false);
    assert.equal(verifyTurnCredential("other-secret", minted.username, minted.credential, 1_700_000_000_000), false);
    const ice = publicIceConfig({
      stunUrls: ["stun:stun.cloudflare.com:3478"],
      turnUrls: ["turn:192.168.1.8:3478"],
      credential: minted,
    });
    const encoded = JSON.stringify(ice);
    assert.equal(encoded.includes(secret), false);
    assert.equal(ice.turn.username, minted.username);
    assert.equal(iceServersFromConfig(ice).length, 2);
    assert.match(ICE_FAIL_MESSAGE, /TURN/);
  });
});

describe("FineDesk TURN server", () => {
  let turn;
  const secret = "lab-turn-secret";

  before(async () => {
    turn = await startTurnServer({ secret, host: "127.0.0.1", port: 0, advertisedAddress: "127.0.0.1" });
  });

  after(async () => {
    if (turn) {
      await turn.close();
    }
  });

  it("answers STUN binding and refuses TURN allocate without credentials", async () => {
    const binding = encodeStun(messageType(METHOD.BINDING, CLASS.REQUEST), randomTransactionId(), []);
    const bound = decodeStun(await stunRoundTrip(turn.port, binding));
    assert.equal(bound.class, CLASS.SUCCESS);
    const mapped = decodeXorAddress(findAttr(bound, ATTR.XOR_MAPPED_ADDRESS).value);
    assert.equal(mapped.address, "127.0.0.1");

    const bare = encodeStun(messageType(METHOD.ALLOCATE, CLASS.REQUEST), randomTransactionId(), [
      { type: ATTR.REQUESTED_TRANSPORT, value: Buffer.from([17, 0, 0, 0]) },
    ]);
    const denied = decodeStun(await stunRoundTrip(turn.port, bare));
    assert.equal(denied.class, CLASS.ERROR);
    assert.equal(findAttr(denied, ATTR.ERROR_CODE).value[3], 401 % 100);
  });

  it("allocates a relay only with a current time-limited credential", async () => {
    const minted = mintTurnCredential(secret, "phone-1", 300);
    const challengePkt = encodeStun(messageType(METHOD.ALLOCATE, CLASS.REQUEST), randomTransactionId(), [
      { type: ATTR.REQUESTED_TRANSPORT, value: Buffer.from([17, 0, 0, 0]) },
    ]);
    const challenge = decodeStun(await stunRoundTrip(turn.port, challengePkt));
    const nonce = findAttr(challenge, ATTR.NONCE).value.toString("utf8");
    const realm = findAttr(challenge, ATTR.REALM).value.toString("utf8");
    const ok = decodeStun(await stunRoundTrip(turn.port, allocateRequest(minted.username, minted.credential, realm, nonce)));
    assert.equal(ok.class, CLASS.SUCCESS);
    const relayed = decodeXorAddress(findAttr(ok, ATTR.XOR_RELAYED_ADDRESS).value);
    assert.equal(relayed.address, "127.0.0.1");
    assert.ok(relayed.port > 0);

    const expired = mintTurnCredential(secret, "phone-1", 60, Date.now() - 120_000);
    const stale = decodeStun(
      await stunRoundTrip(turn.port, allocateRequest(expired.username, expired.credential, realm, nonce))
    );
    assert.equal(stale.class, CLASS.ERROR);
  });
});

describe("FineDesk signaling ICE config", () => {
  it("gives STUN and time-limited TURN credentials without the host secret", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "finedesk-ice-"));
    const server = await startSignaling({
      dataDir,
      port: 0,
      host: "127.0.0.1",
      turn: true,
      turnPort: 0,
      turnRequired: true,
    });
    const url = `wss://127.0.0.1:${server.port}/signal`;
    const device = new DeviceClient({ name: "Pixel", platform: "android" });
    const hello = await device.connect(url, server.pin);
    assert.equal(hello.type, "hello_ok");
    assert.ok(Array.isArray(hello.body.ice.stun) && hello.body.ice.stun.length > 0);
    assert.ok(hello.body.ice.turn && hello.body.ice.turn.username);
    assert.equal(JSON.stringify(hello.body).includes("turn-secret"), false);
    const secret = fs.readFileSync(path.join(dataDir, "turn-secret"), "utf8").trim();
    assert.equal(verifyTurnCredential(secret, hello.body.ice.turn.username, hello.body.ice.turn.credential), true);
    assert.equal(JSON.stringify(hello.body.ice).includes(secret), false);
    device.send({ type: "ice_refresh", body: {} });
    const refreshed = await device.wait((message) => message.type === "ice_config");
    assert.ok(refreshed.body.turn.username);
    device.close();
    await server.close();
  });
});
