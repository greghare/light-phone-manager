"use strict";

// Hidden "ADB terminal" — an advanced-user window (opened with Ctrl+Shift+A or Ctrl+`,
// Cmd+Shift+A on macOS) for running arbitrary adb commands against the
// connected Light Phone. It's its own BrowserWindow with its own page
// (renderer/terminal.html) rather than a modal in the main window, because
// the main renderer re-renders its whole DOM on every state change, which
// would keep wiping a terminal's input focus and half-typed command.
//
// Safety rails, such as they are:
//   - Nothing runs until the user has ticked through the warning shown in
//     the window (`accepted`, reset every time the window is closed).
//   - Every command is pinned to the connected Light Phone with `-s <serial>`;
//     the user can't pass their own device-targeting flags.
//   - Commands are spawned directly (no host shell), so the input is only
//     ever adb's arguments — `shell ...` still runs whatever it's given on
//     the *phone*, which is the point.
const { BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const { spawn } = require("child_process");
const { resolveAdbPath } = require("./adbPath");

let win = null;
let accepted = false;
let proc = null; // { id, child, interactive } — at most one command runs at a time, like a real terminal
let nextId = 1;
let getDeviceState = () => ({ status: "none" });
let requireConnectedDevice = () => {
  throw new Error("Connect your Light Phone 3 first.");
};

// Global adb options that pick a device or server — the terminal always
// targets the connected Light Phone itself, so these are refused.
const TARGETING_FLAGS = new Set(["-s", "-d", "-e", "-t", "-H", "-P", "-L"]);

function init({ getDevice, requireDevice }) {
  getDeviceState = getDevice;
  requireConnectedDevice = requireDevice;
  registerIpc();
}

function open() {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 960,
    height: 620,
    minWidth: 600,
    minHeight: 380,
    backgroundColor: "#000000",
    title: "ADB Terminal — Light Phone Manager",
    icon: path.join(__dirname, "..", "..", "build", "icon.png"),
    // Same chrome as the main window: hidden native title bar, our own
    // drag region and window buttons (see terminal.html).
    titleBarStyle: "hidden",
    webPreferences: {
      preload: path.join(__dirname, "terminalPreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (process.platform === "darwin") win.setWindowButtonVisibility(false);
  win.loadFile(path.join(__dirname, "..", "renderer", "terminal.html"));
  win.on("maximize", () => sendToWin("adbTerminal:maximized", true));
  win.on("unmaximize", () => sendToWin("adbTerminal:maximized", false));
  win.on("closed", () => {
    killProc();
    accepted = false;
    win = null;
  });
}

function close() {
  if (win && !win.isDestroyed()) win.close();
}

function sendToWin(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// Called by main.js whenever the device state changes, so the terminal's
// header can show what it's connected to.
function notifyDevice(state) {
  sendToWin("adbTerminal:device", publicDevice(state));
}

function publicDevice(state) {
  return { status: state.status, serial: state.serial || null, model: state.model || null };
}

function killProc() {
  if (!proc) return;
  try {
    proc.child.kill();
  } catch {
    // already gone
  }
}

// Splits a command line into arguments the way a POSIX shell would for
// quoting purposes: whitespace separates, '...' is literal, "..." allows
// \" and \\ escapes, and outside quotes a backslash escapes a following
// space, quote or backslash — any other backslash is kept, so unquoted
// Windows paths like C:\Users\me\file.apk work as typed.
// No variables, globbing or operators — those are passed through literally
// (and `shell` hands them to the phone's own shell, which does expand them).
function tokenize(line) {
  const out = [];
  let cur = "";
  let inToken = false;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && (line[i + 1] === '"' || line[i + 1] === "\\")) cur += line[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (ch === "\\" && /[\s"'\\]/.test(line[i + 1] || "")) {
      cur += line[++i];
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        out.push(cur);
        cur = "";
        inToken = false;
      }
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (quote) throw new Error(`Unterminated ${quote === '"' ? "double" : "single"} quote.`);
  if (inToken) out.push(cur);
  return out;
}

function fromTerminal(evt) {
  return win && !win.isDestroyed() && evt.sender === win.webContents;
}

function registerIpc() {
  ipcMain.handle("adbTerminal:accept", (evt) => {
    if (!fromTerminal(evt)) return false;
    accepted = true;
    return true;
  });

  ipcMain.handle("adbTerminal:getDevice", () => publicDevice(getDeviceState()));

  // Starts one adb command. Output streams back as adbTerminal:output events
  // and finishes with adbTerminal:exit. A bare `shell` starts an interactive
  // (non-pty) shell session whose stdin is fed by adbTerminal:input.
  ipcMain.handle("adbTerminal:run", (evt, line) => {
    if (!fromTerminal(evt)) throw new Error("Not allowed.");
    if (!accepted) throw new Error("Accept the warning first.");
    if (proc) throw new Error("A command is already running — press Ctrl+C to stop it first.");

    let args = tokenize(String(line || ""));
    if (args[0] === "adb") args = args.slice(1);
    if (args.length === 0) throw new Error("Enter an adb command, e.g. shell pm list packages");
    // Global options come before the subcommand; flags after it (e.g.
    // `logcat -d`, `shell ls -t`) belong to the subcommand and are fine.
    for (const a of args) {
      if (!a.startsWith("-")) break;
      if (TARGETING_FLAGS.has(a)) {
        throw new Error(`"${a}" isn't allowed here — commands always run on the connected Light Phone.`);
      }
    }

    const serial = requireConnectedDevice();
    const interactive = args.length === 1 && args[0] === "shell";
    const { path: adbPath } = resolveAdbPath();
    const id = nextId++;
    const child = spawn(adbPath, ["-s", serial, ...args], { windowsHide: true });
    proc = { id, child, interactive };

    const forward = (stream) => (text) => sendToWin("adbTerminal:output", { id, stream, text });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", forward("stdout"));
    child.stderr.on("data", forward("stderr"));
    child.stdin.on("error", () => {}); // writing after the process exited — nothing to do
    child.on("error", (err) => {
      sendToWin("adbTerminal:output", { id, stream: "stderr", text: `${err.message}\n` });
    });
    child.on("close", (code, signal) => {
      if (proc && proc.id === id) proc = null;
      sendToWin("adbTerminal:exit", { id, code, signal });
    });

    return { id, interactive, serial };
  });

  // A line typed while a command is running goes to its stdin.
  ipcMain.handle("adbTerminal:input", (evt, text) => {
    if (!fromTerminal(evt) || !proc || !proc.child.stdin.writable) return false;
    proc.child.stdin.write(`${String(text)}\n`);
    return true;
  });

  // Ctrl+D: close stdin (ends an interactive shell the same way `exit` does).
  ipcMain.handle("adbTerminal:eof", (evt) => {
    if (!fromTerminal(evt) || !proc) return false;
    proc.child.stdin.end();
    return true;
  });

  // Ctrl+C / Stop: there's no pty to deliver a real SIGINT through, so stop
  // the local adb process, which ends the command on the phone with it.
  ipcMain.handle("adbTerminal:kill", (evt) => {
    if (!fromTerminal(evt)) return false;
    killProc();
    return true;
  });

  ipcMain.handle("adbTerminal:minimize", (evt) => {
    if (fromTerminal(evt)) win.minimize();
  });
  ipcMain.handle("adbTerminal:toggleMaximize", (evt) => {
    if (!fromTerminal(evt)) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle("adbTerminal:close", (evt) => {
    if (fromTerminal(evt)) win.close();
  });
}

module.exports = { init, open, close, notifyDevice };
