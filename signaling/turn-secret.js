"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

function secretPath(dataDir) {
  return path.join(dataDir, "turn-secret");
}

function loadOrCreateTurnSecret(dataDir, override) {
  if (override && String(override).trim()) {
    return String(override).trim();
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = secretPath(dataDir);
  if (fs.existsSync(file)) {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing) {
      fs.chmodSync(file, 0o600);
      return existing;
    }
  }
  const secret = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}

module.exports = {
  secretPath,
  loadOrCreateTurnSecret,
};
