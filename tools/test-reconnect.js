"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { startSignaling } = require("../signaling/server");
const { generateIdentity } = require("../protocol");
const { SignalClient } = require("../windows/src/signal-client");
const { InputController, createRecordingInjector } = require("../windows/src/input-controller");

function openSurface() {
  return {
    async inspect() {
      return { allowed: true, reason: "ok", credentialField: false, width: 1920, height: 1080 };
    },
  };
}

describe("FineDesk signaling reconnect", () => {
  it("reconnects signaling without restoring a control session", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "finedesk-reconn-"));
    const server = await startSignaling({ dataDir, port: 0, host: "127.0.0.1" });
    const url = `wss://127.0.0.1:${server.port}/signal`;
    const identity = generateIdentity();
    identity.name = "Desk PC";
    const client = new SignalClient(identity);
    const statuses = [];
    client.onStatus((status, detail) => statuses.push({ status, restoreInput: detail && detail.restoreInput }));

    const injector = createRecordingInjector();
    const controller = new InputController({ injector, probe: openSurface() });
    controller.setSession({ sessionId: "s1", actions: ["view_screen", "control_input"], active: true });
    assert.equal((await controller.handle({ kind: "pointer", action: "move", x: 0.2, y: 0.2 })).ok, true);

    try {
      await client.connect(url, server.pin);
      client.ws.close();
      await new Promise((resolve) => setTimeout(resolve, 50));
      controller.clearSession();
      await Promise.resolve(controller.release());
      const blocked = await controller.handle({ kind: "pointer", action: "move", x: 0.3, y: 0.3 });
      assert.equal(blocked.reason, "no_session");

      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !statuses.some((item) => item.status === "reconnected")) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(statuses.some((item) => item.status === "dropped" && item.restoreInput === false), true);
      assert.equal(statuses.some((item) => item.status === "reconnected" && item.restoreInput === false), true);
      const after = await controller.handle({ kind: "key", action: "down", key: "a" });
      assert.equal(after.reason, "no_session");
      assert.equal(injector.events.filter((event) => event.kind !== "release").length, 1);
    } finally {
      client.close();
      await server.close();
    }
  });
});
