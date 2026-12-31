"use strict";

const fs = require("fs");
const path = require("path");

const FILES_CHANNEL = "files";
const ACTION_FILES = "files";
const CHUNK_BYTES = 12 * 1024;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_LIST_ENTRIES = 500;
const FILE_KINDS = Object.freeze(["list", "list_ok", "pull", "pull_ok", "push", "push_ok", "chunk", "done", "error"]);

function fail(reason) {
  return { ok: false, reason };
}

function sanitizeRelPath(value) {
  const raw = String(value == null ? "" : value).replace(/\\/g, "/").trim();
  if (!raw || raw === ".") {
    return "";
  }
  if (raw.startsWith("/") || raw.includes("\0") || /^[a-zA-Z]:/.test(raw)) {
    return null;
  }
  const parts = [];
  for (const part of raw.split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === ".." || part.includes("\0")) {
      return null;
    }
    parts.push(part);
  }
  return parts.join("/");
}

function sanitizeFileName(value) {
  const name = String(value || "").trim();
  if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\\") || name.includes("\0")) {
    return null;
  }
  if (name.length > 180) {
    return null;
  }
  return name;
}

function validateFilesMessage(payload) {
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
  if (value.v !== 1 || typeof value.kind !== "string" || !FILE_KINDS.includes(value.kind)) {
    return fail("bad_kind");
  }
  if (typeof value.id !== "string" || !value.id || value.id.length > 80) {
    return fail("bad_id");
  }
  const message = { v: 1, kind: value.kind, id: value.id };
  if (value.kind === "list" || value.kind === "list_ok" || value.kind === "pull") {
    const rel = sanitizeRelPath(value.path);
    if (rel == null) {
      return fail("bad_path");
    }
    message.path = rel;
  }
  if (value.kind === "list_ok") {
    if (!Array.isArray(value.entries) || value.entries.length > MAX_LIST_ENTRIES) {
      return fail("bad_entries");
    }
    message.entries = [];
    for (const entry of value.entries) {
      const name = sanitizeFileName(entry && entry.name);
      if (!name) {
        return fail("bad_entry");
      }
      message.entries.push({
        name,
        dir: Boolean(entry.dir),
        size: Number.isFinite(entry.size) ? Math.max(0, Math.floor(entry.size)) : 0,
      });
    }
  }
  if (value.kind === "pull_ok") {
    const name = sanitizeFileName(value.name);
    const size = Number(value.size);
    if (!name || !Number.isFinite(size) || size < 0 || size > MAX_FILE_BYTES) {
      return fail("bad_file");
    }
    message.name = name;
    message.size = Math.floor(size);
  }
  if (value.kind === "push") {
    const dir = sanitizeRelPath(value.path);
    const name = sanitizeFileName(value.name);
    const size = Number(value.size);
    if (dir == null || !name || !Number.isFinite(size) || size < 0 || size > MAX_FILE_BYTES) {
      return fail("bad_file");
    }
    message.path = dir;
    message.name = name;
    message.size = Math.floor(size);
  }
  if (value.kind === "chunk") {
    const offset = Number(value.offset);
    if (!Number.isFinite(offset) || offset < 0 || typeof value.data !== "string") {
      return fail("bad_chunk");
    }
    let bytes;
    try {
      bytes = Buffer.from(value.data, "base64");
    } catch {
      return fail("bad_chunk");
    }
    if (!bytes.length || bytes.length > CHUNK_BYTES) {
      return fail("bad_chunk");
    }
    message.offset = Math.floor(offset);
    message.data = value.data;
    message.bytes = bytes;
  }
  if (value.kind === "error") {
    message.reason = String(value.reason || "error").slice(0, 80);
  }
  return { ok: true, message };
}

class FileVault {
  constructor(root) {
    this.setRoot(root);
  }

  setRoot(root) {
    const resolved = path.resolve(String(root || ""));
    fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
    this.root = resolved;
    return this.root;
  }

