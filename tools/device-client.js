"use strict";

const {
  PROTOCOL_NAME,
  generateIdentity,
  signEnvelope,
  pairProof,
  verifyPairProof,
  fingerprintFromPublicKey,
} = require("../protocol");
const { connectPinned, waitFor } = require("./tls-client");

class DeviceClient {
  constructor({ name, platform, identity }) {
    this.identity = identity || generateIdentity();
    this.name = name;
    this.platform = platform;
    this.ws = null;
    this.inbox = [];
    this.waiters = [];
  }

  async connect(url, pin) {
    this.ws = await connectPinned({ url, pin });
    this.ws.on("message", (raw) => {
      const message = JSON.parse(String(raw));
      const waiterIndex = this.waiters.findIndex((waiter) => waiter.predicate(message));
      if (waiterIndex >= 0) {
        const waiter = this.waiters.splice(waiterIndex, 1)[0];
        waiter.resolve(message);
        return;
      }
      this.inbox.push(message);
    });
    this.send({
      type: "hello",
      body: {
        deviceId: this.identity.deviceId,
        publicKey: this.identity.publicKey,
        name: this.name,
        platform: this.platform,
        protocol: PROTOCOL_NAME,
      },
    });
    return this.wait((message) => message.type === "hello_ok" || message.type === "error");
  }

  send(partial) {
    const envelope = signEnvelope(this.identity, partial);
    this.ws.send(JSON.stringify(envelope));
    return envelope;
  }

  wait(predicate, timeoutMs = 5000) {
    const existing = this.inbox.findIndex(predicate);
    if (existing >= 0) {
      return Promise.resolve(this.inbox.splice(existing, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((item) => item !== waiter);
        reject(new Error("Timed out waiting for device message"));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  close() {
    if (this.ws) {
      this.ws.close();
    }
  }
}

module.exports = {
  DeviceClient,
  pairProof,
  verifyPairProof,
  fingerprintFromPublicKey,
  waitFor,
};
