"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeSessionActions,
  validateInputEvent,
  sessionAllowsControl,
} = require("../protocol");
const { InputController, createRecordingInjector } = require("../windows/src/input-controller");

function openSurface(overrides = {}) {
  return {
    async inspect() {
      return {
        allowed: true,
        reason: "ok",
        credentialField: false,
        width: 1920,
        height: 1080,
        ...overrides,
      };
    },
  };
}

describe("FineDesk input protocol", () => {
  it("accepts view_screen with optional control_input and rejects other actions", () => {
    assert.deepEqual(normalizeSessionActions(["view_screen"]), ["view_screen"]);
    assert.deepEqual(normalizeSessionActions(["view_screen", "control_input"]), ["view_screen", "control_input"]);
    assert.equal(normalizeSessionActions(["control_input"]), null);
    assert.deepEqual(normalizeSessionActions(["view_screen", "files"]), ["view_screen", "files"]);
    assert.equal(normalizeSessionActions(["files", "control_input"]), null);
    assert.deepEqual(normalizeSessionActions(["ring"]), ["ring"]);
    assert.equal(normalizeSessionActions(["view_screen", "ring"]), null);
    assert.equal(sessionAllowsControl(["view_screen", "control_input"]), true);
    assert.equal(sessionAllowsControl(["view_screen"]), false);
  });

  it("validates pointer, key, and text events and rejects junk", () => {
    const pointer = validateInputEvent({ kind: "pointer", action: "down", x: 0.25, y: 0.5 });
    assert.equal(pointer.ok, true);
    assert.equal(pointer.event.button, "left");
    assert.equal(validateInputEvent({ kind: "pointer", action: "down", x: 1.2, y: 0.5 }).ok, false);
    assert.equal(validateInputEvent({ kind: "key", action: "down", key: "Enter" }).ok, true);
    assert.equal(validateInputEvent({ kind: "text", text: "hello" }).ok, true);
    assert.equal(validateInputEvent({ kind: "text", text: "bad\u0001" }).ok, false);
    assert.equal(validateInputEvent({ kind: "clipboard", text: "nope" }).ok, false);
  });
});

describe("FineDesk input controller", () => {
  it("injects only while a consented control session is active", async () => {
    const injector = createRecordingInjector();
    const controller = new InputController({ injector, probe: openSurface() });
    const blocked = await controller.handle({ kind: "pointer", action: "move", x: 0.1, y: 0.2 });
    assert.equal(blocked.reason, "no_session");

    controller.setSession({ sessionId: "s1", actions: ["view_screen"], active: true });
    const viewOnly = await controller.handle({ kind: "pointer", action: "move", x: 0.1, y: 0.2 });
    assert.equal(viewOnly.reason, "control_not_allowed");
    assert.equal(injector.events.length, 0);

    controller.setSession({ sessionId: "s1", actions: ["view_screen", "control_input"], active: true });
    const allowed = await controller.handle({ kind: "pointer", action: "move", x: 0.1, y: 0.2 });
    assert.equal(allowed.ok, true);
    assert.equal(injector.events.length, 1);

    controller.clearSession();
    const afterStop = await controller.handle({ kind: "key", action: "down", key: "a" });
    assert.equal(afterStop.reason, "no_session");
  });

  it("refuses lock screen, UAC, and credential typing", async () => {
    const injector = createRecordingInjector();
    const locked = new InputController({
      injector,
      probe: openSurface({ allowed: false, reason: "lock_screen", credentialField: true }),
    });
    locked.setSession({ sessionId: "s1", actions: ["view_screen", "control_input"], active: true });
    assert.equal((await locked.handle({ kind: "pointer", action: "down", x: 0.4, y: 0.4 })).reason, "lock_screen");

    const uac = new InputController({
      injector,
      probe: openSurface({ allowed: false, reason: "secure_desktop", credentialField: true }),
    });
    uac.setSession({ sessionId: "s1", actions: ["view_screen", "control_input"], active: true });
    assert.equal((await uac.handle({ kind: "key", action: "down", key: "Enter" })).reason, "secure_desktop");

    const credential = new InputController({
      injector,
      probe: openSurface({ credentialField: true, reason: "credential_field" }),
    });
    credential.setSession({ sessionId: "s1", actions: ["view_screen", "control_input"], active: true });
    const typed = await credential.handle({ kind: "text", text: "secret" });
    assert.equal(typed.reason, "credential_field");
    const moved = await credential.handle({ kind: "pointer", action: "move", x: 0.2, y: 0.3 });
    assert.equal(moved.ok, true);
    assert.equal(injector.events.length, 1);
  });
});
