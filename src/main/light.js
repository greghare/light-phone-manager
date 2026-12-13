"use strict";

// Wraps the `light` CLI (github.com/garado/light) — Light Account sign-in,
// device listing, and podcast management. This app bundles its own copy
// (see lightPath.js and scripts/fetch-light-cli.js) rather than depending on
// one being installed on the user's machine. Every read command (`devices
// list`, `podcasts list`) is run with `--json`, added in the CLI's 0.3.0
// release — each prints one JSON object of the shape `{ data: [...], error:
// string|null }` on stdout instead of a `rich`-drawn table, so there's no
// more need to scrape box-drawing-separated columns out of human-readable
// output. Write commands (`login`, `logout`, `podcasts add/delete`) have no
// output this module needs to parse and are run without `--json`.
//
// `error` can come back populated instead of (or alongside) a non-zero exit
// — e.g. the "which device did you mean" ambiguity on a multi-device
// account — so runJson() below checks stdout for that shape both on success
// and on a failed exec, rather than assuming a clean exit is the only way to
// get a usable JSON response.
//
// Credential handling: the CLI accepts a password three ways — env var,
// `--password=...` on argv, or `--password-file <path>`. Argv is never used
// here, because process arguments are visible to any other process on the
// machine (`ps`/Task Manager, e.g.) for as long as this one runs. Instead,
// the email/password are written to a private temp file per login attempt,
// passed via `--email-file`/`--password-file`, and deleted immediately
// afterward in a `finally` — so the plaintext only ever touches disk
// briefly, in a file no other user account can read. The password is never
// persisted anywhere (not in store.js, not in the temp file after login
// completes) and never logged. Once logged in, the CLI caches its own auth
// token itself (good for ~30 days per its README) — this module never reads
// or stores that token; every call after login simply re-invokes `light`
// and lets it use its own cache.

const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { resolveLightCommand, NOTES_SCRIPT, MUSIC_SCRIPT } = require("./lightPath");

// `stdin`, when given, is written to the child and the pipe closed right
// away, for a command that asks for confirmation on stdin and has no flag to
// skip it. Nothing needs this any more: since light 0.6.0 every mutating
// command (podcasts add/delete, tools add/remove, contacts ...) takes --yes,
// and WITHOUT it the CLI prompts "Continue? [y/N]:" and fails when there's
// nobody to answer. This module only ever mutates after the user already
// confirmed in the UI, so each of those calls passes --yes itself.
function run(args, opts = {}) {
  const resolved = resolveLightCommand(opts.script);
  if (!resolved) {
    return Promise.reject(new Error("Notes need the bundled Light CLI runtime, which is missing here. Try reinstalling Light Phone Manager."));
  }
  const { command, args: baseArgs } = resolved;
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      [...baseArgs, ...args],
      {
        timeout: opts.timeout || 30000,
        // NO_COLOR keeps ANSI escapes out of error text; PYTHONIOENCODING/
        // PYTHONUTF8 keep non-ASCII podcast titles etc. intact in JSON output.
        //
        // PYTHONDONTWRITEBYTECODE: without it Python writes __pycache__/*.pyc
        // into the install dir (resources/light-cli/...), whose paths exceed
        // Windows' 260-char limit (the CLI's generated API-client modules
        // have very long names). NSIS's uninstaller can't move those files,
        // so every later upgrade over this install failed with "Failed to
        // uninstall old application files...: 2".
        env: { ...process.env, NO_COLOR: "1", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
      },
      (err, stdout, stderr) => {
        if (err) {
          const e = new Error((stderr && stderr.trim()) || (stdout && stdout.trim()) || err.message);
          e.code = err.code;
          e.stdout = stdout;
          e.stderr = stderr;
          return reject(e);
        }
        resolve({ stdout: stdout || "", stderr: stderr || "" });
      }
    );
    if (opts.stdin != null) {
      child.stdin.write(opts.stdin);
      child.stdin.end();
    }
  });
}

function tryParseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Shared by runJson() (run_light.py --json) and runNotesJson() (notes_cli.py,
// which always prints JSON, no flag needed): both print one
// `{"data": ..., "error": string|null}` object to stdout, on success or
// failure alike, so a populated `error` field is raised as an Error the same
// way whether the process exited cleanly or not — every caller below gets to
// handle both with one catch.
async function runJsonResult(runPromise) {
  let stdout;
  try {
    ({ stdout } = await runPromise);
  } catch (err) {
    const parsed = tryParseJson(err.stdout);
    if (parsed && parsed.error) {
      const e = new Error(parsed.error);
      e.code = err.code;
      throw e;
    }
    // A `light` older than 0.3.0 (--json was added there) rejects the flag
    // outright with a Click usage error rather than an {data,error} JSON
    // body. The bundled copy is always pinned to a >=0.3.0 version (see
    // scripts/fetch-light-cli.js), so this normally only means an
    // LTM_LIGHT_PATH override points at a stale system install — surface
    // that as a clear hint instead of the raw CLI usage text.
    if (/no such option.*--json/i.test(err.message)) {
      const e = new Error('The Light CLI at LTM_LIGHT_PATH is out of date (needs light-phone-cli-tui>=0.3.0 for --json support) — update it, or unset LTM_LIGHT_PATH to use the bundled copy.');
      e.code = err.code;
      throw e;
    }
    throw err;
  }
  const parsed = tryParseJson(stdout);
  if (!parsed) throw new Error(`Couldn't parse JSON from the light CLI: ${stdout.slice(0, 200)}`);
  if (parsed.error) throw new Error(parsed.error);
  return parsed.data;
}

// Runs a read command with `--json` appended and returns its `data` array.
async function runJson(args) {
  const data = await runJsonResult(run([...args, "--json"]));
  return data || [];
}

// Runs a notes_cli.py command (see lightPath.js) and returns its `data`.
async function runNotesJson(args) {
  return runJsonResult(run(args, { script: NOTES_SCRIPT }));
}

// `rich` reports "can't tell which device you mean" as an error rather than
// a normal listing, but it conveniently lists the candidate ids right there
// — e.g. "Available device ids: <id1>, <id2>". This pulls those back out so
// a login that hits this on a multi-device account doesn't have to be
// treated as a failure.
function extractDeviceIdsFromError(message) {
  const match = String(message || "").match(/Available device ids:\s*([^\n]+)/i);
  if (!match) return [];
  return Array.from(
    new Set(
      match[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function mapDevices(data) {
  return data.map((d) => ({
    deviceId: d.id || "",
    phoneNumber: d.phone_number || "",
    serialNumber: d.serial_number || "",
    sku: d.sku || "",
  }));
}

// An account can end up with more than one device *record* pointing at the
// same physical phone (e.g. a re-pairing that got a fresh device id instead
// of reusing the old one) — that shows up as visually identical duplicate
// rows in the device picker. Collapse those down to one entry per physical
// device, keyed by whatever actually identifies the phone (serial number,
// falling back to phone number, falling back to the device id itself so a
// row is never silently dropped just because both are blank).
function dedupeDevices(devices) {
  const seen = new Set();
  return devices.filter((d) => {
    const key = d.serialNumber || d.phoneNumber || d.deviceId;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// notes_cli.py already returns camelCase keys (it's this app's own script,
// not the `light` CLI's own JSON shape), so this is just a light normalize —
// `content` is only present for get/create/update, never for list.
function mapNote(n) {
  const note = { id: n.id || "", title: n.title || "", noteType: n.noteType || "text", updatedAt: n.updatedAt || "" };
  if (n.content != null) note.content = n.content;
  if (n.preview !== undefined) note.preview = n.preview || "";
  return note;
}

function mapPodcasts(data) {
  const podcasts = data.map((p) => ({ index: p.podcast_id || "", title: p.title || "", publisher: p.publisher || "" }));
  // The CLI lists these in whatever order the account followed them in —
  // always show them alphabetically instead, regardless of caller.
  return podcasts.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}

// The CLI's own `tools list` only reports tools already installed on the
// device — there's no "list everything available" command — so the full
// catalog Light OS supports (from light_api's ToolName enum) is hardcoded
// here to fill in "not installed" for whatever's missing from that list.
// Titles are just the id capitalized; the CLI doesn't expose nicer display
// names for tools that aren't installed yet.
const TOOL_CATALOG = ["alarm", "album", "authenticator", "calculator", "calendar", "camera", "directions", "directory", "hotspot", "music", "notes", "podcasts", "rideshare", "timer", "weather"].map((id) => ({
  id,
  title: id.charAt(0).toUpperCase() + id.slice(1),
}));

// Same substring match the CLI itself uses to resolve a tool name against
// the account's full catalog (see tools.py's _resolve_global_tool_id) —
// matching against both an installed row's title and its namespace (a
// reverse-DNS string like "com.light.podcasts") covers it either way.
function matchesTool(catalogId, installedTool) {
  const needle = catalogId.toLowerCase();
  return (installedTool.title || "").toLowerCase().includes(needle) || (installedTool.namespace || "").toLowerCase().includes(needle);
}

function mapInstalledTools(data) {
  return data.map((t) => ({ title: t.title || "", namespace: t.namespace || "" }));
}

function deviceArgs(selector) {
  if (selector && selector.deviceId) return ["--device-id", selector.deviceId];
  if (selector && selector.phoneNumber) return ["--phone-number", selector.phoneNumber];
  return [];
}

// Writes email/password to a private temp file for the duration of one CLI
// call, then always deletes them — see the security note at the top of this
// file for why files (not argv, not a long-lived env var) are used here.
async function withCredFiles(email, password, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `light-cli-${crypto.randomBytes(4).toString("hex")}-`));
  const emailFile = path.join(dir, "email");
  const passwordFile = path.join(dir, "password");
  try {
    fs.writeFileSync(emailFile, email, { mode: 0o600 });
    fs.writeFileSync(passwordFile, password, { mode: 0o600 });
    return await fn(["--email-file", emailFile, "--password-file", passwordFile]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// `devices list` needs one specific device picked once an account has more
// than one — it's not just a listing command, despite the name — so the
// ambiguity error is what a multi-device account actually looks like both
// for "am I logged in" (status) and for a fresh login. Once that error's
// ids are in hand, each one can be listed individually (which isn't
// ambiguous) to fill in its phone number/serial/SKU for the UI. `credArgs`
// is passed through here too, in case the very first call in a fresh login
// is the one that hits this — the device-specific follow-ups still need
// those same credentials, since nothing's cached them yet at that point.
async function resolveAmbiguousDevices(deviceIds, credArgs = []) {
  const devices = [];
  for (const deviceId of deviceIds) {
    try {
      const data = await runJson([...credArgs, "--device-id", deviceId, "devices", "list"]);
      devices.push(mapDevices(data)[0] || { deviceId, phoneNumber: "", serialNumber: "", sku: "" });
    } catch {
      devices.push({ deviceId, phoneNumber: "", serialNumber: "", sku: "" });
    }
  }
  return dedupeDevices(devices);
}

// Checks whether `light` is installed and currently signed in, without ever
// supplying credentials — a bare `devices list` succeeds (or fails with the
// multi-device ambiguity error, which only happens post-auth) only if the
// CLI still has a cached, unexpired token from an earlier login.
async function status() {
  try {
    const data = await runJson(["devices", "list"]);
    return { installed: true, loggedIn: true, devices: dedupeDevices(mapDevices(data)), error: null };
  } catch (err) {
    if (err.code === "ENOENT") {
      // Only reachable here if the bundled copy is missing (a broken
      // install) or LTM_LIGHT_PATH points nowhere — normal packaged builds
      // and dev checkouts that have run `npm run fetch-light-cli` ship
      // their own copy and never touch PATH at all (see lightPath.js).
      return { installed: false, loggedIn: false, devices: [], error: "Bundled Light CLI is missing or broken, and no \"light\" found on PATH." };
    }
    const ambiguousIds = extractDeviceIdsFromError(err.message);
    if (ambiguousIds.length > 0) {
      return { installed: true, loggedIn: true, devices: await resolveAmbiguousDevices(ambiguousIds), error: null };
    }
    return { installed: true, loggedIn: false, devices: [], error: err.message };
  }
}

// Verifies email/password by listing the account's devices with them, which
// also causes the CLI to cache its auth token for later, credential-free
// calls. Never returns or persists the password.
async function login(email, password) {
  return withCredFiles(email, password, async (credArgs) => {
    try {
      const data = await runJson([...credArgs, "devices", "list"]);
      return dedupeDevices(mapDevices(data));
    } catch (err) {
      const ambiguousIds = extractDeviceIdsFromError(err.message);
      if (ambiguousIds.length === 0) throw err;
      return resolveAmbiguousDevices(ambiguousIds, credArgs);
    }
  });
}

async function logout() {
  await run(["logout"]);
}

async function podcastsList(selector) {
  const data = await runJson([...deviceArgs(selector), "podcasts", "list"]);
  return mapPodcasts(data);
}

async function podcastsAdd(rssUrl, selector) {
  await run([...deviceArgs(selector), "podcasts", "add", rssUrl, "--yes"]);
}

async function podcastsDelete(title, selector) {
  await run([...deviceArgs(selector), "podcasts", "delete", title, "--yes"]);
}

// Metadata only (title/type/updated-at) — no preview, no content — to keep
// a full list fetch fast. Most-recently-updated first, matching the Light
// device's own Notes app ordering. See notesListPreviews for why previews
// are a separate, slower call rather than a flag on this one.
async function notesList(selector) {
  const data = await runNotesJson([...deviceArgs(selector), "list"]);
  return (data || []).map(mapNote).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

// One-line content previews, same order as notesList. Each preview needs
// its own presigned-URL fetch + HTTP GET (there's no bulk/inline way to get
// note content from Light's API — the CLI's own `--content-preview` does
// the same N+1 and warns "this might take a while"), so for an account
// with even a modest number of notes this can take several seconds —
// callers should render notesList()'s fast result first and merge this in
// once it resolves, not block on it.
async function notesListPreviews(selector) {
  const data = await runNotesJson([...deviceArgs(selector), "list", "--preview"]);
  return (data || []).map(mapNote);
}

// Metadata + content (decoded as UTF-8 text; omitted for audio notes — see
// notes_cli.py).
async function notesGet(noteId, selector) {
  const data = await runNotesJson([...deviceArgs(selector), "get", noteId]);
  return mapNote(data);
}

async function notesCreate(title, content, selector) {
  const args = [...deviceArgs(selector), "create", "--title", title];
  if (content != null) args.push("--content", content);
  const data = await runNotesJson(args);
  return mapNote(data);
}

// `title`/`content` are each independently optional — only the ones present
// (non-null) get updated, so e.g. saving just a title edit doesn't also
// overwrite the content with whatever was last fetched.
async function notesUpdate(noteId, { title, content } = {}, selector) {
  const args = [...deviceArgs(selector), "update", noteId];
  if (title != null) args.push("--title", title);
  if (content != null) args.push("--content", content);
  const data = await runNotesJson(args);
  return mapNote(data);
}

async function notesDelete(noteId, selector) {
  await runNotesJson([...deviceArgs(selector), "delete", noteId]);
}

// `light contacts`'s own JSON keys are snake_case dataclass fields
// (light_api's LightContact) — normalize to camelCase like every other
// mapper here. `last_name` is the only optional field (the CLI's `--last`
// has no default besides None).
function mapContact(c) {
  return { id: c.id || "", firstName: c.first_name || "", lastName: c.last_name || "", number: c.number || "" };
}

function contactDisplayName(c) {
  return [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
}

// Every field is returned in full by `contacts list` (unlike notesList,
// there's no separate lightweight-list vs. full-get split for contacts — a
// contact record is just id/first/last/number, no big lazily-fetched
// content field), so selecting a row in the UI never needs its own
// contacts:get round trip. Sorted by display name for a stable, predictable
// list — the CLI itself returns whatever order the account's own API gives.
async function contactsList(selector) {
  const data = await runJson([...deviceArgs(selector), "contacts", "list"]);
  return data.map(mapContact).sort((a, b) => contactDisplayName(a).localeCompare(contactDisplayName(b), undefined, { sensitivity: "base" }));
}

async function contactsAdd(firstName, lastName, number, selector) {
  const args = [...deviceArgs(selector), "contacts", "add", "--first", firstName, "--num", number, "--yes"];
  if (lastName) args.push("--last", lastName);
  const data = await runJson(args);
  return mapContact(data);
}

// `first_name`/`last_name`/`number` are each independently optional at the
// CLI layer (only the ones passed get changed — see cli.py's contacts_update,
// which merges onto the existing record before calling the API's
// full-replace update_contact), same as notesUpdate above.
async function contactsUpdate(contactId, { firstName, lastName, number } = {}, selector) {
  const args = [...deviceArgs(selector), "contacts", "update", contactId, "--yes"];
  if (firstName != null) args.push("--first", firstName);
  if (lastName != null) args.push("--last", lastName);
  if (number != null) args.push("--num", number);
  const data = await runJson(args);
  return mapContact(data);
}

async function contactsDelete(contactId, selector) {
  await runJson([...deviceArgs(selector), "contacts", "delete", contactId, "--yes"]);
}

// `path` is a local file this app already picked via a save/open dialog (see
// main.js), so —unlike podcastsDelete/toolsUninstall's stdin-confirm— these
// pass `--yes` themselves rather than piping "y\n": the confirmation already
// happened in the UI (or, for import, is exactly what the user meant by
// choosing the file in the first place).
async function contactsImport(filePath, selector) {
  const data = await runJson([...deviceArgs(selector), "contacts", "import", filePath, "--yes"]);
  return { path: (data && data.path) || filePath, contactCount: (data && data.contact_count) || 0 };
}

async function contactsExport(filePath, selector) {
  const data = await runJson([...deviceArgs(selector), "contacts", "export", filePath]);
  return { savedTo: (data && data.saved_to) || filePath, contactCount: (data && data.contact_count) || 0 };
}

// Music in the Light Account (the "LightOS" side of the Music screen). The
// CLI can list, upload and delete tracks, but has no download command, so
// those are the only operations the app offers for cloud music. Tracks are
// identified by `audio_id`; a track that sits in several playlists is listed
// once per playlist item, so duplicates by audio_id are collapsed.
function mapTrack(t) {
  return { id: t.audio_id || "", title: t.title || "", artist: t.artist || "", album: t.album || "", filename: t.filename || "" };
}

async function musicList(selector) {
  const data = await runJson([...deviceArgs(selector), "music", "list"]);
  const seen = new Set();
  return data
    .map(mapTrack)
    .filter((t) => t.id && !seen.has(t.id) && seen.add(t.id))
    .sort((a, b) => (a.artist || "").localeCompare(b.artist || "", undefined, { sensitivity: "base" }) || (a.album || "").localeCompare(b.album || "", undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}

async function musicCapacity(selector) {
  const data = await runJsonResult(run([...deviceArgs(selector), "music", "capacity", "--json"]));
  return data ? { total: data.total_capacity || 0, used: data.used_capacity || 0, remaining: data.remaining_capacity || 0 } : null;
}

// Files and/or folders; folders are walked recursively. Uploading can take a
// long time (conversion + transfer), hence the generous timeout.
// Streams progress events (see music_cli.py for their shape) to `onEvent`
// and resolves with the final "done" event. Falls back to the plain CLI
// (no progress) when the bundled helper isn't available, e.g. with an
// LTM_LIGHT_PATH override.
async function musicUpload(paths, selector, onEvent = () => {}) {
  const resolved = resolveLightCommand(MUSIC_SCRIPT);
  if (!resolved) {
    await run([...deviceArgs(selector), "music", "upload", ...paths, "--recursive", "--yes"], { timeout: 60 * 60 * 1000 });
    return { event: "done", uploaded: null, failed: 0, skipped: 0 };
  }
  return new Promise((resolve, reject) => {
    const child = spawn(resolved.command, [...resolved.args, ...deviceArgs(selector), "upload", ...paths], {
      env: { ...process.env, NO_COLOR: "1", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
      windowsHide: true,
    });
    let buf = "";
    let done = null;
    let failure = null;
    let stderr = "";
    const handleLine = (line) => {
      const ev = tryParseJson(line.trim());
      if (!ev || !ev.event) return;
      if (ev.event === "done") done = ev;
      else if (ev.event === "error") failure = ev.error;
      onEvent(ev);
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (buf.trim()) handleLine(buf);
      if (done) return resolve(done);
      reject(new Error(failure || stderr.trim() || `The upload stopped unexpectedly (exit ${code}).`));
    });
  });
}

// { processing, failed, total, used, remaining } — "processing" is how many
// uploaded tracks Light's servers haven't finished with yet; those don't
// appear in the track list until they're done.
async function musicStatus(selector) {
  return runJsonResult(run([...deviceArgs(selector), "status"], { script: MUSIC_SCRIPT }));
}

async function musicDelete(audioIds, selector) {
  await run([...deviceArgs(selector), "music", "delete", "--id", audioIds.join(","), "--yes"], { timeout: 120000 });
}

// Light OS "tools" here means the phone's own built-in apps (Alarm,
// Calculator, Podcasts, etc.) that can be individually added to or removed
// from a device — distinct from this app's own "Repos"/"Installed" (which
// track sideloaded third-party APKs over adb). Returns the full catalog,
// each entry flagged with whether it's currently installed on the account's
// selected device.
async function toolsList(selector) {
  const data = await runJson([...deviceArgs(selector), "tools", "list"]);
  const installed = mapInstalledTools(data);
  return TOOL_CATALOG.map((tool) => ({
    id: tool.id,
    title: tool.title,
    installed: installed.some((t) => matchesTool(tool.id, t)),
  })).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}

async function toolsInstall(id, selector) {
  await run([...deviceArgs(selector), "tools", "add", id, "--yes"]);
}

// --yes skips the CLI's own "Remove?" prompt; the confirmation the user
// actually answered is the one shown in this app's UI before this is called.
async function toolsUninstall(id, selector) {
  await run([...deviceArgs(selector), "tools", "remove", id, "--yes"]);
}

module.exports = {
  status,
  login,
  logout,
  podcastsList,
  podcastsAdd,
  podcastsDelete,
  notesList,
  notesListPreviews,
  notesGet,
  notesCreate,
  notesUpdate,
  notesDelete,
  contactsList,
  contactsAdd,
  contactsUpdate,
  contactsDelete,
  contactsImport,
  contactsExport,
  musicList,
  musicCapacity,
  musicUpload,
  musicStatus,
  musicDelete,
  toolsList,
  toolsInstall,
  toolsUninstall,
};
