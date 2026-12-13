"use strict";

// ADB terminal window. Talks to main through window.term (terminalPreload.js);
// see src/main/adbTerminal.js for how commands are run.
//
// One command runs at a time. While idle, Enter runs the input as an adb
// command; while something is running, Enter sends the line to its stdin —
// which is how the interactive `shell` session works.

const HISTORY_KEY = "lpm.adbTerminal.history";
const HISTORY_MAX = 500;
const OUTPUT_MAX_NODES = 5000; // trims the oldest scrollback past this, so a long logcat can't grow forever

const $ = (id) => document.getElementById(id);
const outputEl = $("output");
const inputEl = $("input");
const promptEl = $("prompt");
const stopBtn = $("btnStop");
const historyEl = $("history");
const historyListEl = $("historyList");

let running = null; // { id, interactive } while a command runs
let history = loadHistory(); // [{ cmd, mode: "adb" | "shell", at }], oldest first
let historyCursor = null; // index into the current mode's history while browsing with ↑/↓
let draft = ""; // what was typed before starting to browse history

// ---------- history ----------

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((h) => h && typeof h.cmd === "string") : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-HISTORY_MAX)));
}

function addHistory(cmd, mode) {
  const last = history[history.length - 1];
  if (last && last.cmd === cmd && last.mode === mode) {
    last.at = Date.now();
  } else {
    history.push({ cmd, mode, at: Date.now() });
    if (history.length > HISTORY_MAX) history = history.slice(-HISTORY_MAX);
  }
  saveHistory();
  renderHistory();
}

function currentMode() {
  return running && running.interactive ? "shell" : "adb";
}

function modeHistory() {
  const mode = currentMode();
  return history.filter((h) => h.mode === mode).map((h) => h.cmd);
}

function formatTime(ts) {
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

function renderHistory() {
  historyListEl.textContent = "";
  if (history.length === 0) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "Commands you run will appear here.";
    historyListEl.appendChild(empty);
    return;
  }
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    const item = document.createElement("div");
    item.className = "history-item";
    item.title = h.mode === "shell" ? `${h.cmd}\n(run inside an interactive shell)` : h.cmd;
    const cmd = document.createElement("div");
    cmd.className = "history-cmd";
    cmd.textContent = h.cmd;
    const meta = document.createElement("div");
    meta.className = "history-meta";
    if (h.mode === "shell") {
      const tag = document.createElement("span");
      tag.className = "history-tag";
      tag.textContent = "SHELL";
      meta.appendChild(tag);
    }
    meta.appendChild(document.createTextNode(formatTime(h.at)));
    item.append(cmd, meta);
    item.addEventListener("click", () => useHistoryEntry(h));
    historyListEl.appendChild(item);
  }
}

// Puts a history entry into the prompt (doesn't run it). A command that was
// typed inside an interactive shell becomes an equivalent one-shot
// `shell "<cmd>"` when there's no shell session open.
function useHistoryEntry(h) {
  if (inputEl.disabled) return;
  const inShell = currentMode() === "shell";
  inputEl.value =
    h.mode === "shell" && !inShell ? `shell "${h.cmd.replace(/[\\"]/g, "\\$&")}"` : h.cmd;
  historyCursor = null;
  inputEl.focus();
  inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
}

// ---------- output ----------

function atBottom() {
  return outputEl.scrollHeight - outputEl.scrollTop - outputEl.clientHeight < 24;
}

