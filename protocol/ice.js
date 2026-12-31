"use strict";

const crypto = require("crypto");

const DEFAULT_STUN_URLS = Object.freeze([
  "stun:stun.cloudflare.com:3478",
  "stun:stun.l.google.com:19302",
]);
const DEFAULT_TURN_TTL_SEC = 3600;
const ICE_FAIL_MESSAGE =
  "The session could not connect. Check the network, or enable your FineDesk TURN server.";

function parseUrlList(value, fallback) {
  if (Array.isArray(value)) {
    const urls = value.map((item) => String(item || "").trim()).filter(Boolean);
    return urls.length ? urls : fallback.slice();
  }
  if (typeof value === "string" && value.trim()) {
    const urls = value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    return urls.length ? urls : fallback.slice();
  }
  return fallback.slice();
}

function mintTurnCredential(secret, deviceId, ttlSeconds = DEFAULT_TURN_TTL_SEC, now = Date.now()) {
  if (!secret) {
    throw new Error("TURN credentials need a host secret.");
  }
  const ttl = Math.max(60, Number(ttlSeconds) || DEFAULT_TURN_TTL_SEC);
  const expiresAt = Math.floor(now / 1000) + ttl;
  const username = `${expiresAt}:${String(deviceId || "finedesk")}`;
  const credential = crypto.createHmac("sha1", String(secret)).update(username).digest("base64");
  return { username, credential, expiresAt, ttl };
}

function verifyTurnCredential(secret, username, credential, now = Date.now()) {
  const text = String(username || "");
  const split = text.indexOf(":");
  if (split <= 0) {
    return false;
  }
  const expiresAt = Number(text.slice(0, split));
  if (!Number.isFinite(expiresAt) || expiresAt * 1000 < now) {
    return false;
  }
  const expected = crypto.createHmac("sha1", String(secret || "")).update(text).digest();
  let actual;
  try {
    actual = Buffer.from(String(credential || ""), "base64");
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function iceServersFromConfig(config) {
  const servers = [];
  const stun = parseUrlList(config && config.stun, []);
  for (const url of stun) {
    servers.push({ urls: url });
  }
  const turn = config && config.turn;
  if (turn && turn.urls && turn.username && turn.credential) {
    const urls = parseUrlList(turn.urls, []);
    if (urls.length) {
      servers.push({
        urls: urls.length === 1 ? urls[0] : urls,
        username: turn.username,
        credential: turn.credential,
      });
    }
  }
  return servers;
}

function publicIceConfig({ stunUrls, turnUrls, credential }) {
  const stun = parseUrlList(stunUrls, DEFAULT_STUN_URLS);
  const urls = parseUrlList(turnUrls, []);
  const turn =
    credential && urls.length
      ? {
          urls,
          username: credential.username,
          credential: credential.credential,
          expiresAt: credential.expiresAt,
          ttl: credential.ttl,
        }
      : null;
  return {
    stun,
    turn,
    iceServers: iceServersFromConfig({ stun, turn }),
    failMessage: ICE_FAIL_MESSAGE,
  };
}

module.exports = {
  DEFAULT_STUN_URLS,
  DEFAULT_TURN_TTL_SEC,
  ICE_FAIL_MESSAGE,
  parseUrlList,
  mintTurnCredential,
  verifyTurnCredential,
  iceServersFromConfig,
  publicIceConfig,
};
