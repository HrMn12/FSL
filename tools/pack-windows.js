"use strict";

const { spawnSync } = require("child_process");
const path = require("path");

const windowsDir = path.join(__dirname, "..", "windows");
const result = spawnSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["electron-packager", ".", "FineDesk", "--platform=win32", "--arch=x64", "--out=dist", "--overwrite"],
  { cwd: windowsDir, stdio: "inherit", shell: process.platform === "win32" }
);
process.exit(result.status || 0);