  resolve(rel) {
    const clean = sanitizeRelPath(rel);
    if (clean == null) {
      return null;
    }
    const target = path.resolve(this.root, clean);
    const rootWithSep = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (target !== this.root && !target.startsWith(rootWithSep)) {
      return null;
    }
    return target;
  }

  list(rel) {
    const target = this.resolve(rel);
    if (!target) {
      return fail("bad_path");
    }
    let stat;
    try {
      stat = fs.statSync(target);
    } catch {
      return fail("missing");
    }
    if (!stat.isDirectory()) {
      return fail("not_a_folder");
    }
    const names = fs.readdirSync(target).sort((a, b) => a.localeCompare(b));
    const entries = [];
    for (const name of names) {
      if (entries.length >= MAX_LIST_ENTRIES) {
        break;
      }
      const child = path.join(target, name);
      let info;
      try {
        info = fs.statSync(child);
      } catch {
        continue;
      }
      entries.push({
        name,
        dir: info.isDirectory(),
        size: info.isFile() ? info.size : 0,
      });
    }
    return { ok: true, path: sanitizeRelPath(rel) || "", entries };
  }

  read(rel) {
    const target = this.resolve(rel);
    if (!target) {
      return fail("bad_path");
    }
    let stat;
    try {
      stat = fs.statSync(target);
    } catch {
      return fail("missing");
    }
    if (!stat.isFile()) {
      return fail("not_a_file");
    }
    if (stat.size > MAX_FILE_BYTES) {
      return fail("too_large");
    }
    return {
      ok: true,
      name: path.basename(target),
      size: stat.size,
      bytes: fs.readFileSync(target),
    };
  }

  write(dir, name, bytes) {
    const folder = this.resolve(dir);
    const cleanName = sanitizeFileName(name);
    if (!folder || !cleanName) {
      return fail("bad_path");
    }
    if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FILE_BYTES) {
      return fail("too_large");
    }
    let stat;
    try {
      stat = fs.statSync(folder);
    } catch {
      return fail("missing");
    }
    if (!stat.isDirectory()) {
      return fail("not_a_folder");
    }
    const target = path.resolve(folder, cleanName);
    const rootWithSep = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (target !== this.root && !target.startsWith(rootWithSep)) {
      return fail("bad_path");
    }
    fs.writeFileSync(target, bytes, { mode: 0o600 });
    return { ok: true, path: path.relative(this.root, target).split(path.sep).join("/"), size: bytes.length };
  }
}

function chunkMessages(id, bytes) {
  const messages = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_BYTES));
    messages.push({
      v: 1,
      kind: "chunk",
      id,
      offset,
      data: slice.toString("base64"),
    });
  }
  return messages;
}

class FileEngine {
  constructor(options = {}) {
    this.vault = options.vault;
    this.allowed = Boolean(options.allowed);
    this.send = options.send || (() => {});
    this.onLocalWrite = options.onLocalWrite || (() => {});
    this.incoming = null;
    this.outgoingPull = null;
  }

  setAllowed(allowed) {
    this.allowed = Boolean(allowed);
    if (!this.allowed) {
      this.incoming = null;
      this.outgoingPull = null;
    }
  }

  list(id, rel) {
    if (!this.allowed) {
      return;
    }
    this.send({ v: 1, kind: "list", id, path: sanitizeRelPath(rel) || "" });
  }

  pull(id, rel, destName) {
    if (!this.allowed) {
      return fail("consent_required");
    }
    const clean = sanitizeRelPath(rel);
    if (clean == null) {
      return fail("bad_path");
    }
    this.outgoingPull = { id, destName: destName || path.posix.basename(clean) };
    this.send({ v: 1, kind: "pull", id, path: clean });
    return { ok: true };
  }

  push(id, localRel, destDir) {
    if (!this.allowed) {
      return fail("consent_required");
    }
    const file = this.vault.read(localRel);
    if (!file.ok) {
      return file;
    }
    this.send({
      v: 1,
      kind: "push",
      id,
      path: sanitizeRelPath(destDir) || "",
      name: file.name,
      size: file.size,
    });
    for (const chunk of chunkMessages(id, file.bytes)) {
      this.send(chunk);
    }
    this.send({ v: 1, kind: "done", id });
    return { ok: true };
  }

