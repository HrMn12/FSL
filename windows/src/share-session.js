"use strict";

const { FileVault, FileEngine, ClipboardEngine } = require("../../protocol");

class ShareSession {
  constructor() {
    this.vault = null;
    this.files = null;
    this.clipboard = null;
    this.allowed = false;
    this.actions = [];
  }

  start({ folder, actions }) {
    this.stop();
    this.actions = Array.isArray(actions) ? actions.slice() : [];
    this.vault = new FileVault(folder);
    this.allowed = true;
    this.files = new FileEngine({
      vault: this.vault,
      allowed: this.actions.includes("files"),
      send: () => {},
    });
    this.clipboard = new ClipboardEngine({
      allowed: this.actions.includes("clipboard"),
      send: () => {},
    });
  }

  stop() {
    this.allowed = false;
    this.actions = [];
    if (this.files) {
      this.files.setAllowed(false);
    }
    if (this.clipboard) {
      this.clipboard.setAllowed(false);
    }
    this.files = null;
    this.clipboard = null;
    this.vault = null;
  }

  setFolder(folder) {
    if (this.vault) {
      this.vault.setRoot(folder);
    }
  }

  collect(engine, run) {
    const replies = [];
    const previous = engine.send;
    engine.send = (message) => replies.push(message);
    const result = run();
    engine.send = previous;
    return { result, replies };
  }

  handleFiles(payload) {
    if (!this.files || !this.files.allowed) {
      return { ok: false, reason: "consent_required", replies: [{ v: 1, kind: "error", id: "denied", reason: "consent_required" }] };
    }
    return this.collect(this.files, () => this.files.handle(payload));
  }

  listRemote(id, rel) {
    if (!this.files || !this.files.allowed) {
      return { ok: false, reason: "consent_required", replies: [] };
    }
    return this.collect(this.files, () => this.files.list(id, rel));
  }

  pullRemote(id, rel) {
    if (!this.files || !this.files.allowed) {
      return { ok: false, reason: "consent_required", replies: [] };
    }
    return this.collect(this.files, () => this.files.pull(id, rel));
  }

  pushLocal(id, localRel, destDir) {
    if (!this.files || !this.files.allowed) {
      return { ok: false, reason: "consent_required", replies: [] };
    }
    return this.collect(this.files, () => this.files.push(id, localRel, destDir));
  }

  listLocal(rel) {
    if (!this.vault) {
      return { ok: false, reason: "no_folder" };
    }
    return this.vault.list(rel);
  }

  copyClipboard(id, text) {
    if (!this.clipboard || !this.clipboard.allowed) {
      return { ok: false, reason: "consent_required", replies: [] };
    }
    return this.collect(this.clipboard, () => this.clipboard.copy(id, text));
  }

  handleClipboard(payload) {
    if (!this.clipboard || !this.clipboard.allowed) {
      return { ok: false, reason: "consent_required", replies: [] };
    }
    return this.collect(this.clipboard, () => this.clipboard.handle(payload));
  }

  pasteClipboard() {
    if (!this.clipboard || !this.clipboard.allowed) {
      return { ok: false, reason: "consent_required" };
    }
    return this.clipboard.paste();
  }

  pendingClipboard() {
    if (!this.clipboard) {
      return "";
    }
    return this.clipboard.pendingText || "";
  }
}

module.exports = { ShareSession };
