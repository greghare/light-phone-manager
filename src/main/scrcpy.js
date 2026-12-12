"use strict";

// "View & control phone": shows the connected Light Phone's screen in the
// app's own window (mirrorWindow.js) and lets you control it with the mouse
// and keyboard.
//
// It uses the server half of scrcpy (github.com/Genymobile/scrcpy, Apache
// 2.0 — see resources/README-scrcpy.txt): a small program the app copies to
// the phone and runs over adb, which streams the screen as H.264 video and
// accepts touch/key input. The protocol is scrcpy's own (v5), as its desktop
// client speaks it:
//
//   1. adb push the server to /data/local/tmp, adb forward a local TCP port
//      to its socket, and start it with `adb shell app_process ...`.
//   2. Connect twice: first the video socket (the server sends one dummy
//      byte once it's really listening), then the control socket.
//   3. Video socket: 64-byte device name, 4-byte codec id, then a stream of
//      12-byte headers each followed by data:
//        - session header (top bit set): flags, width, height — the video's
//          size, sent before each (re)start of the encoder (e.g. rotation);
//        - packet header: pts + flags (config / key frame), size, then that
//          many bytes of H.264.
//   4. Control socket: binary input messages (see encode* below). The
//      server also sends messages back (clipboard etc.); they're ignored.
//
// The video is decoded and drawn by the window's page (mirror.js) with the
// browser's built-in decoder (WebCodecs); this module only moves bytes.

const net = require("net");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const { clipboard } = require("electron");
const { resolveScrcpyServer } = require("./scrcpyServer");
const { resolveAdbPath } = require("./adbPath");
const adb = require("./adb");
const mirrorWindow = require("./mirrorWindow");

const DEVICE_SERVER_PATH = "/data/local/tmp/scrcpy-server.jar";
const CONNECT_TIMEOUT_MS = 15000;

// Android key codes for the window's buttons and keyboard shortcuts.
const KEYCODES = {
  back: 4,
  home: 3,
  recents: 187, // APP_SWITCH
  volumeUp: 24,
  volumeDown: 25,
  power: 26,
};

// Control message types (scrcpy ControlMessage.java).
const MSG_INJECT_KEYCODE = 0;
const MSG_INJECT_TEXT = 1;
const MSG_INJECT_TOUCH = 2;
const MSG_INJECT_SCROLL = 3;
const MSG_EXPAND_NOTIFICATIONS = 5;
const MSG_RESET_VIDEO = 17;

// "A finger" (scrcpy's POINTER_ID_GENERIC_FINGER): injected as a touchscreen
// touch — the Light Phone is touch-only, so a mouse pointer would be odd.
const POINTER_ID_FINGER = -2n;

let session = null; // see start()
let onChange = () => {};

function init(onStateChange) {
  onChange = onStateChange;
  mirrorWindow.setHandlers({ onInput: handleInput, onClose: () => stop() });
}

function isRunning() {
  return !!session;
}

function adbRun(args) {
  return new Promise((resolve, reject) => {
    execFile(resolveAdbPath().path, args, { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || stdout || err.message).toString().trim()));
      else resolve(stdout.toString());
    });
  });
}

// Where to open the window on `area` (the work area of the display the app
// is on): the phone's screen scaled to 80% of the height, centred. Before
// the first video frame arrives this uses `adb shell wm size`; the window
// then locks to the video's exact shape.
async function initialContentSize(serial, area) {
  let size = null;
  try {
    size = await adb.getScreenSize(serial);
  } catch {
    // fall through
  }
  const height = Math.round(area.height * 0.8 - mirrorWindow.TITLE_H);
  const ratio = size ? size.width / size.height : 1080 / 1240; // Light Phone 3
  return { width: Math.round(height * ratio), height };
}

