"use strict";

const crypto = require("crypto");
const input = require("./input");
const files = require("./files");
const clipboard = require("./clipboard");
const ice = require("./ice");

const PROTOCOL_VERSION = 1;
const PROTOCOL_NAME = "finedesk/1";
const DEFAULT_PORT = 47831;
const PAIR_INFO = "finedesk-pair-v1";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SESSION_ACTIONS = Object.freeze(["view_screen", "control", "control_input", "files", "clipboard", "ring"]);
const ACTION_RING = "ring";

function canonical(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}

function sha256(data) {
  return crypto.createHash("sha256").update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function b64(buf) {
  return Buffer.from(buf).toString("base64");
}

function fromB64(text) {
  return Buffer.from(String(text), "base64");
}

function rawPublicKeyFromSpki(spkiDer) {
  return Buffer.from(spkiDer).subarray(-32);
}

function spkiFromRawPublicKey(raw) {
  const prefix = Buffer.from("302a300506032b6570032100", "hex");
  return Buffer.concat([prefix, Buffer.from(raw)]);
}

function generateIdentity() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const publicRaw = rawPublicKeyFromSpki(publicKey.export({ type: "spki", format: "der" }));
  const privateDer = privateKey.export({ type: "pkcs8", format: "der" });
  return {
    publicKey: b64(publicRaw),
    privateKey: b64(privateDer),
    deviceId: deviceIdFromPublicKey(b64(publicRaw)),
    fingerprint: fingerprintFromPublicKey(b64(publicRaw)),
  };
}

function deviceIdFromPublicKey(publicKeyB64) {
  return sha256Hex(fromB64(publicKeyB64)).slice(0, 32);
}

function fingerprintFromPublicKey(publicKeyB64) {
  const hex = sha256Hex(fromB64(publicKeyB64)).toUpperCase();
  return hex.match(/.{1,4}/g).join(" ");
}

function certPinFromDer(der) {
  return `sha256:${sha256Hex(der)}`;
}

function certPinFromPem(pem) {
  const der = Buffer.from(
    String(pem)
      .replace(/-----BEGIN CERTIFICATE-----/g, "")
      .replace(/-----END CERTIFICATE-----/g, "")
      .replace(/\s+/g, ""),
    "base64"
  );
  return certPinFromDer(der);
}

function importPrivateKey(privateKeyB64) {
  return crypto.createPrivateKey({
    key: fromB64(privateKeyB64),
    format: "der",
    type: "pkcs8",
  });
}

function importPublicKey(publicKeyB64) {
  return crypto.createPublicKey({
    key: spkiFromRawPublicKey(fromB64(publicKeyB64)),
    format: "der",
    type: "spki",
  });
}

function signBytes(privateKeyB64, data) {
  return b64(crypto.sign(null, Buffer.from(data), importPrivateKey(privateKeyB64)));
}

function verifyBytes(publicKeyB64, data, signatureB64) {
  try {
    return crypto.verify(null, Buffer.from(data), importPublicKey(publicKeyB64), fromB64(signatureB64));
  } catch {
    return false;
  }
}

function envelopePayload(message) {
  return canonical({
    v: message.v,
    type: message.type,
    from: message.from,
    to: message.to === undefined ? null : message.to,
    ts: message.ts,
    body: message.body || {},
  });
}

function signEnvelope(identity, message) {
  const envelope = {
    v: PROTOCOL_VERSION,
    type: message.type,
    from: identity.deviceId,
    to: message.to === undefined ? null : message.to,
    ts: message.ts || Date.now(),
    body: message.body || {},
  };
  envelope.sig = signBytes(identity.privateKey, envelopePayload(envelope));
  return envelope;
}

function verifyEnvelope(message, publicKeyB64) {
  if (!message || message.v !== PROTOCOL_VERSION || !message.sig) {
    return false;
  }
  if (deviceIdFromPublicKey(publicKeyB64) !== message.from) {
    return false;
  }
  return verifyBytes(publicKeyB64, envelopePayload(message), message.sig);
}

function hkdfSha256(ikm, salt, info, length) {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length));
}

function pinKey(pin, inviteId) {
  return hkdfSha256(Buffer.from(String(pin), "utf8"), Buffer.from(String(inviteId), "utf8"), PAIR_INFO, 32);
}

function pairProof(pin, inviteId, role, fromPublicKey, toPublicKey) {
  const key = pinKey(pin, inviteId);
  const material = `${role}|${fromPublicKey}|${toPublicKey}|${inviteId}`;
  return b64(crypto.createHmac("sha256", key).update(material, "utf8").digest());
}

