"use strict";

const fs = require("fs");
const path = require("path");
const { generateIdentity } = require("../../protocol");

function dataRoot() {
  if (process.env.FINEDESK_DATA) {
    return process.env.FINEDESK_DATA;
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "FineDesk");
  }
  return path.join(process.env.HOME || process.cwd(), ".config", "FineDesk");
}

function ensureRoot() {
  const root = dataRoot();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  return root;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
}

function loadIdentity(safeStorage) {
  const root = ensureRoot();
  const file = path.join(root, "identity.json");
  const existing = readJson(file, null);
  if (existing && existing.publicKey && existing.privateKey && existing.deviceId) {
    if (existing.wrapped) {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
        throw new Error("FineDesk cannot unwrap the identity key because the OS keystore is unavailable.");
      }
      existing.privateKey = safeStorage.decryptString(Buffer.from(existing.privateKey, "base64"));
      existing.wrapped = false;
      return existing;
    }
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      saveIdentity(existing, safeStorage);
    }
    return existing;
  }
  const identity = generateIdentity();
  identity.name = process.env.COMPUTERNAME || process.env.HOSTNAME || "FineDesk PC";
  saveIdentity(identity, safeStorage);
  return identity;
}

function saveIdentity(identity, safeStorage) {
  const root = ensureRoot();
  const file = path.join(root, "identity.json");
  const stored = {
    deviceId: identity.deviceId,
    publicKey: identity.publicKey,
    fingerprint: identity.fingerprint,
    name: identity.name,
    privateKey: identity.privateKey,
    wrapped: false,
  };
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    stored.privateKey = safeStorage.encryptString(identity.privateKey).toString("base64");
    stored.wrapped = true;
  } else if (process.platform === "win32") {
    throw new Error("FineDesk stores the Windows identity key with DPAPI. Encryption is unavailable.");
  }
  writeJson(file, stored);
}

function wrapSecret(plain, safeStorage) {
  if (!plain) {
    return { wrapped: false, value: "" };
  }
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    return { wrapped: true, value: safeStorage.encryptString(String(plain)).toString("base64") };
  }
  if (process.platform === "win32") {
    throw new Error("FineDesk stores secrets with DPAPI. Encryption is unavailable.");
  }
  return { wrapped: false, value: String(plain) };
}

function unwrapSecret(record, safeStorage) {
  if (!record || !record.value) {
    return "";
  }
  if (!record.wrapped) {
    return String(record.value);
  }
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
    throw new Error("FineDesk cannot unwrap a stored secret because the OS keystore is unavailable.");
  }
  return safeStorage.decryptString(Buffer.from(record.value, "base64"));
}

function loadTrust() {
  return readJson(path.join(ensureRoot(), "trust.json"), { peers: [] });
}

function saveTrust(trust) {
  writeJson(path.join(ensureRoot(), "trust.json"), trust);
}

function upsertPeer(peer) {
  const trust = loadTrust();
  trust.peers = trust.peers.filter((item) => item.deviceId !== peer.deviceId);
  trust.peers.push(peer);
  saveTrust(trust);
  return trust;
}

function removePeer(deviceId) {
  const trust = loadTrust();
  trust.peers = trust.peers.filter((item) => item.deviceId !== deviceId);
  saveTrust(trust);
  return trust;
}

function isTrusted(deviceId) {
  return loadTrust().peers.some((peer) => peer.deviceId === deviceId);
}

function defaultShareFolder() {
  return path.join(ensureRoot(), "files");
}

function loadSettings() {
  const settings = readJson(path.join(ensureRoot(), "settings.json"), {});
  const shareFolder = settings.shareFolder || defaultShareFolder();
  fs.mkdirSync(shareFolder, { recursive: true, mode: 0o700 });
  return { shareFolder };
}

function saveSettings(settings) {
  const next = {
    shareFolder: settings.shareFolder || defaultShareFolder(),
  };
  fs.mkdirSync(next.shareFolder, { recursive: true, mode: 0o700 });
  writeJson(path.join(ensureRoot(), "settings.json"), next);
  return next;
}

module.exports = {
  dataRoot,
  loadIdentity,
  saveIdentity,
  loadTrust,
  saveTrust,
  upsertPeer,
  removePeer,
  isTrusted,
  defaultShareFolder,
  loadSettings,
  saveSettings,
  wrapSecret,
  unwrapSecret,
};
