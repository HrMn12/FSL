"use strict";

const { validateInputEvent, sessionAllowsControl } = require("../../protocol");

const MAX_EVENTS_PER_SECOND = 180;

class InputController {
  constructor({ injector, probe, now } = {}) {
    this.injector = injector;
    this.probe = probe;
    this.now = now || (() => Date.now());
    this.session = null;
    this.windowStart = 0;
    this.windowCount = 0;
    this.lastBlockReason = "";
  }

  setSession(session) {
    this.session = session
      ? {
          sessionId: session.sessionId,
          actions: session.actions || [],
          active: session.active !== false,
        }
      : null;
    this.lastBlockReason = "";
  }

  clearSession() {
    this.session = null;
  }

  rateLimit() {
    const now = this.now();
    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    this.windowCount += 1;
    return this.windowCount <= MAX_EVENTS_PER_SECOND;
  }

  controlAllowed() {
    return Boolean(this.session && this.session.active && sessionAllowsControl(this.session.actions));
  }

  async handle(raw) {
    if (!this.session || !this.session.active) {
      return { ok: false, reason: "no_session" };
    }
    if (!sessionAllowsControl(this.session.actions)) {
      return { ok: false, reason: "control_not_allowed" };
    }
    const parsed = validateInputEvent(raw);
    if (!parsed.ok) {
      return parsed;
    }
    if (!this.rateLimit()) {
      return { ok: false, reason: "rate_limited" };
    }
    const surface = this.probe ? await this.probe.inspect() : { allowed: true, credentialField: false, width: 1, height: 1 };
    if (!surface.allowed) {
      this.lastBlockReason = surface.reason || "blocked_surface";
      return { ok: false, reason: this.lastBlockReason };
    }
    const kind = parsed.event.kind;
    if ((kind === "key" || kind === "text") && surface.credentialField) {
      this.lastBlockReason = "credential_field";
      return { ok: false, reason: "credential_field" };
    }
    if (this.injector) {
      try {
        await this.injector.apply(parsed.event, surface);
      } catch (error) {
        this.lastBlockReason = error.reason || "inject_failed";
        return { ok: false, reason: this.lastBlockReason };
      }
    }
    return { ok: true };
  }

  async release() {
    if (this.injector) {
      try {
        await this.injector.apply({ v: 1, kind: "release" }, { width: 1, height: 1 });
      } catch {
        /* ignore */
      }
    }
  }
}

function createRecordingInjector() {
  const events = [];
  return {
    events,
    async apply(event) {
      events.push(event);
    },
  };
}

module.exports = {
  InputController,
  createRecordingInjector,
  MAX_EVENTS_PER_SECOND,
};
