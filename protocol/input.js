"use strict";

const INPUT_CHANNEL = "input";
const ACTION_VIEW = "view_screen";
const ACTION_CONTROL = "control_input";
const ALLOWED_ACTIONS = new Set([ACTION_VIEW, ACTION_CONTROL]);
const POINTER_ACTIONS = new Set(["move", "down", "up"]);
const POINTER_BUTTONS = new Set(["left", "right", "middle"]);
const KEY_ACTIONS = new Set(["down", "up"]);
const NAMED_KEYS = new Set([
  "Enter",
  "Backspace",
  "Tab",
  "Escape",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "Space",
  "Insert",
  "CapsLock",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
]);
const MAX_TEXT = 512;
const MAX_EVENT_BYTES = 2048;

function normalizeSessionActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    return null;
  }
  const unique = [];
  for (const action of actions) {
    if (typeof action !== "string" || !ALLOWED_ACTIONS.has(action)) {
      return null;
    }
    if (!unique.includes(action)) {
      unique.push(action);
    }
  }
  if (!unique.includes(ACTION_VIEW)) {
    return null;
  }
  return unique;
}

function sessionAllowsControl(actions) {
  return Array.isArray(actions) && actions.includes(ACTION_CONTROL);
}

function clampUnit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return null;
  }
  if (number < 0 || number > 1) {
    return null;
  }
  return number;
}

function asBool(value) {
  return value === true;
}

function validateKeyName(key) {
  if (typeof key !== "string" || key.length === 0 || key.length > 32) {
    return false;
  }
  if (NAMED_KEYS.has(key)) {
    return true;
  }
  return key.length === 1;
}

function sanitizeText(text) {
  if (typeof text !== "string") {
    return null;
  }
  if (text.length === 0 || text.length > MAX_TEXT) {
    return null;
  }
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10 || code === 13) {
      out += char;
      continue;
    }
    if (code < 32 || code === 127) {
      return null;
    }
    out += char;
  }
  return out;
}

function validateInputEvent(raw) {
  if (raw == null) {
    return { ok: false, reason: "empty_event" };
  }
  let event = raw;
  if (typeof raw === "string") {
    if (raw.length > MAX_EVENT_BYTES) {
      return { ok: false, reason: "event_too_large" };
    }
    try {
      event = JSON.parse(raw);
    } catch {
      return { ok: false, reason: "bad_json" };
    }
  }
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return { ok: false, reason: "bad_event" };
  }
  if (event.v !== undefined && event.v !== 1) {
    return { ok: false, reason: "bad_version" };
  }
  const kind = event.kind;
  if (kind === "pointer") {
    const x = clampUnit(event.x);
    const y = clampUnit(event.y);
    const action = event.action;
    const button = event.button || "left";
    if (x === null || y === null || !POINTER_ACTIONS.has(action) || !POINTER_BUTTONS.has(button)) {
      return { ok: false, reason: "bad_pointer" };
    }
    return { ok: true, event: { v: 1, kind, action, button, x, y } };
  }
  if (kind === "wheel") {
    const x = clampUnit(event.x);
    const y = clampUnit(event.y);
    const dx = Number(event.dx || 0);
    const dy = Number(event.dy || 0);
    if (x === null || y === null || !Number.isFinite(dx) || !Number.isFinite(dy)) {
      return { ok: false, reason: "bad_wheel" };
    }
    if (Math.abs(dx) > 20 || Math.abs(dy) > 20) {
      return { ok: false, reason: "bad_wheel" };
    }
    return { ok: true, event: { v: 1, kind, x, y, dx, dy } };
  }
  if (kind === "key") {
    if (!KEY_ACTIONS.has(event.action) || !validateKeyName(event.key)) {
      return { ok: false, reason: "bad_key" };
    }
    return {
      ok: true,
      event: {
        v: 1,
        kind,
        action: event.action,
        key: event.key,
        ctrl: asBool(event.ctrl),
        alt: asBool(event.alt),
        shift: asBool(event.shift),
        meta: asBool(event.meta),
      },
    };
  }
  if (kind === "text") {
    const text = sanitizeText(event.text);
    if (text === null) {
      return { ok: false, reason: "bad_text" };
    }
    return { ok: true, event: { v: 1, kind, text } };
  }
  if (kind === "release") {
    return { ok: true, event: { v: 1, kind } };
  }
  return { ok: false, reason: "unknown_kind" };
}

module.exports = {
  INPUT_CHANNEL,
  ACTION_VIEW,
  ACTION_CONTROL,
  ALLOWED_ACTIONS,
  NAMED_KEYS,
  MAX_TEXT,
  normalizeSessionActions,
  sessionAllowsControl,
  validateInputEvent,
};