function verifyPairProof(pin, inviteId, role, fromPublicKey, toPublicKey, proof) {
  const expected = pairProof(pin, inviteId, role, fromPublicKey, toPublicKey);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(proof || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function signSdp(identity, sdp) {
  return signBytes(identity.privateKey, sha256(Buffer.from(String(sdp), "utf8")));
}

function verifySdp(publicKeyB64, sdp, signatureB64) {
  return verifyBytes(publicKeyB64, sha256(Buffer.from(String(sdp), "utf8")), signatureB64);
}

function randomCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function randomId() {
  return crypto.randomUUID();
}

function inviteUri(invite) {
  return `finedesk://invite/${Buffer.from(JSON.stringify(invite), "utf8").toString("base64url")}`;
}

function parseInviteUri(text) {
  const raw = String(text || "").trim();
  const prefix = "finedesk://invite/";
  const encoded = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  const json = Buffer.from(encoded, "base64url").toString("utf8");
  return JSON.parse(json);
}

function normalizeSessionActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    return null;
  }
  const unique = [];
  for (const action of actions) {
    if (typeof action !== "string" || !SESSION_ACTIONS.includes(action) || unique.includes(action)) {
      return null;
    }
    unique.push(action);
  }
  if (unique.includes(ACTION_RING)) {
    return unique.length === 1 ? unique : null;
  }
  if ((unique.includes("control") || unique.includes("control_input")) && !unique.includes("view_screen")) {
    return null;
  }
  if (!unique.includes("view_screen") && !unique.includes("files") && !unique.includes("clipboard")) {
    return null;
  }
  return unique;
}

function sessionIsRing(actions) {
  const normalized = normalizeSessionActions(actions);
  return Boolean(normalized && normalized.length === 1 && normalized[0] === ACTION_RING);
}

function sessionHasControl(actions) {
  const normalized = normalizeSessionActions(actions);
  return Boolean(normalized && (normalized.includes("control") || normalized.includes("control_input")));
}

function sessionAllowsControl(actions) {
  return Array.isArray(actions) && actions.includes(input.ACTION_CONTROL);
}

function sessionHasView(actions) {
  return Array.isArray(actions) && actions.includes(input.ACTION_VIEW);
}

function sessionAllowsFiles(actions) {
  return Array.isArray(actions) && actions.includes(files.ACTION_FILES);
}

function sessionAllowsClipboard(actions) {
  return Array.isArray(actions) && actions.includes(clipboard.ACTION_CLIPBOARD);
}

function sessionIsDataOnly(actions) {
  const normalized = normalizeSessionActions(actions);
  return Boolean(normalized && !normalized.includes(input.ACTION_VIEW) && !normalized.includes(ACTION_RING));
}

module.exports = {
  PROTOCOL_VERSION,
  PROTOCOL_NAME,
  DEFAULT_PORT,
  PAIR_INFO,
  CODE_ALPHABET,
  SESSION_ACTIONS,
  ACTION_RING,
  canonical,
  sha256Hex,
  generateIdentity,
  deviceIdFromPublicKey,
  fingerprintFromPublicKey,
  certPinFromDer,
  certPinFromPem,
  signBytes,
  verifyBytes,
  signEnvelope,
  verifyEnvelope,
  envelopePayload,
  pairProof,
  verifyPairProof,
  signSdp,
  verifySdp,
  randomCode,
  randomId,
  inviteUri,
  parseInviteUri,
  normalizeSessionActions,
  sessionIsRing,
  sessionHasControl,
  sessionAllowsControl,
  sessionHasView,
  sessionAllowsFiles,
  sessionAllowsClipboard,
  sessionIsDataOnly,
  b64,
  fromB64,
  INPUT_CHANNEL: input.INPUT_CHANNEL,
  ACTION_VIEW: input.ACTION_VIEW,
  ACTION_CONTROL: input.ACTION_CONTROL,
  validateInputEvent: input.validateInputEvent,
  FILES_CHANNEL: files.FILES_CHANNEL,
  ACTION_FILES: files.ACTION_FILES,
  CLIPBOARD_CHANNEL: clipboard.CLIPBOARD_CHANNEL,
  ACTION_CLIPBOARD: clipboard.ACTION_CLIPBOARD,
  FileVault: files.FileVault,
  FileEngine: files.FileEngine,
  ClipboardEngine: clipboard.ClipboardEngine,
  validateFilesMessage: files.validateFilesMessage,
  validateClipboardMessage: clipboard.validateClipboardMessage,
  sanitizeRelPath: files.sanitizeRelPath,
  DEFAULT_STUN_URLS: ice.DEFAULT_STUN_URLS,
  DEFAULT_TURN_TTL_SEC: ice.DEFAULT_TURN_TTL_SEC,
  ICE_FAIL_MESSAGE: ice.ICE_FAIL_MESSAGE,
  mintTurnCredential: ice.mintTurnCredential,
  verifyTurnCredential: ice.verifyTurnCredential,
  iceServersFromConfig: ice.iceServersFromConfig,
  publicIceConfig: ice.publicIceConfig,
  parseUrlList: ice.parseUrlList,
};
