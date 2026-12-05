"use strict";

// Self-updater for this app's own GitHub Releases
// (github.com/greghare/light-phone-manager/releases) — a hand-rolled one,
// NOT electron-updater's generic "github" provider. That provider needs a
// latest.yml/latest-mac.yml/latest-linux.yml metadata file published
// alongside each release (version + per-file checksums/sizes), which this
// project's release process doesn't produce and isn't going to — releases
// here only ever have a "vX.Y.Z" tag name and electron-builder's raw build
// artifacts. So instead, this reads the plain GitHub Releases API directly:
// the tag name for the version, and the asset filenames to find the one
// built for this install's own OS + CPU architecture (Intel vs Apple
// Silicon Mac, x64 vs arm64 Windows/Linux, ...).
//
// Asset naming isn't a fixed template — it's whatever electron-builder's
// own defaults produce per target, which (confirmed against this repo's own
// v1.2.0 release) turns out to be inconsistent about arch: x64, being the
// implicit default, gets no arch token at all ("Light Phone Manager Setup
// 1.2.0.exe", "Light Phone Manager-1.2.0.dmg", "Light Phone Manager-1.2.0.
// AppImage"), while arm64 gets one appended ("Light Phone Manager-1.2.0-
// arm64.dmg", "...-arm64-mac.zip"). findAsset() below matches on that
// substring rather than a strict "-<arch>.<ext>" suffix, and falls back to
// "the only candidate for this OS" when there's just one build published
// for it — covering Windows and Linux, which (so far) only ever ship one
// architecture per release regardless.
const { app } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn, execFile } = require("child_process");

const REPO = "greghare/light-phone-manager";
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;

let sendFn = null;
let checking = false; // guards a manual click racing the startup check, and any click racing an in-flight download
let pending = null; // { version, asset } — a newer release found by checkForUpdates, awaiting the user's go-ahead (installUpdate)
let checkedThisSession = false;

function send(status) {
  if (sendFn) sendFn("update:status", status);
}

let getSkippedVersion = () => null;

function init(sendImpl, getSkippedImpl) {
  sendFn = sendImpl;
  if (getSkippedImpl) getSkippedVersion = getSkippedImpl;
}

// "v1.4.2" -> { parts: [1,4,2], pre: null }; tolerates a missing "v" and a
// trailing "-beta.N", same convention as the release-version compare in
// main.js (kept separate/self-contained here rather than shared, since that
// one compares *tracked-repo* releases, a different concern).
function parseVersion(v) {
  const s = String(v).trim().replace(/^v/i, "");
  const hyphen = s.indexOf("-");
  const main = hyphen === -1 ? s : s.slice(0, hyphen);
  const pre = hyphen === -1 ? null : s.slice(hyphen + 1);
  return { parts: main.split(".").map((p) => parseInt(p, 10) || 0), pre };
}

function isNewer(candidate, base) {
  const a = parseVersion(candidate);
  const b = parseVersion(base);
  const len = Math.max(a.parts.length, b.parts.length);
  for (let i = 0; i < len; i++) {
    const diff = (a.parts[i] || 0) - (b.parts[i] || 0);
    if (diff !== 0) return diff > 0;
  }
  if (a.pre && !b.pre) return false; // a prerelease is never "newer" than the stable it's based on
  if (!a.pre && b.pre) return true;
  if (a.pre && b.pre) return a.pre.localeCompare(b.pre) > 0;
  return false;
}

function extFor(platform) {
  if (platform === "win32") return "exe";
  // .zip over .dmg for mac — installMac() below just unzips it (no
  // hdiutil mount/unmount to babysit), and every mac release has published
  // both anyway.
  if (platform === "darwin") return "zip";
  if (platform === "linux") return "AppImage";
  return null;
}

// See the file header for why this can't just be a strict "-<arch>.<ext>"
// suffix match. Instead: filter to this platform's extension, then prefer
// whichever of those has (for arm64) or lacks (for anything else — x64 is
// the only other arch this project actually builds) an "arm64" substring;
// if that leaves nothing but there was exactly one candidate for this
// extension to begin with, use it — a single published build with no arch
// token at all is still the right one.
function findAsset(assets, platform, arch) {
  const ext = extFor(platform);
  if (!ext) return null;
  const candidates = assets.filter((a) => a.name.toLowerCase().endsWith(`.${ext.toLowerCase()}`));
  if (candidates.length === 0) return null;
  const archMatch = candidates.filter((a) => /arm64/i.test(a.name) === (arch === "arm64"));
  if (archMatch.length > 0) return archMatch[0];
  return candidates.length === 1 ? candidates[0] : null;
}

