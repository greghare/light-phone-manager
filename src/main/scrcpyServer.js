"use strict";

// Finds scrcpy's server (github.com/Genymobile/scrcpy) — the small program
// that runs on the phone and streams its screen. Only the server is used:
// the app shows the stream in its own window (see scrcpy.js), not scrcpy's
// desktop client.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");

// The server refuses to start unless told its own exact version, so this
// must match the file scripts/fetch-scrcpy.js downloads.
const SERVER_VERSION = require("./scrcpyVersion");

// In priority order:
//   1. LTM_SCRCPY_SERVER (+ LTM_SCRCPY_SERVER_VERSION if it's a different
//      version), e.g. the Nix build pointing at its own scrcpy package.
//   2. The bundled copy: process.resourcesPath/scrcpy/ when packaged, or
//      resources/scrcpy/ in a dev checkout after `npm run fetch-scrcpy`.
// Null if none exists.
function resolveScrcpyServer() {
  if (process.env.LTM_SCRCPY_SERVER && fs.existsSync(process.env.LTM_SCRCPY_SERVER)) {
    return { path: process.env.LTM_SCRCPY_SERVER, version: process.env.LTM_SCRCPY_SERVER_VERSION || SERVER_VERSION };
  }
  const isPackaged = app && typeof app.isPackaged === "boolean" ? app.isPackaged : false;
  const file = isPackaged
    ? path.join(process.resourcesPath, "scrcpy", "scrcpy-server")
    : path.join(__dirname, "..", "..", "resources", "scrcpy", "scrcpy-server");
  return fs.existsSync(file) ? { path: file, version: SERVER_VERSION } : null;
}

module.exports = { resolveScrcpyServer };
