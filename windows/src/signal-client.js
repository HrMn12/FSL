"use strict";

const { PROTOCOL_NAME, signEnvelope } = require("../../protocol");
const { connectPinned } = require("../../tools/tls-client");

class SignalClient {
  constructor(identity) {
    this.identity = identity;
    this.ws = null;
    this.handlers = new Set();
    this.statusHandlers = new Set();
    this.url = "";
    this.pin = "";
    this.closedByUser = false;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.helloOk = null;
    this.connecting = false;
    this.everConnected = false;
  }

  onMessage(handler) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onStatus(handler) {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  emitStatus(status, detail) {
    for (const handler of this.statusHandlers) {
      handler(status, detail);
    }
  }

  async connect(url, pin) {
    this.url = url;
    this.pin = pin;
    this.closedByUser = false;
    this.reconnectAttempt = 0;
    await this.openSocket(false);
  }

  async openSocket(isReconnect) {
    if (this.connecting) {
      return;
    }
    this.connecting = true;
    this.clearReconnect();
    this.dropSocket();
    try {
      this.ws = await connectPinned({ url: this.url, pin: this.pin });
      this.ws.on("message", (raw) => {
        let message;
        try {
          message = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (message.type === "hello_ok") {
          this.helloOk = message;
        }
        for (const handler of this.handlers) {
          handler(message);
        }
      });
      this.ws.on("close", () => {
        this.ws = null;
        if (this.closedByUser) {
          return;
        }
        this.emitStatus("dropped", { restoreInput: false });
        if (this.everConnected) {
          this.scheduleReconnect();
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
      const hello = await helloWait;
      this.reconnectAttempt = 0;
      this.everConnected = true;
      this.emitStatus(isReconnect ? "reconnected" : "connected", { restoreInput: false, hello });
      return hello;
    } catch (error) {
      this.dropSocket();
      if (!this.closedByUser && this.everConnected) {
        this.emitStatus("dropped", { restoreInput: false, error: error.message });
        this.scheduleReconnect();
      }
      throw error;
    } finally {
      this.connecting = false;
    }
  }

  scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer || !this.url) {
      return;
    }
    const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 15000);
    this.reconnectAttempt += 1;
    this.emitStatus("reconnecting", { restoreInput: false, delay });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket(true).catch(() => {});
    }, delay);
  }

  clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  send(partial) {
    if (!this.ws || this.ws.readyState !== 1) {
      throw new Error("Signaling is not connected");
    }
    const envelope = signEnvelope(this.identity, partial);
    this.ws.send(JSON.stringify(envelope));
    return envelope;
  }

  dropSocket() {
    if (this.ws) {
      try {
        this.ws.removeAllListeners("close");
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
  }

  close() {
    this.closedByUser = true;
    this.clearReconnect();
    this.dropSocket();
  }
}

module.exports = { SignalClient };