  handle(payload) {
    if (!this.allowed) {
      const parsed = validateFilesMessage(payload);
      const id = parsed.ok ? parsed.message.id : "denied";
      this.send({ v: 1, kind: "error", id, reason: "consent_required" });
      return fail("consent_required");
    }
    const parsed = validateFilesMessage(payload);
    if (!parsed.ok) {
      return parsed;
    }
    const message = parsed.message;
    if (message.kind === "list") {
      const listed = this.vault.list(message.path);
      if (!listed.ok) {
        this.send({ v: 1, kind: "error", id: message.id, reason: listed.reason });
        return listed;
      }
      this.send({ v: 1, kind: "list_ok", id: message.id, path: listed.path, entries: listed.entries });
      return listed;
    }
    if (message.kind === "pull") {
      const file = this.vault.read(message.path);
      if (!file.ok) {
        this.send({ v: 1, kind: "error", id: message.id, reason: file.reason });
        return file;
      }
      this.send({ v: 1, kind: "pull_ok", id: message.id, name: file.name, size: file.size });
      for (const chunk of chunkMessages(message.id, file.bytes)) {
        this.send(chunk);
      }
      this.send({ v: 1, kind: "done", id: message.id });
      return { ok: true };
    }
    if (message.kind === "push") {
      this.incoming = {
        id: message.id,
        dir: message.path,
        name: message.name,
        size: message.size,
        chunks: [],
        received: 0,
      };
      this.send({ v: 1, kind: "push_ok", id: message.id });
      return { ok: true };
    }
    if (message.kind === "pull_ok") {
      this.outgoingPull = {
        ...(this.outgoingPull || {}),
        id: message.id,
        name: message.name,
        size: message.size,
        chunks: [],
        received: 0,
      };
      return { ok: true };
    }
    if (message.kind === "chunk") {
      const target = this.incoming && this.incoming.id === message.id ? this.incoming : this.outgoingPull;
      if (!target || target.id !== message.id) {
        return fail("unexpected_chunk");
      }
      if (message.offset !== target.received) {
        return fail("bad_offset");
      }
      target.chunks.push(message.bytes);
      target.received += message.bytes.length;
      if (target.received > (target.size || MAX_FILE_BYTES)) {
        this.incoming = this.incoming && this.incoming.id === message.id ? null : this.incoming;
        this.outgoingPull = this.outgoingPull && this.outgoingPull.id === message.id ? null : this.outgoingPull;
        return fail("too_large");
      }
      return { ok: true };
    }
    if (message.kind === "done") {
      if (this.incoming && this.incoming.id === message.id) {
        const bytes = Buffer.concat(this.incoming.chunks, this.incoming.received);
        const written = this.vault.write(this.incoming.dir, this.incoming.name, bytes);
        this.incoming = null;
        if (written.ok) {
          this.onLocalWrite(written);
        }
        return written;
      }
      if (this.outgoingPull && this.outgoingPull.id === message.id) {
        const bytes = Buffer.concat(this.outgoingPull.chunks || [], this.outgoingPull.received || 0);
        const name = this.outgoingPull.destName || this.outgoingPull.name;
        const written = this.vault.write("", name, bytes);
        this.outgoingPull = null;
        if (written.ok) {
          this.onLocalWrite(written);
        }
        return written;
      }
      return fail("unexpected_done");
    }
    return { ok: true, message };
  }
}

module.exports = {
  FILES_CHANNEL,
  ACTION_FILES,
  CHUNK_BYTES,
  MAX_FILE_BYTES,
  MAX_LIST_ENTRIES,
  sanitizeRelPath,
  sanitizeFileName,
  validateFilesMessage,
  FileVault,
  FileEngine,
  chunkMessages,
};
