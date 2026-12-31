"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  FileVault,
  FileEngine,
  ClipboardEngine,
  sanitizeRelPath,
  validateFilesMessage,
  validateClipboardMessage,
  normalizeSessionActions,
  sessionAllowsFiles,
  sessionAllowsClipboard,
  sessionIsDataOnly,
} = require("../protocol");

function tempVault(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `finedesk-${name}-`));
  return new FileVault(root);
}

describe("FineDesk files and clipboard protocol", () => {
  it("accepts files and clipboard sessions and keeps ring separate", () => {
    assert.deepEqual(normalizeSessionActions(["files", "clipboard"]), ["files", "clipboard"]);
    assert.equal(sessionAllowsFiles(["files"]), true);
    assert.equal(sessionAllowsClipboard(["clipboard"]), true);
    assert.equal(sessionIsDataOnly(["files", "clipboard"]), true);
    assert.equal(sessionIsDataOnly(["view_screen", "files"]), false);
    assert.deepEqual(normalizeSessionActions(["ring"]), ["ring"]);
    assert.equal(normalizeSessionActions(["files", "ring"]), null);
  });

  it("rejects path escape and malformed file messages", () => {
    assert.equal(sanitizeRelPath("../secret"), null);
    assert.equal(sanitizeRelPath("/etc/passwd"), null);
    assert.equal(sanitizeRelPath("docs/notes.txt"), "docs/notes.txt");
    assert.equal(validateFilesMessage({ v: 1, kind: "list", id: "1", path: ".." }).ok, false);
    assert.equal(validateFilesMessage({ v: 1, kind: "push", id: "1", path: "", name: "../x", size: 1 }).ok, false);
    assert.equal(validateClipboardMessage({ v: 1, kind: "paste", id: "1", text: "nope" }).ok, false);
  });

  it("browses and transfers a file into the chosen folder", () => {
    const hostVault = tempVault("host");
    const viewerVault = tempVault("viewer");
    fs.mkdirSync(path.join(hostVault.root, "docs"));
    fs.writeFileSync(path.join(hostVault.root, "docs", "hello.txt"), "hello files");
    const hostOut = [];
    const viewerOut = [];
    const host = new FileEngine({ vault: hostVault, allowed: true, send: (message) => hostOut.push(message) });
    const viewer = new FileEngine({ vault: viewerVault, allowed: true, send: (message) => viewerOut.push(message) });

    viewer.list("list-1", "");
    const listResult = host.handle(viewerOut.shift());
    assert.equal(listResult.ok, true);
    const listOk = hostOut.find((item) => item.kind === "list_ok");
    assert.equal(listOk.entries.some((entry) => entry.name === "docs" && entry.dir), true);

    viewer.pull("pull-1", "docs/hello.txt");
    host.handle(viewerOut.pop());
    for (const message of hostOut.splice(0, hostOut.length)) {
      viewer.handle(message);
    }
    assert.equal(fs.readFileSync(path.join(viewerVault.root, "hello.txt"), "utf8"), "hello files");

    fs.writeFileSync(path.join(viewerVault.root, "from-phone.txt"), "phone to pc");
    viewer.push("push-1", "from-phone.txt", "");
    for (const message of viewerOut.splice(0, viewerOut.length)) {
      host.handle(message);
    }
    assert.equal(fs.readFileSync(path.join(hostVault.root, "from-phone.txt"), "utf8"), "phone to pc");
  });

  it("starts no transfer when consent is missing", () => {
    const hostVault = tempVault("deny-host");
    fs.writeFileSync(path.join(hostVault.root, "secret.txt"), "do not send");
    const sent = [];
    const host = new FileEngine({ vault: hostVault, allowed: false, send: (message) => sent.push(message) });
    const denied = host.handle({ v: 1, kind: "pull", id: "pull-denied", path: "secret.txt" });
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, "consent_required");
    assert.equal(sent[0].reason, "consent_required");
    assert.equal(fs.existsSync(path.join(hostVault.root, "secret.txt")), true);

    const viewerVault = tempVault("deny-viewer");
    const viewer = new FileEngine({ vault: viewerVault, allowed: false, send: () => {} });
    assert.equal(viewer.pull("x", "secret.txt").reason, "consent_required");
    assert.equal(fs.readdirSync(viewerVault.root).length, 0);
  });

  it("holds clipboard text until an explicit Paste", () => {
    const sent = [];
    const sender = new ClipboardEngine({ allowed: true, send: (message) => sent.push(message) });
    const receiver = new ClipboardEngine({ allowed: true, send: () => {} });
    assert.equal(sender.copy("c1", "copied text").ok, true);
    const received = receiver.handle(sent[0]);
    assert.equal(received.pending, true);
    assert.equal(receiver.wroteClipboard, false);
    assert.equal(receiver.pendingText, "copied text");
    const pasted = receiver.paste();
    assert.equal(pasted.ok, true);
    assert.equal(pasted.text, "copied text");
    assert.equal(receiver.wroteClipboard, true);
  });

  it("does not copy or paste clipboard text before Allow", () => {
    const engine = new ClipboardEngine({ allowed: false, send: () => {} });
    assert.equal(engine.copy("c1", "secret").reason, "consent_required");
    assert.equal(engine.handle({ v: 1, kind: "copy", id: "c1", text: "secret" }).reason, "consent_required");
    assert.equal(engine.paste().reason, "consent_required");
    assert.equal(engine.wroteClipboard, false);
  });
});