// Strips ANSI colour/cursor escapes (some device tools emit them even
// without a tty) and normalises line endings.
function cleanText(text) {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function print(text, cls) {
  const stick = atBottom();
  const span = document.createElement("span");
  if (cls) span.className = cls;
  span.textContent = cleanText(text);
  outputEl.appendChild(span);
  while (outputEl.childNodes.length > OUTPUT_MAX_NODES) outputEl.removeChild(outputEl.firstChild);
  if (stick) outputEl.scrollTop = outputEl.scrollHeight;
}

function println(text, cls) {
  print(`${text}\n`, cls);
}

// Makes sure the next thing printed starts on its own line, even if the
// previous command's output didn't end with a newline.
function ensureNewline() {
  const last = outputEl.lastChild;
  if (last && !last.textContent.endsWith("\n")) print("\n");
}

function printHelp() {
  println("Commands run against your connected Light Phone. Type them without the leading \"adb\" and without -s, which is added for you.", "sys");
  println("  shell pm list packages -3     list installed third-party apps", "sys");
  println("  shell getprop ro.build.version.release", "sys");
  println("  logcat -d                     dump the device log", "sys");
  println("  shell                         start an interactive shell (type exit or press Ctrl+D to leave)", "sys");
  println("Ctrl+C stops a running command · ↑/↓ browse history · clear (or Ctrl+L) clears the screen · help shows this again", "sys");
}

function errorText(err) {
  return String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

// ---------- running ----------

function setRunning(next) {
  running = next;
  historyCursor = null;
  stopBtn.hidden = !running;
  if (!running) {
    promptEl.textContent = "adb>";
    promptEl.className = "prompt";
    inputEl.placeholder = "";
  } else if (running.interactive) {
    promptEl.textContent = "shell $";
    promptEl.className = "prompt";
    inputEl.placeholder = "";
  } else {
    promptEl.textContent = "›";
    promptEl.className = "prompt running";
    inputEl.placeholder = "Running… Ctrl+C to stop (anything typed here goes to its input)";
  }
}

async function submit() {
  const line = inputEl.value;
  inputEl.value = "";
  historyCursor = null;
  draft = "";

  if (running) {
    ensureNewline();
    println(running.interactive ? `$ ${line}` : line, "cmd");
    if (line.trim()) addHistory(line.trim(), currentMode());
    await window.term.input(line);
    return;
  }

  const trimmed = line.trim();
  ensureNewline();
  println(`adb> ${trimmed}`, "cmd");
  if (!trimmed) return;

  // Terminal-only commands, never sent to adb.
  if (trimmed === "clear" || trimmed === "cls") {
    outputEl.textContent = "";
    return;
  }
  if (trimmed === "help") {
    printHelp();
    return;
  }
  if (trimmed === "exit") {
    window.term.close();
    return;
  }

  addHistory(trimmed, "adb");
  try {
    const res = await window.term.run(trimmed);
    setRunning({ id: res.id, interactive: res.interactive });
    if (res.interactive) println("Interactive shell started. There's no prompt from the phone; just type commands. exit or Ctrl+D to leave.", "sys");
    // In case the command already finished before run() got back to us.
    const early = earlyExits.get(res.id);
    if (early) {
      earlyExits.delete(res.id);
      handleExit(early);
    }
  } catch (err) {
    println(errorText(err), "stderr");
  }
}

window.term.onOutput(({ text, stream }) => {
  print(text, stream === "stderr" ? "stderr" : null);
});

const earlyExits = new Map(); // id -> exit event that arrived before run() resolved

window.term.onExit((evt) => {
  if (!running || running.id !== evt.id) earlyExits.set(evt.id, evt);
  else handleExit(evt);
});

function handleExit({ code, signal }) {
  const wasInteractive = running.interactive;
  setRunning(null);
  ensureNewline();
  if (wasInteractive) println("[shell session ended]", "sys");
  else if (signal) println("[stopped]", "sys");
  else if (code) println(`[exited with code ${code}]`, "sys");
}

// ---------- device header ----------

function renderDevice(d) {
  const el = $("device");
  el.textContent = "";
  const dot = document.createElement("span");
  dot.className = "dot";
  let text;
  if (d && d.status === "connected") {
    dot.style.background = "#4caf50";
    text = `${d.model || "Light Phone"} · ${d.serial}`;
  } else {
    dot.style.background = "#f5a623";
    text =
      d && d.status === "unauthorized"
        ? "Phone unauthorized — allow USB debugging on its screen"
        : d && d.status === "multiple"
        ? "Multiple devices connected — disconnect the others"
        : "No phone connected";
  }
  el.append(dot, document.createTextNode(text));
}

window.term.onDevice(renderDevice);
window.term.getDevice().then(renderDevice);

// ---------- window chrome ----------

$("btnMin").addEventListener("click", () => window.term.minimize());
$("btnMax").addEventListener("click", () => window.term.toggleMaximize());
$("btnClose").addEventListener("click", () => window.term.close());
document.querySelector("[data-titlebar]").addEventListener("dblclick", (e) => {
  if (!e.target.closest("button")) window.term.toggleMaximize();
});
window.term.onMaximized((max) => {
  $("btnMax").innerHTML = max ? "&#10064;" : "&#9634;";
  $("btnMax").title = max ? "Restore" : "Maximize";
});

$("btnClear").addEventListener("click", () => {
  outputEl.textContent = "";
  inputEl.focus();
});
$("btnHistory").addEventListener("click", () => {
  historyEl.hidden = !historyEl.hidden;
  $("btnHistory").classList.toggle("active", !historyEl.hidden);
});
$("btnHistory").classList.add("active");
$("btnClearHistory").addEventListener("click", () => {
  history = [];
  saveHistory();
  renderHistory();
});
stopBtn.addEventListener("click", () => {
  window.term.kill();
  inputEl.focus();
});

// ---------- warning gate ----------

$("agree").addEventListener("change", (e) => {
  $("btnAccept").disabled = !e.target.checked;
});
$("btnCancel").addEventListener("click", () => window.term.close());
$("btnAccept").addEventListener("click", async () => {
  if (!$("agree").checked) return;
  await window.term.accept();
  $("warning").hidden = true;
  inputEl.disabled = false;
  printHelp();
  inputEl.focus();
});

// ---------- keyboard ----------

inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    submit();
    return;
  }
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const list = modeHistory();
    if (list.length === 0) return;
    e.preventDefault();
    if (historyCursor === null) {
      if (e.key === "ArrowDown") return;
      draft = inputEl.value;
      historyCursor = list.length - 1;
    } else if (e.key === "ArrowUp") {
      historyCursor = Math.max(0, historyCursor - 1);
    } else if (historyCursor >= list.length - 1) {
      historyCursor = null;
      inputEl.value = draft;
      return;
    } else {
      historyCursor += 1;
    }
    inputEl.value = list[historyCursor];
    inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    return;
  }
  // Ctrl+D on an empty line ends an interactive shell (EOF), as in a real terminal.
  if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "d" && running && inputEl.value === "") {
    e.preventDefault();
    window.term.eof();
  }
});

document.addEventListener("keydown", (e) => {
  if (inputEl.disabled) return;
  const key = e.key.toLowerCase();
  // Ctrl+C stops the running command — unless there's text selected, in
  // which case it's left alone to copy as usual (it's Copy on Windows/Linux).
  if (e.ctrlKey && !e.metaKey && !e.shiftKey && key === "c" && running) {
    const sel = window.getSelection().toString();
    const inputSel = inputEl.selectionStart !== inputEl.selectionEnd;
    if (!sel && !inputSel) {
      e.preventDefault();
      window.term.kill();
      ensureNewline();
      println("^C", "sys");
    }
    return;
  }
  if (e.ctrlKey && !e.metaKey && key === "l") {
    e.preventDefault();
    outputEl.textContent = "";
    return;
  }
  // Typing anywhere in the window goes to the prompt.
  if (document.activeElement !== inputEl && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    inputEl.focus();
  }
});

// Clicking the output pane focuses the prompt, unless the click was to
// select text for copying.
outputEl.addEventListener("mouseup", () => {
  if (!inputEl.disabled && !window.getSelection().toString()) inputEl.focus();
});

renderHistory();
