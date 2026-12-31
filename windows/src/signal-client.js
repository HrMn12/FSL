"use strict";

const { PROTOCOL_NAME, signEnvelope } = require("../../protocol");
const { connectPinned } = require("../../tools/tls-client");

class SignalClient {
  constructor(identity) {
    this.identity = identity;
    this.ws = null;
    this.handlers = new Set();
  }

  onMessage(handler) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  async connect(url, pin) {
    this.close();
    this.ws = await connectPinned({ url, pin });
    this.ws.on("message", (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      for (const handler of this.handlers) {
        handler(message);
      }
    });
    const helloWait = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Signaling hello timed out")), 8000);
      const off = this.onMessage((message) => {
        if (message.type === "hello_ok") {
          clearTimeout(timer);
          off();
          resolve(message);
        }
        if (message.type === "error") {
          clearTimeout(timer);
          off();
          reject(new Error((message.body && message.body.message) || "Signaling hello failed"));
        }
      });
    });
    this.send({
      type: "hello",
      body: {
        deviceId: this.identity.deviceId,
        publicKey: this.identity.publicKey,
        name: this.identity.name,
        platform: process.platform === "win32" ? "windows" : process.platform,
        protocol: PROTOCOL_NAME,
      },
    });
    await helloWait;
  }

  send(partial) {
    if (!this.ws || this.ws.readyState !== 1) {
      throw new Error("Signaling is not connected");
    }
    const envelope = signEnvelope(this.identity, partial);
    this.ws.send(JSON.stringify(envelope));
    return envelope;
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
  }
}

module.exports = { SignalClient };
