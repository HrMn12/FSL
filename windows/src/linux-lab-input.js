"use strict";

const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const KEY_MAP = {
  Enter: "Return",
  Backspace: "BackSpace",
  Tab: "Tab",
  Escape: "Escape",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "Prior",
  PageDown: "Next",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Shift: "Shift_L",
  Control: "Control_L",
  Alt: "Alt_L",
  Meta: "Super_L",
  Space: "space",
  Insert: "Insert",
  CapsLock: "Caps_Lock",
};

function pixel(unit, size) {
  return Math.round(unit * Math.max(0, size - 1));
}

async function xdotool(args) {
  await execFileAsync("xdotool", args, { timeout: 2000 });
}

function createLinuxLabProbe(options = {}) {
  return {
    async inspect() {
      if (options.surface === "locked") {
        return {
          allowed: false,
          reason: "lock_screen",
          credentialField: true,
          width: 1920,
          height: 1080,
        };
      }
      if (options.surface === "uac") {
        return {
          allowed: false,
          reason: "secure_desktop",
          credentialField: true,
          width: 1920,
          height: 1080,
        };
      }
      let width = 1920;
      let height = 1080;
      try {
        const { stdout } = await execFileAsync("xdotool", ["getdisplaygeometry"], { timeout: 2000 });
        const parts = String(stdout).trim().split(/\s+/);
        width = Number(parts[0]) || width;
        height = Number(parts[1]) || height;
      } catch {
        /* keep fallback */
      }
      return {
        allowed: true,
        reason: options.surface === "credential" ? "credential_field" : "ok",
        credentialField: options.surface === "credential",
        width,
        height,
      };
    },
  };
}

function createLinuxLabInjector() {
  return {
    async apply(event, surface) {
      const width = surface.width || 1920;
      const height = surface.height || 1080;
      if (event.kind === "release") {
        await xdotool(["mouseup", "1"]);
        await xdotool(["mouseup", "2"]);
        await xdotool(["mouseup", "3"]);
        return;
      }
      if (event.kind === "pointer") {
        const x = String(pixel(event.x, width));
        const y = String(pixel(event.y, height));
        await xdotool(["mousemove", "--sync", x, y]);
        const button = event.button === "right" ? "3" : event.button === "middle" ? "2" : "1";
        if (event.action === "down") {
          await xdotool(["mousedown", button]);
        } else if (event.action === "up") {
          await xdotool(["mouseup", button]);
        }
        return;
      }
      if (event.kind === "wheel") {
        const x = String(pixel(event.x, width));
        const y = String(pixel(event.y, height));
        await xdotool(["mousemove", "--sync", x, y]);
        const steps = Math.max(1, Math.abs(Math.round(event.dy || event.dx || 1)));
        const button = (event.dy || 0) < 0 || ((event.dy || 0) === 0 && (event.dx || 0) < 0) ? "4" : "5";
        for (let i = 0; i < steps; i += 1) {
          await xdotool(["click", button]);
        }
        return;
      }
      if (event.kind === "key") {
        const mapped = KEY_MAP[event.key] || (event.key.length === 1 ? event.key : null);
        if (!mapped) {
          return;
        }
        const mods = [];
        if (event.ctrl) mods.push("ctrl");
        if (event.alt) mods.push("alt");
        if (event.shift) mods.push("shift");
        if (event.meta) mods.push("super");
        const chord = mods.length ? `${mods.join("+")}+${mapped}` : mapped;
        await xdotool([event.action === "down" ? "keydown" : "keyup", chord]);
        return;
      }
      if (event.kind === "text") {
        await xdotool(["type", "--delay", "0", "--", event.text]);
      }
    },
  };
}

module.exports = {
  createLinuxLabProbe,
  createLinuxLabInjector,
};
