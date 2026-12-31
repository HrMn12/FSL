"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

describe("FineDesk secret store", () => {
  it("wraps the identity private key when a keystore is available", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "finedesk-store-"));
    process.env.FINEDESK_DATA = dir;
    delete require.cache[require.resolve("../windows/src/store")];
    const store = require("../windows/src/store");
    const fakeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(`wrapped:${value}`, "utf8"),
      decryptString: (buf) => String(buf).replace(/^wrapped:/, ""),
    };
    const identity = store.loadIdentity(fakeStorage);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "identity.json"), "utf8"));
    assert.equal(saved.wrapped, true);
    assert.notEqual(saved.privateKey, identity.privateKey);
    assert.equal(saved.privateKey.includes(identity.privateKey), false);
    const loaded = store.loadIdentity(fakeStorage);
    assert.equal(loaded.privateKey, identity.privateKey);
    const blocked = {
      isEncryptionAvailable: () => false,
    };
    assert.throws(() => store.loadIdentity(blocked), /keystore/);
  });
});