// A 403 here is almost always GitHub's unauthenticated rate limit (60
// requests/hour, shared by IP — not per-app, so anyone else on the same
// network/NAT counts against the same bucket), not a real failure — GitHub
// answers a rate-limited request with 403, not 429, so this checks the
// X-RateLimit-Remaining header rather than trusting the status code alone
// to say what actually went wrong.
async function fetchLatestRelease() {
  const res = await fetch(LATEST_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "LightPhoneManager" },
  });
  if (!res.ok) {
    if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
      const resetAt = new Date(Number(res.headers.get("x-ratelimit-reset")) * 1000);
      const mins = Math.max(1, Math.round((resetAt - Date.now()) / 60000));
      throw new Error(`GitHub's update-check limit was hit (shared across everyone on this network) — try again in about ${mins} minute${mins === 1 ? "" : "s"}.`);
    }
    const body = await res.json().catch(() => null);
    throw new Error(body?.message ? `GitHub: ${body.message}` : `GitHub returned ${res.status} checking for updates.`);
  }
  return res.json();
}

// Streams the asset to a temp file, reporting percent complete as it goes.
// GitHub doesn't publish a checksum for plain release assets (no yml, no
// per-file hash — see the file header), so the only integrity check
// available without one is confirming the downloaded size matches what the
// API said to expect.
async function downloadAsset(asset, onProgress) {
  const res = await fetch(asset.browser_download_url);
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get("content-length")) || asset.size || 0;
  const destPath = path.join(os.tmpdir(), asset.name);
  const fileStream = fs.createWriteStream(destPath);
  let received = 0;
  let lastPercent = -1;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    fileStream.write(Buffer.from(value));
    if (total) {
      // Only on a whole-percent change — chunks arrive far more often than
      // that, and every push re-renders the UI.
      const percent = Math.round((received / total) * 100);
      if (percent !== lastPercent) {
        lastPercent = percent;
        onProgress(percent);
      }
    }
  }
  await new Promise((resolve, reject) => fileStream.end((err) => (err ? reject(err) : resolve())));
  const { size } = fs.statSync(destPath);
  if (total && size !== total) throw new Error("Downloaded file size didn't match the release asset — corrupt download.");
  return destPath;
}

function execFileAsync(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
  });
}

async function killAdbServer() {
  try {
    const { path: adbPath } = require("./adbPath").resolveAdbPath();
    await new Promise((resolve) => execFile(adbPath, ["kill-server"], { timeout: 10000 }, () => resolve()));
  } catch {
    // best-effort
  }
  // Give Windows a moment to release the file handles.
  await delay(1000);
}

// Python bytecode caches the bundled Light CLI wrote into the install dir at
// runtime (builds before PYTHONDONTWRITEBYTECODE was set in light.js) have
// paths over Windows' 260-char limit, which the NSIS uninstaller can't move
// out of the way — it aborts with "Failed to uninstall old application
// files...: 2" and a modal dialog that hangs the update forever. Node's fs
// handles long paths, so clear them out before running the installer.
function removePycache() {
  const root = path.join(process.resourcesPath, "light-cli");
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name);
      if (e.name === "__pycache__") {
        try {
          fs.rmSync(p, { recursive: true, force: true });
        } catch (err) {
          console.error("Couldn't remove", p, err);
        }
      } else {
        walk(p);
      }
    }
  };
  walk(root);
}

