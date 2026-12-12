"use strict";

// Preload for the ADB terminal window (see adbTerminal.js). Deliberately a
// separate, much smaller API than preload.js — this window only gets the
// terminal's own channels.
const { contextBridge, ipcRenderer } = require("electron");

function on(channel, callback) {
  const listener = (_evt, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("term", {
  platform: process.platform,
  accept: () => ipcRenderer.invoke("adbTerminal:accept"),
  getDevice: () => ipcRenderer.invoke("adbTerminal:getDevice"),
  run: (line) => ipcRenderer.invoke("adbTerminal:run", line),
  input: (text) => ipcRenderer.invoke("adbTerminal:input", text),
  eof: () => ipcRenderer.invoke("adbTerminal:eof"),
  kill: () => ipcRenderer.invoke("adbTerminal:kill"),
  minimize: () => ipcRenderer.invoke("adbTerminal:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("adbTerminal:toggleMaximize"),
  close: () => ipcRenderer.invoke("adbTerminal:close"),
  onOutput: (cb) => on("adbTerminal:output", cb),
  onExit: (cb) => on("adbTerminal:exit", cb),
  onDevice: (cb) => on("adbTerminal:device", cb),
  onMaximized: (cb) => on("adbTerminal:maximized", cb),
});
