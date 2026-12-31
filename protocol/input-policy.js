"use strict";

const POINTER_PHASES = new Set(["down", "move", "up"]);
const EDIT_KEYS = new Set(["Backspace", "Enter", "Tab"]);
const NAV_KEYS = new Set(["Back", "Home", "Recents"]);

function isNormalizedCoord(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function parseInputMessage(raw) {
  let message = raw;
  if (typeof raw === "string") {
    try {
      message = JSON.parse(raw);
    } catch {
      return { ok: false, reason: "bad_json" };
    }
  }
  if (!message || typeof message !== "object") {
    return { ok: false, reason: "bad_message" };
  }
  const kind = message.kind;
  if (kind === "pointer") {
    if (!POINTER_PHASES.has(message.phase) || !isNormalizedCoord(message.x) || !isNormalizedCoord(message.y)) {
      return { ok: false, reason: "bad_pointer" };
    }
    return { ok: true, event: { kind, phase: message.phase, x: message.x, y: message.y } };
  }
  if (kind === "text") {
    if (typeof message.text !== "string" || message.text.length === 0 || message.text.length > 256) {
      return { ok: false, reason: "bad_text" };
    }
    return { ok: true, event: { kind, text: message.text } };
  }
  if (kind === "key") {
    if (!EDIT_KEYS.has(message.key)) {
      return { ok: false, reason: "bad_key" };
    }
    return { ok: true, event: { kind, key: message.key } };
  }
  if (kind === "nav") {
    if (!NAV_KEYS.has(message.key)) {
      return { ok: false, reason: "bad_nav" };
    }
    return { ok: true, event: { kind, key: message.key } };
  }
  return { ok: false, reason: "unsupported_kind" };
}

function shouldDropInput(state) {
  if (!state || !state.sessionActive || !state.controlAllowed) {
    return { drop: true, reason: "no_session" };
  }
  if (state.keyguardLocked || state.deviceLocked) {
    return { drop: true, reason: "locked" };
  }
  if (state.passwordField || state.lockCredentialUi) {
    return { drop: true, reason: "credential_ui" };
  }
  return { drop: false, reason: null };
}

module.exports = {
  parseInputMessage,
  shouldDropInput,
};
