"use strict";

const { Win32InputHelper } = require("./win32-helper");
const { createLinuxLabInjector, createLinuxLabProbe } = require("./linux-lab-input");

function mapProbe(result) {
  if (!result || (result.ok === false && result.allowed === undefined)) {
    return {
      allowed: false,
      reason: (result && result.reason) || "helper_unavailable",
      credentialField: true,
      width: 1,
      height: 1,
    };
  }
  return {
    allowed: Boolean(result.allowed),
    reason: result.reason || "ok",
    credentialField: Boolean(result.credentialField),
    width: result.width || 1,
    height: result.height || 1,
  };
}

function createHostInput(options = {}) {
  if (options.injector || options.probe) {
    return {
      injector: options.injector,
      probe: options.probe,
      async start() {},
      async stop() {},
    };
  }

  if (process.platform === "win32") {
    const helper = new Win32InputHelper();
    return {
      helper,
      probe: {
        async inspect() {
          return mapProbe(await helper.probe());
        },
      },
      injector: {
        async apply(event) {
          const result = await helper.inject(event);
          if (!result || result.ok === false) {
            const error = new Error((result && result.reason) || "inject_failed");
            error.reason = (result && result.reason) || "inject_failed";
            throw error;
          }
        },
      },
      async start() {
        await helper.start();
      },
      async stop() {
        await helper.stop();
      },
    };
  }

  const surface = process.env.FINEDESK_SURFACE || "";
  return {
    probe: createLinuxLabProbe({ surface }),
    injector: createLinuxLabInjector(),
    async start() {},
    async stop() {},
  };
}

module.exports = {
  createHostInput,
  mapProbe,
};
