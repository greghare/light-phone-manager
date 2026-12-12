"use strict";

// "View & control phone" window (see src/main/mirrorWindow.js, scrcpy.js).
// Decodes the phone's H.264 screen stream with WebCodecs, draws it on the
// canvas, and turns mouse / wheel / keyboard input on it into touches and
// key presses for the phone.

const MAC = window.mirror.platform === "darwin";
const MOD_LABEL = MAC ? "⌘" : "Alt+";

const screenEl = document.getElementById("screen");
const canvas = document.getElementById("video");
const statusEl = document.getElementById("status");
const ctx = canvas.getContext("2d");

// --- video -------------------------------------------------------------------

let video = { width: 0, height: 0 }; // stream size (what touch coordinates are in)
let decoder = null;
let codecString = null;
let pendingConfig = null; // SPS/PPS, sent ahead of the next frame
let needKeyFrame = true;

// "avc1.PPCCLL" from the SPS in an Annex B config packet.
function avcCodecString(data) {
  for (let i = 0; i + 7 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1 && (data[i + 3] & 0x1f) === 7) {
      const hex = (b) => b.toString(16).padStart(2, "0");
      return `avc1.${hex(data[i + 4])}${hex(data[i + 5])}${hex(data[i + 6])}`;
    }
  }
  return "avc1.42e01f";
}

function makeDecoder() {
  if (decoder && decoder.state !== "closed") decoder.close();
  decoder = new VideoDecoder({
    output: (frame) => {
      if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;
      }
      ctx.drawImage(frame, 0, 0);
      frame.close();
      if (!screenEl.classList.contains("live")) {
        screenEl.classList.add("live");
        layout();
        canvas.focus();
      }
    },
    error: () => {
      // e.g. a corrupt packet: start again from a fresh key frame.
      decoder = null;
      codecString = null;
      needKeyFrame = true;
      window.mirror.input({ type: "resetVideo" });
    },
  });
}

window.mirror.onVideo((msg) => {
  if (msg.kind === "session") {
    video = { width: msg.width, height: msg.height };
    layout();
    return;
  }
  if (msg.kind !== "packet") return;
  const data = msg.data;
  if (msg.config) {
    pendingConfig = data;
    const codec = avcCodecString(data);
    if (!decoder || decoder.state === "closed" || codec !== codecString) {
      makeDecoder();
      // No `description`: the stream is Annex B, with SPS/PPS in-band.
      decoder.configure({ codec, optimizeForLatency: true });
      codecString = codec;
      needKeyFrame = true;
    }
    return;
  }
  if (!decoder || decoder.state !== "configured") return;
  if (needKeyFrame && !msg.key) return;
  needKeyFrame = false;
  let chunk = data;
  if (pendingConfig) {
    chunk = new Uint8Array(pendingConfig.length + data.length);
    chunk.set(pendingConfig, 0);
    chunk.set(data, pendingConfig.length);
    pendingConfig = null;
  }
  decoder.decode(new EncodedVideoChunk({ type: msg.key ? "key" : "delta", timestamp: msg.pts, data: chunk }));
});

// Fit the canvas into the screen area at the video's aspect ratio.
function layout() {
  const w = video.width || canvas.width;
  const h = video.height || canvas.height;
  if (!w || !h) return;
  const box = screenEl.getBoundingClientRect();
  const scale = Math.min(box.width / w, box.height / h);
  canvas.style.width = `${Math.floor(w * scale)}px`;
  canvas.style.height = `${Math.floor(h * scale)}px`;
}
new ResizeObserver(layout).observe(screenEl);

// --- touch & scroll ----------------------------------------------------------

// Event position -> phone screen position, in the video's coordinates.
function positionOf(e) {
  const r = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(video.width - 1, ((e.clientX - r.left) / r.width) * video.width));
  const y = Math.max(0, Math.min(video.height - 1, ((e.clientY - r.top) / r.height) * video.height));
  return { x, y, w: video.width, h: video.height };
}