// NSIS installers electron-builder produces — one-click or, like this
// project's (see electron-builder.yml's `nsis: oneClick: false`), the
// assisted wizard style — both honor `/S` for a fully silent install; it's
// an NSIS convention, not specific to either mode.
//
// Doesn't wait for the installer to finish before quitting — it can't:
// the silent install replaces this app's own installed files, including
// the very .exe this process is running from, and Windows refuses to
// delete/overwrite a file that's still open by a running process ("Failed
// to uninstall old application files... : 2" is exactly that lock). So
// this spawns the installer detached, unref's it (so it outlives this
// process), and quits immediately — releasing the lock is the whole point,
// not an afterthought. The installer relaunches the app itself once it's
// done — but only because of the --force-run flag below (a silent install
// doesn't otherwise), so there's nothing left for this process to
// orchestrate after that.
function installWindows(installerPath) {
  // --force-run is what makes a *silent* NSIS install relaunch the app
  // afterwards (without it nothing restarts it); --updated marks this as an
  // upgrade rather than a fresh install. Same flags electron-updater passes.
  const child = spawn(installerPath, ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore" });
  child.unref();
  app.quit();
}

// An AppImage is just a single executable file, so "installing" one is
// simply replacing it in place — same trick AppImageUpdate itself uses.
// Only possible when actually running from an AppImage (its runtime sets
// $APPIMAGE to the file's own path) rather than an unpacked dev checkout.
function installLinuxAppImage(newPath) {
  const current = process.env.APPIMAGE;
  if (!current) throw new Error("Not running from an AppImage — install the new version manually from the Releases page.");
  fs.chmodSync(newPath, 0o755);
  // Move the download into the target's own directory first so the final
  // rename lands on the same filesystem (and is therefore atomic) — /tmp and
  // the AppImage's own folder are frequently different mounts.
  const staged = current + ".update";
  fs.renameSync(newPath, staged);
  fs.renameSync(staged, current);
  return current;
}

// Best-effort: unzips the downloaded build, swaps this app's own .app
// bundle for the one inside it, and strips the quarantine flag Gatekeeper
// would otherwise leave on the freshly-copied bundle. This app ships
// unsigned (see electron-builder.yml's mac config — no `identity`), so
// there's no Squirrel.Mac-style signed delta update available; this is the
// unsigned equivalent, done by hand instead.
async function installMac(zipPath) {
  const extractDir = path.join(os.tmpdir(), `lpm-update-${Date.now()}`);
  fs.mkdirSync(extractDir, { recursive: true });
  try {
    // `unzip` (not a dependency — it ships with every macOS install) rather
    // than mounting a .dmg: no hdiutil attach/detach timing to babysit, and
    // this project's releases already publish a .zip build alongside the
    // .dmg (see extFor).
    await execFileAsync("unzip", ["-o", "-q", zipPath, "-d", extractDir]);
    const appName = fs.readdirSync(extractDir).find((e) => e.endsWith(".app"));
    if (!appName) throw new Error("No .app found inside the downloaded build.");
    // process.execPath is .../Light Phone Manager.app/Contents/MacOS/<exe> —
    // three levels up from there is the .app bundle root this app itself
    // was launched from, which is what needs replacing.
    const currentApp = path.resolve(process.execPath, "..", "..", "..");
    fs.rmSync(currentApp, { recursive: true, force: true });
    fs.cpSync(path.join(extractDir, appName), currentApp, { recursive: true });
    await execFileAsync("xattr", ["-dr", "com.apple.quarantine", currentApp]).catch(() => {}); // best-effort; fine if there was nothing to strip
    return currentApp;
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }
}

// A few seconds' notice (see the toast this drives in app.js) before the
// app disappears out from under whatever the user's doing, rather than an
// unexplained instant close.
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Only *looks*: finds out whether a newer release exists and reports it
// ("available") — never downloads or installs anything by itself. The user
// has to confirm first (see installUpdate below, called from the renderer's
// prompt), so nobody gets surprise-upgraded, and an older version can still
// be installed on purpose.
async function checkForUpdates() {
  if (checking) return;
  if (!app.isPackaged) {
    send({ state: "error", message: "Auto-update isn't available when running from source." });
    return;
  }
  checking = true;
  pending = null;
  send({ state: "checking" });
  try {
    const release = await fetchLatestRelease();
    const latestVersion = release.tag_name;
    const currentVersion = app.getVersion();
    if (!isNewer(latestVersion, currentVersion)) {
      send({ state: "up-to-date" });
      return;
    }

    const asset = findAsset(release.assets || [], process.platform, process.arch);
    if (!asset) {
      send({ state: "error", message: `No build found for this platform (${process.platform}/${process.arch}) in release ${latestVersion}.` });
      return;
    }

    pending = { version: latestVersion, asset };
    // `skipped` is decided here, where the persisted setting lives, rather
    // than in the renderer — the startup check can finish before the
    // renderer has finished loading its own copy of that setting.
    send({ state: "available", version: latestVersion, currentVersion, skipped: getSkippedVersion() === latestVersion });
  } catch (err) {
    console.error("Update check failed:", err);
    send({ state: "error", message: err.message });
  } finally {
    checking = false;
  }
}

// Downloads and installs whatever checkForUpdates last found — only called
// after the user said yes to the prompt.
async function installUpdate() {
  if (checking || !pending) return;
  checking = true;
  const { version: latestVersion, asset } = pending;
  try {
    send({ state: "downloading", version: latestVersion, percent: 0 });
    const filePath = await downloadAsset(asset, (percent) => send({ state: "downloading", version: latestVersion, percent }));

    send({ state: "installing", version: latestVersion });
    await delay(3000);

    // installWindows quits this process itself (see its own comment for
    // why it can't wait around first) — the relaunch/exit below is only
    // for the platforms whose install step doesn't need this process gone
    // first (an AppImage/.app bundle can be swapped out from under a
    // running process on Unix; a locked Windows .exe can't).
    if (process.platform === "win32") {
      // adb's background server outlives this app and keeps running out of
      // the install dir's resources/platform-tools, which locks those files
      // and makes the NSIS uninstall step fail ("Failed to uninstall old
      // application files...: 2") with a modal dialog that hangs forever,
      // even under /S. Stop it first.
      await killAdbServer();
      removePycache();
      installWindows(filePath);
      return;
    }
    if (process.platform === "linux") installLinuxAppImage(filePath);
    else if (process.platform === "darwin") await installMac(filePath);

    app.relaunch();
    app.exit(0);
  } catch (err) {
    console.error("Auto-update failed:", err);
    send({ state: "error", message: err.message });
  } finally {
    checking = false;
  }
}

// Called once per launch, right after the window's first load — only
// actually checks if `enabled` (the persisted setting) is true, and stays
// completely silent in a dev checkout (no update metadata to check against,
// and no point warning about that on every single `npm start`) rather than
// surfacing the "not available in a dev build" message a manual check would.
function checkOnStartupIfEnabled(enabled) {
  if (!enabled || checkedThisSession) return;
  checkedThisSession = true;
  if (!app.isPackaged) return;
  checkForUpdates();
}

module.exports = { init, checkForUpdates, installUpdate, checkOnStartupIfEnabled };
