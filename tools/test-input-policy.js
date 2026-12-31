"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseInputMessage, shouldDropInput } = require("../protocol/input-policy");

describe("FineDesk input policy", () => {
  it("accepts pointer, text, edit keys, and navigation", () => {
    assert.equal(parseInputMessage({ kind: "pointer", phase: "down", x: 0.2, y: 0.8 }).ok, true);
    assert.equal(parseInputMessage({ kind: "text", text: "hello" }).ok, true);
    assert.equal(parseInputMessage({ kind: "key", key: "Backspace" }).ok, true);
    assert.equal(parseInputMessage({ kind: "nav", key: "Home" }).ok, true);
  });

  it("rejects unlock, credential, and malformed input", () => {
    assert.equal(parseInputMessage({ kind: "unlock" }).ok, false);
    assert.equal(parseInputMessage({ kind: "pin", text: "1234" }).ok, false);
    assert.equal(parseInputMessage({ kind: "password", text: "secret" }).ok, false);
    assert.equal(parseInputMessage({ kind: "pointer", phase: "tap", x: 0.1, y: 0.1 }).ok, false);
    assert.equal(parseInputMessage({ kind: "text", text: "" }).ok, false);
    assert.equal(parseInputMessage("not-json").ok, false);
  });

  it("drops input when the session is idle, locked, or on a credential field", () => {
    assert.equal(shouldDropInput({ sessionActive: false, controlAllowed: true }).drop, true);
    assert.equal(shouldDropInput({ sessionActive: true, controlAllowed: false }).drop, true);
    assert.equal(
      shouldDropInput({ sessionActive: true, controlAllowed: true, keyguardLocked: true }).reason,
      "locked"
    );
    assert.equal(
      shouldDropInput({ sessionActive: true, controlAllowed: true, passwordField: true }).reason,
      "credential_ui"
    );
    assert.equal(
      shouldDropInput({ sessionActive: true, controlAllowed: true, lockCredentialUi: true }).reason,
      "credential_ui"
    );
    assert.equal(shouldDropInput({ sessionActive: true, controlAllowed: true }).drop, false);
  });
});