// Starts mirroring `serial` in a window on the display whose work area is
// `area`. Resolves once video is flowing; rejects with a readable reason if
// it couldn't start (and closes the window again).
async function start(serial, area) {
  if (session) {
    mirrorWindow.focus();
    return { alreadyRunning: true };
  }
  const server = resolveScrcpyServer();
  if (!server) {
    throw new Error("The screen-mirroring component (scrcpy server) is missing from this copy of Light Phone Manager. Try reinstalling it.");
  }

  const s = { serial, child: null, port: null, video: null, control: null, stopped: false };
  session = s;
  onChange(true);
  try {
    const content = await initialContentSize(serial, area);
    if (s.stopped) return { stopped: true };
    mirrorWindow.open(content, area);

    await adbRun(["-s", serial, "push", server.path, DEVICE_SERVER_PATH]);
    // A random id per session, so a leftover server from a crash can't be
    // confused with this one.
    const scid = (crypto.randomBytes(4).readUInt32BE(0) & 0x7fffffff).toString(16).padStart(8, "0");
    s.port = Number((await adbRun(["-s", serial, "forward", "tcp:0", `localabstract:scrcpy_${scid}`])).trim());
    if (!s.port) throw new Error("adb couldn't open a connection to the phone.");
    if (s.stopped) throw new Error("stopped");

    s.child = spawn(
      resolveAdbPath().path,
      [
        "-s", serial, "shell",
        `CLASSPATH=${DEVICE_SERVER_PATH}`, "app_process", "/", "com.genymobile.scrcpy.Server", server.version,
        `scid=${scid}`,
        "log_level=info",
        "tunnel_forward=true",
        "audio=false", // keep sound on the phone, so its volume buttons work
        "video_codec=h264",
        "clipboard_autosync=false",
      ],
      { windowsHide: true }
    );
    let output = "";
    const collect = (d) => (output = (output + d).slice(-4000));
    s.child.stdout.on("data", collect);
    s.child.stderr.on("data", collect);
    const exited = new Promise((resolve) => s.child.on("close", resolve));
    exited.then(() => {
      if (session === s && !s.stopped) stop();
    });

    s.video = await Promise.race([
      connectVideo(s),
      exited.then(() => {
        throw new Error(lastErrorLine(output) || "The phone stopped the screen-mirroring server.");
      }),
    ]);
    s.control = await connectSocket(s.port);
    s.control.on("data", () => {}); // clipboard etc. from the phone — unused
    s.control.on("error", () => {});
    s.video.on("error", () => {});
    s.video.on("close", () => session === s && !s.stopped && stop());

    await readVideo(s);
    return { started: true };
  } catch (err) {
    const stoppedByUser = s.stopped;
    stop(s);
    if (stoppedByUser) return { stopped: true };
    throw err;
  }
}

function connectSocket(port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: "127.0.0.1", port }, () => resolve(sock));
    sock.once("error", reject);
  });
}

// The server takes a moment to start. Until it listens, adb accepts the TCP
// connection and then closes it, so a connection only counts once the
// server's dummy byte arrives.
async function connectVideo(s) {
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  while (!s.stopped) {
    const sock = await connectSocket(s.port).catch(() => null);
    if (sock) {
      const reader = new StreamReader(sock);
      const ok = await reader.read(1).then(() => true, () => false);
      if (ok) {
        sock.reader = reader;
        return sock;
      }
      sock.destroy();
    }
    if (Date.now() > deadline) throw new Error("The phone didn't start screen mirroring in time.");
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("stopped");
}

// Reads the stream header, resolves once the first session header is in,
// then keeps forwarding packets to the window until the socket closes.
async function readVideo(s) {
  const reader = s.video.reader;
  await reader.read(64); // device name — unused
  const codec = (await reader.read(4)).readUInt32BE(0);
  if (codec === 0 || codec === 1) throw new Error("The phone couldn't start capturing its screen.");

  let first = true;
  const pump = async () => {
    for (;;) {
      const head = await reader.read(12);
      if (head[0] & 0x80) {
        // Session header: the video's size.
        const width = head.readUInt32BE(4);
        const height = head.readUInt32BE(8);
        mirrorWindow.setVideoSize(width, height);
        mirrorWindow.send({ kind: "session", width, height });
        if (first) {
          first = false;
          return true;
        }
        continue;
      }
      const flags = head[0];
      const size = head.readUInt32BE(8);
      const data = await reader.read(size);
      mirrorWindow.send({
        kind: "packet",
        config: !!(flags & 0x40),
        key: !!(flags & 0x20),
        // pts in µs, with the two flag bits cleared (fits a double easily).
        pts: Number(head.readBigUInt64BE(0) & 0x1fffffffffffffffn),
        data,
      });
    }
  };
  // Resolve when the first session header arrives; keep pumping after.
  await pump();
  pump().catch(() => {});
}

// Pulls exact-length chunks out of a socket.
class StreamReader {
  constructor(sock) {
    this.chunks = [];
    this.length = 0;
    this.waiter = null;
    this.ended = false;
    sock.on("data", (d) => {
      this.chunks.push(d);
      this.length += d.length;
      this.wake();
    });
    const end = () => {
      this.ended = true;
      this.wake();
    };
    sock.on("end", end);
    sock.on("close", end);
    sock.on("error", end);
  }
  wake() {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w();
    }
  }
  async read(n) {
    while (this.length < n) {
      if (this.ended) throw new Error("stream closed");
      await new Promise((r) => (this.waiter = r));
    }
    const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    this.chunks = rest.length ? [rest] : [];
    this.length = rest.length;
    return Buffer.from(out); // copy, so the rest of the chunk can be freed
  }
}

// --- input from the window ---------------------------------------------------

function encodeKey(action, keycode, meta = 0) {
  const b = Buffer.alloc(14);
  b[0] = MSG_INJECT_KEYCODE;
  b[1] = action; // 0 down, 1 up
  b.writeInt32BE(keycode, 2);
  b.writeInt32BE(0, 6); // repeat
  b.writeInt32BE(meta, 10);
  return b;
}

