"use strict";

// The "View & control phone" window: styled like the rest of Light Phone
// Manager (same title bar as the ADB terminal), with the phone's screen in
// the middle and its buttons down the right. The screen is drawn by the
// page itself (mirror.js) from the video stream scrcpy.js receives; input on
// it goes back the same way.
//
//   ┌──────────────────────────────┐
//   │ ▯ Light Phone 3        – □ ✕ │  title bar (drag / min / max / close)
//   ├────────────────────────┬─────┤
//   │                        │  ‹  │
//   │      phone screen      │  ○  │  phone buttons
//   │       (<canvas>)       │  □  │
//   │                        │ ... │
//   └────────────────────────┴─────┘

const { BrowserWindow, ipcMain } = require("electron");
const path = require("path");

const TITLE_H = 40; // must match .titlebar height in mirror.css
const SIDE_W = 60; // must match .side width in mirror.css
const BORDER = 1; // #mirror border in mirror.css

let win = null;
let ready = false; // page loaded — until then, messages queue up
let queue = [];
let videoSize = null;
let handlers = { onInput: () => {}, onClose: () => {} };
let ipcRegistered = false;

function setHandlers(h) {
  handlers = h;
  if (ipcRegistered) return;
  ipcRegistered = true;
  const fromWin = (evt) => win && !win.isDestroyed() && evt.sender === win.webContents;
  ipcMain.on("mirror:input", (evt, msg) => fromWin(evt) && handlers.onInput(msg));
  ipcMain.on("mirror:minimize", (evt) => fromWin(evt) && win.minimize());
  ipcMain.on("mirror:toggleMaximize", (evt) => {
    if (!fromWin(evt)) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on("mirror:close", (evt) => fromWin(evt) && handlers.onClose());
}

// Window size for a phone screen of `screen` (DIPs).
function windowSizeFor(screen) {
  return { width: screen.width + SIDE_W + 2 * BORDER, height: screen.height + TITLE_H + 2 * BORDER };
}

// Lock user resizing to the phone screen's aspect ratio. The fixed chrome
// (title bar, button column, border) is passed as extra size so only the
// screen area is held to the ratio.
function lockAspect(width, height) {
  if (!win || win.isDestroyed() || !width || !height) return;
  win.setAspectRatio(width / height, { width: SIDE_W + 2 * BORDER, height: TITLE_H + 2 * BORDER });
}

// Opens the window, centred on `area`, with room for a `screen`-sized
// phone screen (DIPs).
function open(screen, area) {
  if (win && !win.isDestroyed()) {
    focus();
    return;
  }
  ready = false;
  queue = [];
  videoSize = null;
  const size = windowSizeFor(screen);
  win = new BrowserWindow({
    ...size,
    x: area.x + Math.round((area.width - size.width) / 2),
    y: area.y + Math.round((area.height - size.height) / 2),
    minWidth: 220,
    minHeight: 300,
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#000000",
    title: "Light Phone 3",
    icon: path.join(__dirname, "..", "..", "build", "icon.png"),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "mirrorPreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (process.platform === "darwin") win.setWindowButtonVisibility(false);
  lockAspect(screen.width, screen.height);
  win.loadFile(path.join(__dirname, "..", "renderer", "mirror.html"));
  win.once("ready-to-show", () => win && !win.isDestroyed() && win.show());
  win.webContents.on("did-finish-load", () => {
    ready = true;
    for (const msg of queue) win.webContents.send("mirror:video", msg);
    queue = [];
  });
  win.on("maximize", () => win.webContents.send("mirror:maximized", true));
  win.on("unmaximize", () => win.webContents.send("mirror:maximized", false));
  // ✕, Alt+F4, Cmd+W…: stop mirroring (which closes the window).
  win.on("close", () => setImmediate(() => handlers.onClose()));
  win.on("closed", () => {
    win = null;
    ready = false;
    queue = [];
  });
}

// Video stream messages from scrcpy.js, for mirror.js.
function send(msg) {
  if (!win || win.isDestroyed()) return;
  if (ready) win.webContents.send("mirror:video", msg);
  else queue.push(msg);
}

// The video's real size is known: reshape the window to fit it exactly
// (keeping its height), unless the user has maximized it.
function setVideoSize(width, height) {
  if (!win || win.isDestroyed()) return;
  const changed = !videoSize || videoSize.width !== width || videoSize.height !== height;
  videoSize = { width, height };
  lockAspect(width, height);
  if (!changed || win.isMaximized() || win.isFullScreen()) return;
  const [, contentH] = win.getContentSize();
  const screenH = Math.max(100, contentH - TITLE_H - 2 * BORDER);
  const size = windowSizeFor({ width: Math.round((screenH * width) / height), height: screenH });
  const b = win.getBounds();
  // Keep it centred where it is.
  win.setBounds({ x: b.x + Math.round((b.width - size.width) / 2), y: b.y, width: size.width, height: size.height });
}

function focus() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function close() {
  if (win && !win.isDestroyed()) win.destroy();
}

module.exports = { setHandlers, open, send, setVideoSize, focus, close, TITLE_H, SIDE_W };