let touching = false;
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !video.width) return;
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  touching = true;
  window.mirror.input({ type: "touch", action: 0, pos: positionOf(e) });
});
canvas.addEventListener("pointermove", (e) => {
  if (touching) window.mirror.input({ type: "touch", action: 2, pos: positionOf(e) });
});
const endTouch = (e) => {
  if (!touching) return;
  touching = false;
  window.mirror.input({ type: "touch", action: 1, pos: positionOf(e) });
};
canvas.addEventListener("pointerup", endTouch);
canvas.addEventListener("pointercancel", endTouch);
// Right-click = Back, as in scrcpy.
canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  window.mirror.input({ type: "button", name: "back" });
});

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!video.width) return;
    // One mouse-wheel notch is ~100px of deltaY; a positive Android vscroll
    // scrolls up, the opposite of the wheel's sign.
    const unit = e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 0.1 : 100;
    window.mirror.input({ type: "scroll", pos: positionOf(e), h: -e.deltaX / unit, v: -e.deltaY / unit });
  },
  { passive: false }
);

// --- keyboard ----------------------------------------------------------------

// Shortcuts for the side buttons: Alt+key (⌘+key on a Mac).
const SHORTCUTS = { b: "back", h: "home", s: "recents", ArrowUp: "volumeUp", ArrowDown: "volumeDown", n: "notifications", p: "power" };

// Keys sent as Android key presses; everything printable is sent as text.
const KEYCODES = {
  Enter: 66,
  Backspace: 67,
  Delete: 112,
  Tab: 61,
  Escape: 111,
  ArrowUp: 19,
  ArrowDown: 20,
  ArrowLeft: 21,
  ArrowRight: 22,
  Home: 122,
  End: 123,
  PageUp: 92,
  PageDown: 93,
};

window.addEventListener("keydown", (e) => {
  if (!video.width) return;
  const mod = MAC ? e.metaKey : e.altKey;
  if (mod && !e.ctrlKey) {
    const name = SHORTCUTS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (name) {
      e.preventDefault();
      if (!e.repeat || name.startsWith("volume")) press(name);
      return;
    }
  }
  // Paste the computer's clipboard as typed text.
  if ((MAC ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === "v") {
    e.preventDefault();
    window.mirror.input({ type: "paste" });
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (KEYCODES[e.key]) {
    e.preventDefault();
    window.mirror.input({ type: "keycode", action: 0, keycode: KEYCODES[e.key] });
  } else if (e.key.length === 1) {
    e.preventDefault();
    window.mirror.input({ type: "text", text: e.key });
  }
});
window.addEventListener("keyup", (e) => {
  if (!video.width || !KEYCODES[e.key] || e.ctrlKey || e.metaKey || e.altKey) return;
  window.mirror.input({ type: "keycode", action: 1, keycode: KEYCODES[e.key] });
});

// --- side buttons & window buttons -------------------------------------------

function press(name) {
  window.mirror.input({ type: "button", name });
  const btn = document.querySelector(`.side button[data-key="${name}"]`);
  if (btn) {
    btn.classList.add("pressed");
    setTimeout(() => btn.classList.remove("pressed"), 120);
  }
}

for (const btn of document.querySelectorAll(".side button[data-key]")) {
  const { label, shortcut } = btn.dataset;
  btn.title = shortcut ? `${label} (${MOD_LABEL}${shortcut})` : label;
  btn.setAttribute("aria-label", label);
  btn.addEventListener("click", () => {
    press(btn.dataset.key);
    canvas.focus();
  });
}

document.getElementById("btnMin").addEventListener("click", () => window.mirror.minimize());
document.getElementById("btnMax").addEventListener("click", () => window.mirror.toggleMaximize());
document.getElementById("btnClose").addEventListener("click", () => window.mirror.close());
document.getElementById("titlebar").addEventListener("dblclick", (e) => {
  if (!e.target.closest("button")) window.mirror.toggleMaximize();
});
window.mirror.onMaximized((max) => {
  const b = document.getElementById("btnMax");
  b.innerHTML = max ? "&#10064;" : "&#9634;";
  b.title = max ? "Restore" : "Maximize";
});

if (typeof VideoDecoder === "undefined") {
  statusEl.textContent = "This window can't decode video on this computer.";
}
