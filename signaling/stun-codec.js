"use strict";

const crypto = require("crypto");

const MAGIC = 0x2112a442;
const METHOD = {
  BINDING: 0x0001,
  ALLOCATE: 0x0003,
  REFRESH: 0x0004,
  SEND: 0x0006,
  DATA: 0x0007,
  CREATE_PERMISSION: 0x0008,
  CHANNEL_BIND: 0x0009,
};
const CLASS = {
  REQUEST: 0x0000,
  INDICATION: 0x0010,
  SUCCESS: 0x0100,
  ERROR: 0x0110,
};
const ATTR = {
  MAPPED_ADDRESS: 0x0001,
  USERNAME: 0x0006,
  MESSAGE_INTEGRITY: 0x0008,
  ERROR_CODE: 0x0009,
  CHANNEL_NUMBER: 0x000c,
  LIFETIME: 0x000d,
  XOR_PEER_ADDRESS: 0x0012,
  DATA: 0x0013,
  REALM: 0x0014,
  NONCE: 0x0015,
  XOR_RELAYED_ADDRESS: 0x0016,
  REQUESTED_TRANSPORT: 0x0019,
  XOR_MAPPED_ADDRESS: 0x0020,
  SOFTWARE: 0x8022,
};

function messageType(method, klass) {
  return method | klass;
}

function methodOf(type) {
  return type & 0x3eef;
}

function classOf(type) {
  return type & 0x0110;
}

function pad4(length) {
  return (4 - (length % 4)) % 4;
}

function encodeAttr(type, value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const padded = pad4(body.length);
  const out = Buffer.alloc(4 + body.length + padded);
  out.writeUInt16BE(type, 0);
  out.writeUInt16BE(body.length, 2);
  body.copy(out, 4);
  return out;
}

function encodeXorAddress(address, port, transactionId) {
  const ip = String(address)
    .split(".")
    .map((part) => Number(part));
  if (ip.length !== 4 || ip.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    throw new Error("TURN currently relays IPv4 addresses.");
  }
  const out = Buffer.alloc(8);
  out[0] = 0;
  out[1] = 0x01;
  out.writeUInt16BE(port ^ (MAGIC >>> 16), 2);
  const cookie = Buffer.alloc(4);
  cookie.writeUInt32BE(MAGIC, 0);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = ip[i] ^ cookie[i];
  }
  return out;
}

function decodeXorAddress(value) {
  if (!value || value.length < 8 || value[1] !== 0x01) {
    return null;
  }
  const port = value.readUInt16BE(2) ^ (MAGIC >>> 16);
  const cookie = Buffer.alloc(4);
  cookie.writeUInt32BE(MAGIC, 0);
  const ip = [0, 1, 2, 3].map((i) => value[4 + i] ^ cookie[i]).join(".");
  return { address: ip, port, family: "IPv4" };
}

function encodeStun(type, transactionId, attributes = []) {
  const body = Buffer.concat(attributes.map((attr) => encodeAttr(attr.type, attr.value)));
  const header = Buffer.alloc(20);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(body.length, 2);
  header.writeUInt32BE(MAGIC, 4);
  Buffer.from(transactionId).copy(header, 8);
  return Buffer.concat([header, body]);
}

function decodeStun(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) {
    return null;
  }
  if (buffer.readUInt32BE(4) !== MAGIC) {
    return null;
  }
  const type = buffer.readUInt16BE(0);
  const length = buffer.readUInt16BE(2);
  if (buffer.length < 20 + length) {
    return null;
  }
  const attributes = [];
  let offset = 20;
  const end = 20 + length;
  while (offset + 4 <= end) {
    const attrType = buffer.readUInt16BE(offset);
    const attrLen = buffer.readUInt16BE(offset + 2);
    const start = offset + 4;
    const stop = start + attrLen;
    if (stop > end) {
      break;
    }
    attributes.push({ type: attrType, value: buffer.subarray(start, stop) });
    offset = stop + pad4(attrLen);
  }
  return {
    type,
    method: methodOf(type),
    class: classOf(type),
    transactionId: buffer.subarray(8, 20),
    attributes,
    raw: buffer.subarray(0, 20 + length),
  };
}

function findAttr(message, type) {
  return (message.attributes || []).find((attr) => attr.type === type) || null;
}

function attrText(message, type) {
  const attr = findAttr(message, type);
  return attr ? attr.value.toString("utf8") : "";
}

function longTermKey(username, realm, password) {
  return crypto.createHash("md5").update(`${username}:${realm}:${password}`).digest();
}

function integrityBytes(messageBuffer, key) {
  const copy = Buffer.from(messageBuffer);
  const lengthWithMi = copy.readUInt16BE(2);
  return crypto.createHmac("sha1", key).update(copy.subarray(0, 20 + lengthWithMi - 24)).digest();
}

function addMessageIntegrity(buffer, key) {
  const withLength = Buffer.from(buffer);
  withLength.writeUInt16BE(withLength.readUInt16BE(2) + 24, 2);
  const mac = crypto.createHmac("sha1", key).update(withLength).digest();
  return Buffer.concat([withLength, encodeAttr(ATTR.MESSAGE_INTEGRITY, mac)]);
}

function checkMessageIntegrity(message, key) {
  const attr = findAttr(message, ATTR.MESSAGE_INTEGRITY);
  if (!attr || attr.value.length !== 20) {
    return false;
  }
  const expected = integrityBytes(message.raw, key);
  return expected.length === attr.value.length && crypto.timingSafeEqual(expected, attr.value);
}

function encodeError(code, reason) {
  const text = Buffer.from(String(reason || ""), "utf8");
  const out = Buffer.alloc(4 + text.length);
  out[2] = Math.floor(code / 100);
  out[3] = code % 100;
  text.copy(out, 4);
  return out;
}

function encodeChannelData(channel, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const padded = pad4(body.length);
  const out = Buffer.alloc(4 + body.length + padded);
  out.writeUInt16BE(channel, 0);
  out.writeUInt16BE(body.length, 2);
  body.copy(out, 4);
  return out;
}

function decodeChannelData(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return null;
  }
  const channel = buffer.readUInt16BE(0);
  if (channel < 0x4000 || channel > 0x7fff) {
    return null;
  }
  const length = buffer.readUInt16BE(2);
  if (buffer.length < 4 + length) {
    return null;
  }
  return { channel, payload: buffer.subarray(4, 4 + length) };
}

function randomNonce() {
  return crypto.randomBytes(12).toString("hex");
}

function randomTransactionId() {
  return crypto.randomBytes(12);
}

module.exports = {
  MAGIC,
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
  randomTransactionId,
};