function encodeText(text) {
  const t = Buffer.from(text, "utf8").subarray(0, 300);
  const b = Buffer.alloc(5);
  b[0] = MSG_INJECT_TEXT;
  b.writeUInt32BE(t.length, 1);
  return Buffer.concat([b, t]);
}

function writePosition(b, at, { x, y, w, h }) {
  b.writeInt32BE(Math.round(x), at);
  b.writeInt32BE(Math.round(y), at + 4);
  b.writeUInt16BE(w, at + 8);
  b.writeUInt16BE(h, at + 10);
}

function encodeTouch(action, pos) {
  const b = Buffer.alloc(32);
  b[0] = MSG_INJECT_TOUCH;
  b[1] = action; // 0 down, 1 up, 2 move
  b.writeBigInt64BE(POINTER_ID_FINGER, 2);
  writePosition(b, 10, pos);
  b.writeUInt16BE(action === 1 ? 0 : 0xffff, 22); // pressure
  b.writeInt32BE(0, 24); // action button
  b.writeInt32BE(0, 28); // buttons
  return b;
}

// h/v in notches; scrcpy's range is [-16, 16], sent as i16 fixed point.
function encodeScroll(pos, h, v) {
  const fixed = (n) => Math.max(-0x8000, Math.min(0x7fff, Math.round((Math.max(-16, Math.min(16, n)) / 16) * 0x8000)));
  const b = Buffer.alloc(21);
  b[0] = MSG_INJECT_SCROLL;
  writePosition(b, 1, pos);
  b.writeInt16BE(fixed(h), 13);
  b.writeInt16BE(fixed(v), 15);
  b.writeInt32BE(0, 17);
  return b;
}

function sendControl(buf) {
  if (session && session.control && !session.control.destroyed) session.control.write(buf);
}

// Messages from mirror.js (via mirrorWindow), checked before use.
function handleInput(msg) {
  if (!msg || typeof msg !== "object") return;
  const num = (n) => typeof n === "number" && Number.isFinite(n);
  const pos = (p) => p && num(p.x) && num(p.y) && num(p.w) && num(p.h) && p.w > 0 && p.h > 0 && p.w < 65536 && p.h < 65536;
  switch (msg.type) {
    case "touch":
      if ([0, 1, 2].includes(msg.action) && pos(msg.pos)) sendControl(encodeTouch(msg.action, msg.pos));
      break;
    case "scroll":
      if (pos(msg.pos) && num(msg.h) && num(msg.v)) sendControl(encodeScroll(msg.pos, msg.h, msg.v));
      break;
    case "keycode":
      if ([0, 1].includes(msg.action) && Number.isInteger(msg.keycode) && msg.keycode > 0 && msg.keycode < 400) {
        sendControl(encodeKey(msg.action, msg.keycode, Number.isInteger(msg.meta) ? msg.meta : 0));
      }
      break;
    case "text":
      if (typeof msg.text === "string" && msg.text) sendControl(encodeText(msg.text));
      break;
    case "resetVideo":
      // The page (re)started its decoder: ask for a fresh key frame.
      sendControl(Buffer.from([MSG_RESET_VIDEO]));
      break;
    case "paste": {
      const text = clipboard.readText();
      if (text) sendControl(encodeText(text));
      break;
    }
    case "button":
      if (msg.name === "notifications") sendControl(Buffer.from([MSG_EXPAND_NOTIFICATIONS]));
      else if (KEYCODES[msg.name]) {
        sendControl(encodeKey(0, KEYCODES[msg.name]));
        sendControl(encodeKey(1, KEYCODES[msg.name]));
      }
      break;
    default:
      break;
  }
}

// --- stopping ----------------------------------------------------------------

// Stops the current session (or `only` that one, if it's still current).
function stop(only) {
  const s = only && only.serial ? only : session;
  if (!s || s.stopped) {
    if (!session) mirrorWindow.close();
    return;
  }
  s.stopped = true;
  if (s.video) s.video.destroy();
  if (s.control) s.control.destroy();
  if (s.child) {
    try {
      s.child.kill();
    } catch {
      // already gone
    }
  }
  if (s.port) adbRun(["-s", s.serial, "forward", "--remove", `tcp:${s.port}`]).catch(() => {});
  if (session === s) {
    session = null;
    mirrorWindow.close();
    onChange(false);
  }
}

// The server prints "ERROR: ..." / "[server] ERROR: ..." lines; the last is
// the most specific.
function lastErrorLine(output) {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => /ERROR:/i.test(l));
  const line = errors[errors.length - 1] || "";
  return line.replace(/^.*?ERROR:\s*/i, "");
}

module.exports = { init, start, stop, isRunning };
