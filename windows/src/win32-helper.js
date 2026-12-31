"use strict";

const { spawn } = require("child_process");
const path = require("path");
const readline = require("readline");

class Win32InputHelper {
  constructor() {
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = null;
  }

  start() {
    if (this.proc) {
      return this.ready;
    }
    const script = path.join(__dirname, "..", "helper", "input-helper.ps1");
    this.proc = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
    );
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Windows input helper timed out")), 8000);
      this.proc.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      this.proc.once("spawn", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const lines = readline.createInterface({ input: this.proc.stdout });
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const waiter = this.pending.get(message.id);
      if (!waiter) {
        return;
      }
      this.pending.delete(message.id);
      waiter.resolve(message);
    });
    this.proc.on("exit", () => {
      for (const waiter of this.pending.values()) {
        waiter.resolve({ ok: false, reason: "helper_exit" });
      }
      this.pending.clear();
      this.proc = null;
      this.ready = null;
    });
    this.proc.stderr.on("data", () => {
      /* helper diagnostics stay off the session log */
    });
    return this.ready;
  }

  call(payload, timeoutMs = 3000) {
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.resolve({ ok: false, reason: "helper_unavailable" });
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, reason: "helper_timeout" });
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      });
      this.proc.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
    });
  }

  async probe() {
    await this.start();
    return this.call({ op: "probe" });
  }

  async inject(event) {
    await this.start();
    return this.call({ op: "inject", event });
  }

  async stop() {
    if (!this.proc) {
      return;
    }
    try {
      await this.call({ op: "quit" }, 1500);
    } catch {
      /* ignore */
    }
    try {
      this.proc.kill();
    } catch {
      /* ignore */
    }
    this.proc = null;
    this.ready = null;
  }
}

module.exports = { Win32InputHelper };
