"use strict";

// Bridge for the "View & control phone" window (mirror.html / mirror.js).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mirror", {
  platform: process.platform,
  // Touch / scroll / key / text / button input for the phone (see scrcpy.js handleInput).
  input: (msg) => ipcRenderer.send("mirror:input", msg),
  minimize: () => ipcRenderer.send("mirror:minimize"),
  toggleMaximize: () => ipcRenderer.send("mirror:toggleMaximize"),
  close: () => ipcRenderer.send("mirror:close"),
  onVideo: (cb) => ipcRenderer.on("mirror:video", (_e, msg) => cb(msg)),
  onMaximized: (cb) => ipcRenderer.on("mirror:maximized", (_e, max) => cb(max)),
});
