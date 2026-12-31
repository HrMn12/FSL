"use strict";

const CLIPBOARD_CHANNEL = "clipboard";
const ACTION_CLIPBOARD = "clipboard";
const MAX_CLIPBOARD_CHARS = 64 * 1024;

function fail(reason) {
  return { ok: false, reason };
}

function validateClipboardMessage(payload) {
  let value = payload;
  if (typeof payload === "string") {
    try {
      value = JSON.parse(payload);
    } catch {
      return fail("bad_json");
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fail("bad_message");
  }
  if (value.v !== 1 || (value.kind !== "copy" && value.kind !== "copy_ack")) {
    return fail("bad_kind");
  }
  if (typeof value.id !== "string" || !value.id || value.id.length > 80) {
    return fail("bad_id");
  }
  if (value.kind === "copy") {
    if (typeof value.text !== "string") {
      return fail("bad_text");
    }
    if (!value.text.length || value.text.length > MAX_CLIPBOARD_CHARS) {
      return fail("bad_text");
    }
    return { ok: true, message: { v: 1, kind: "copy", id: value.id, text: value.text } };
  }
  return { ok: true, message: { v: 1, kind: "copy_ack", id: value.id } };
}

class ClipboardEngine {
  constructor(options = {}) {
    this.allowed = Boolean(options.allowed);
    this.send = options.send || (() => {});
    this.pendingText = "";
    this.pendingId = "";
    this.wroteClipboard = false;
  }

  setAllowed(allowed) {
    this.allowed = Boolean(allowed);
    if (!this.allowed) {
      this.pendingText = "";
      this.pendingId = "";
      this.wroteClipboard = false;
    }
  }

  copy(id, text) {
    if (!this.allowed) {
      return fail("consent_required");
    }
    const parsed = validateClipboardMessage({ v: 1, kind: "copy", id, text });
    if (!parsed.ok) {
      return parsed;
    }
    this.send(parsed.message);
    return { ok: true };
  }

  handle(payload) {
    if (!this.allowed) {
      return fail("consent_required");
    }
    const parsed = validateClipboardMessage(payload);
    if (!parsed.ok) {
      return parsed;
    }
    if (parsed.message.kind === "copy") {
      this.pendingText = parsed.message.text;
      this.pendingId = parsed.message.id;
      this.wroteClipboard = false;
      this.send({ v: 1, kind: "copy_ack", id: parsed.message.id });
      return { ok: true, pending: true, text: this.pendingText };
    }
    return { ok: true };
  }

  paste() {
    if (!this.allowed) {
      return fail("consent_required");
    }
    if (!this.pendingText) {
      return fail("nothing_to_paste");
    }
    this.wroteClipboard = true;
    return { ok: true, text: this.pendingText, id: this.pendingId };
  }
}

module.exports = {
  CLIPBOARD_CHANNEL,
  ACTION_CLIPBOARD,
  MAX_CLIPBOARD_CHARS,
  validateClipboardMessage,
  ClipboardEngine,
};
