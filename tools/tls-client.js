"use strict";

const tls = require("tls");
const { WebSocket } = require("ws");
const { certPinFromDer } = require("../protocol");

function connectPinned({ url, pin, timeoutMs = 8000 }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== "wss:") {
      reject(new Error("FineDesk signaling requires wss"));
      return;
    }
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname) || parsed.hostname.includes(":");
    const socket = tls.connect({
      host: parsed.hostname,
      port: Number(parsed.port || 443),
      servername: isIp ? undefined : parsed.hostname,
      rejectUnauthorized: false,
      minVersion: "TLSv1.2",
    });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("TLS connect timed out"));
    }, timeoutMs);
    socket.once("secureConnect", () => {
      const peer = socket.getPeerCertificate();
      const actual = certPinFromDer(peer.raw);
      if (!pin || actual !== pin) {
        clearTimeout(timer);
        socket.destroy();
        const error = new Error("TLS pin mismatch");
        error.code = "pin_mismatch";
        error.actual = actual;
        reject(error);
        return;
      }
      const ws = new WebSocket(url, {
        createConnection: () => socket,
        perMessageDeflate: false,
      });
      ws.once("open", () => {
        clearTimeout(timer);
        resolve(ws);
      });
      ws.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function waitFor(ws, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error("Timed out waiting for signaling message"));
    }, timeoutMs);
    function onMessage(raw) {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (predicate(message)) {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(message);
      }
    }
    ws.on("message", onMessage);
  });
}

module.exports = {
  connectPinned,
  waitFor,
};
