"use strict";

const { execFile, spawn } = require("child_process");
const { resolveAdbPath } = require("./adbPath");

function run(args, opts = {}) {
  const { path: adbPath } = resolveAdbPath();
  return new Promise((resolve, reject) => {
    execFile(adbPath, args, { timeout: 20000, ...opts }, (err, stdout, stderr) => {
      if (err && !opts.allowFailure) {
        const e = new Error(stderr?.trim() || err.message);
        e.stdout = stdout;
        e.stderr = stderr;
        return reject(e);
      }
      resolve({ stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

// Parses `adb devices -l` output into a list of { serial, state, model }.
async function listDevices() {
  const { stdout } = await run(["devices", "-l"]);
  const lines = stdout.split(/\r?\n/).slice(1).filter((l) => l.trim().length);
  return lines.map((line) => {
    const [serial, state, ...rest] = line.trim().split(/\s+/);
    const modelMatch = rest.join(" ").match(/model:(\S+)/);
    return {
      serial,
      state, // "device" (authorized), "unauthorized", "offline"
      model: modelMatch ? modelMatch[1].replace(/_/g, " ") : null,
    };
  });
}

async function getDeviceInfo(serial) {
  const { stdout } = await run([
    "-s",
    serial,
    "shell",
    "getprop ro.product.model && echo :::SEP::: && getprop ro.build.version.release && echo :::SEP::: && df /data",
  ]);
  const [modelRaw, versionRaw, dfRaw] = stdout.split(":::SEP:::").map((s) => (s || "").trim());

  let freeBytes = null;
  let totalBytes = null;
  if (dfRaw) {
    const lines = dfRaw.split(/\r?\n/).filter(Boolean);
    const last = lines[lines.length - 1];
    const cols = last ? last.trim().split(/\s+/) : [];
    // Filesystem 1K-blocks Used Available Use% Mounted-on
    if (cols.length >= 4 && /^\d+$/.test(cols[1]) && /^\d+$/.test(cols[3])) {
      totalBytes = Number(cols[1]) * 1024;
      freeBytes = Number(cols[3]) * 1024;
    }
  }

  return {
    model: modelRaw || null,
    androidVersion: versionRaw || null,
    freeBytes,
    totalBytes,
  };
}

async function getInstalledVersion(serial, packageId) {
  const { stdout } = await run(["-s", serial, "shell", "dumpsys", "package", packageId], {
    allowFailure: true,
  });
  const match = stdout.match(/versionName=(\S+)/);
  return match ? match[1] : null;
}

// Lists non-system ("third party") installed package names — i.e. tools
// someone sideloaded, which is everything on a Light Phone 3.
async function listThirdPartyPackages(serial) {
  const { stdout } = await run(["-s", serial, "shell", "pm", "list", "packages", "-3"]);
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("package:"))
    .map((l) => l.slice("package:".length).trim())
    .filter(Boolean);
}

// Resolves the on-device path to a package's base APK (skipping split/config APKs).
async function getApkPath(serial, packageId) {
  const { stdout } = await run(["-s", serial, "shell", "pm", "path", packageId], { allowFailure: true });
  const paths = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("package:"))
    .map((l) => l.slice("package:".length).trim());
  return paths.find((p) => p.endsWith("base.apk")) || paths[0] || null;
}

// The device's ABI preference order and screen density, used to pick which
// split APKs of a bundle to install.
async function getDeviceProfile(serial) {
  const abiOut = await run(["-s", serial, "shell", "getprop", "ro.product.cpu.abilist"], { allowFailure: true });
  const abis = abiOut.stdout.trim().split(",").map((s) => s.trim()).filter(Boolean);
  const denOut = await run(["-s", serial, "shell", "wm", "density"], { allowFailure: true });
  // "Physical density: 440" (+ "Override density: N" if changed — the physical one is what splits target).
  const m = /Physical density:\s*(\d+)/i.exec(denOut.stdout) || /density:\s*(\d+)/i.exec(denOut.stdout);
  return { abis, density: m ? parseInt(m[1], 10) : 0 };
}

// `preserveTimes` (adb pull -a) keeps the device file's modified time
// instead of stamping the copy with the time it was pulled.
async function pullFile(serial, remotePath, localPath, { preserveTimes = false, timeout = 60000 } = {}) {
  await run(["-s", serial, "pull", ...(preserveTimes ? ["-a"] : []), remotePath, localPath], { timeout });
  return localPath;
}

async function pushFile(serial, localPath, remotePath, { timeout = 60000 } = {}) {
  await run(["-s", serial, "push", localPath, remotePath], { timeout });
  return remotePath;
}

async function moveFile(serial, fromPath, toPath) {
  await run(["-s", serial, "shell", "mv", fromPath, toPath]);
}

async function deleteFile(serial, remotePath) {
  await run(["-s", serial, "shell", "rm", "-f", remotePath]);
}

// Tells Android's media scanner about a file that changed on disk outside
// of its usual APIs (e.g. adb push) — without this, LightOS keeps using
// whatever it last indexed for that path instead of the new file.
//
// The path is percent-encoded into the file:// URI: adb joins its shell
// arguments into one command line, so a raw space (common in music file
// names) would split it, a quote would break the phone's sh, and the scanner wants a proper URI anyway.
async function rescanMediaFile(serial, canonicalRemotePath) {
  const uri = "file://" + canonicalRemotePath
    .split("/")
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()))
    .join("/");
  await run(["-s", serial, "shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", uri], {
    allowFailure: true,
  });
}

// Runs one command line in the device's shell and returns its stdout. The
// string is parsed by the phone's sh, so quote anything that comes from a
// file name (see shellQuote in music.js).
async function shell(serial, command, opts = {}) {
  const { stdout } = await run(["-s", serial, "shell", command], opts);
  return stdout;
}

// Lists filenames in a directory on the device. Returns [] if the path
// doesn't exist rather than throwing (e.g. no Pictures folder yet).
async function listFiles(serial, remotePath) {
  const { stdout } = await run(["-s", serial, "shell", "ls", "-1", remotePath], { allowFailure: true });
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/no such file or directory/i.test(l));
}

// Streams `adb install -r -d <apk>`, invoking onLine(text) for each line of
// combined stdout/stderr as it arrives. Resolves/rejects on process exit.
// `-d` allows a version downgrade for debuggable builds; release-signed
// builds still reject downgrades, which callers handle by uninstalling
// first (see performInstall in main.js).
//
// `apkPath` may be an array (base APK + splits), which uses `install-multiple`.
function install(serial, apkPath, onLine) {
  const { path: adbPath } = resolveAdbPath();
  const paths = [].concat(apkPath);
  const args = paths.length > 1 ? ["install-multiple", "-r", "-d", ...paths] : ["install", "-r", "-d", paths[0]];
  return new Promise((resolve, reject) => {
    const child = spawn(adbPath, ["-s", serial, ...args]);
    let buffer = "";
    let stderrAll = "";
    const emit = (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        if (line.trim()) onLine(line.trim());
      }
    };
    child.stdout.on("data", emit);
    child.stderr.on("data", (chunk) => {
      stderrAll += chunk.toString();
      emit(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (buffer.trim()) onLine(buffer.trim());
      if (code === 0 && !/Failure/i.test(stderrAll)) {
        resolve();
      } else {
        reject(new Error(stderrAll.trim() || `adb install exited with code ${code}`));
      }
    });
  });
}

function uninstall(serial, packageId, onLine) {
  const { path: adbPath } = resolveAdbPath();
  return new Promise((resolve, reject) => {
    const child = spawn(adbPath, ["-s", serial, "uninstall", packageId]);
    let buffer = "";
    let stderrAll = "";
    const emit = (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        if (line.trim() && onLine) onLine(line.trim());
      }
    };
    child.stdout.on("data", emit);
    child.stderr.on("data", (chunk) => {
      stderrAll += chunk.toString();
      emit(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (buffer.trim() && onLine) onLine(buffer.trim());
      if (code === 0) resolve();
      else reject(new Error(stderrAll.trim() || `adb uninstall exited with code ${code}`));
    });
  });
}

// Launches an app's default launcher activity and brings it to the
// foreground. `monkey -c android.intent.category.LAUNCHER` finds the right
// activity itself, so this works without knowing the app's activity name.
async function launchApp(serial, packageId) {
  await run(["-s", serial, "shell", "monkey", "-p", packageId, "-c", "android.intent.category.LAUNCHER", "1"]);
}

// Returns the running process id for a package, or null if it's not running.
// `pidof` can print more than one pid for a multi-process app — the first is
// always its main process.
async function getPid(serial, packageId) {
  const { stdout } = await run(["-s", serial, "shell", "pidof", packageId], { allowFailure: true });
  const pid = stdout.trim().split(/\s+/)[0];
  return /^\d+$/.test(pid) ? pid : null;
}

// Streams `adb logcat --pid=<pid>`, invoking onLine(text) per line as it
// arrives. Returns the child process so the caller can `.kill()` it to stop
// the stream — logcat runs until killed, it never exits on its own.
function startLogcat(serial, pid, onLine) {
  const { path: adbPath } = resolveAdbPath();
  const child = spawn(adbPath, ["-s", serial, "logcat", "--pid", String(pid), "-v", "time"]);
  let buffer = "";
  const emit = (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (line) onLine(line);
    }
  };
  child.stdout.on("data", emit);
  child.stderr.on("data", emit);
  return child;
}

async function reboot(serial) {
  await run(["-s", serial, "reboot"]);
}

// The screen's size in pixels as { width, height } (the override size if
// one is set, as that's what's displayed), or null if it can't be read.
async function getScreenSize(serial) {
  const { stdout } = await run(["-s", serial, "shell", "wm", "size"]);
  const m = stdout.match(/Override size:\s*(\d+)x(\d+)/) || stdout.match(/Physical size:\s*(\d+)x(\d+)/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

// Reads an `adb shell settings get <namespace> <key>` value, e.g.
// getSetting(serial, "global", "window_animation_scale"). Returns null for
// an unset key (adb prints the literal string "null" in that case) rather
// than the string "null" itself.
async function getSetting(serial, namespace, key) {
  const { stdout } = await run(["-s", serial, "shell", "settings", "get", namespace, key], { allowFailure: true });
  const value = stdout.trim();
  return value && value !== "null" ? value : null;
}

async function putSetting(serial, namespace, key, value) {
  await run(["-s", serial, "shell", "settings", "put", namespace, key, String(value)]);
}

// Lists packages installed for the current user (system + third-party). A
// package that's been hidden via setPackageHidden won't appear here even
// though it still physically exists on the device.
async function listAllPackages(serial) {
  const { stdout } = await run(["-s", serial, "shell", "pm", "list", "packages"]);
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("package:"))
    .map((l) => l.slice("package:".length).trim())
    .filter(Boolean);
}

// Same as listAllPackages but with `-u`, which also includes packages
// that have been uninstalled for the current user — needed to find a
// package by name even while it's currently hidden.
async function listAllPackagesIncludingHidden(serial) {
  const { stdout } = await run(["-s", serial, "shell", "pm", "list", "packages", "-u"]);
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("package:"))
    .map((l) => l.slice("package:".length).trim())
    .filter(Boolean);
}

// Removes/restores a package for the current user only. Unlike
// `pm disable-user`, an uninstalled-for-user package doesn't show up in the
// app list at all (not even as "disabled" in device Settings > Apps) — but
// since `-k` keeps its APK and data on the underlying system image, it can
// always be restored with `cmd package install-existing`, no reinstall/APK
// needed. No root required; works the same as common Android debloating.
async function setPackageHidden(serial, packageId, hidden) {
  if (hidden) {
    await run(["-s", serial, "shell", "pm", "uninstall", "-k", "--user", "0", packageId]);
  } else {
    await run(["-s", serial, "shell", "cmd", "package", "install-existing", packageId]);
  }
}

// ---------- home launchers ----------

const HOME_INTENT_ARGS = ["-a", "android.intent.action.MAIN", "-c", "android.intent.category.HOME"];
const COMPONENT_RE = /^([A-Za-z0-9_.]+)\/([A-Za-z0-9_.$]+)$/;

// Pulls "pkg/.Cls" component lines out of `cmd package query-activities
// --brief` / `resolve-activity --brief` output, normalising ".Cls" to the
// fully-qualified class name.
function parseComponents(stdout) {
  const out = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = COMPONENT_RE.exec(line.trim());
    if (!m) continue;
    const cls = m[2].startsWith(".") ? m[1] + m[2] : m[2];
    out.push({ packageId: m[1], component: `${m[1]}/${cls}` });
  }
  return out;
}

// Every app that registers as a home screen (launcher), as
// [{ packageId, component }].
async function listLaunchers(serial) {
  const { stdout } = await run(["-s", serial, "shell", "cmd", "package", "query-activities", "--brief", ...HOME_INTENT_ARGS]);
  const seen = new Set();
  return (
    parseComponents(stdout)
      // Settings' FallbackHome is Android's internal placeholder shown while
      // the real launcher boots — not something to pick.
      .filter((l) => !/\.FallbackHome$/.test(l.component))
      .filter((l) => !seen.has(l.component) && seen.add(l.component))
  );
}

// The launcher currently set as default, or null if none is (Android then
// resolves to its own "choose a launcher" picker, package "android").
async function getDefaultLauncher(serial) {
  const { stdout } = await run(["-s", serial, "shell", "cmd", "package", "resolve-activity", "--brief", ...HOME_INTENT_ARGS], {
    allowFailure: true,
  });
  const found = parseComponents(stdout).pop();
  return found && found.packageId !== "android" ? found : null;
}

// Makes `component` the default home activity and brings the home screen up
// so the switch is visible immediately. `component` must come from
// listLaunchers (callers validate) — it's quoted for the device shell.
//
// Every *other* launcher is also force-stopped. Setting the default alone
// isn't enough: a launcher that's already running (e.g. Luma, which also
// runs an accessibility service) keeps itself in the foreground and
// re-grabs the screen, so the phone looks like it never switched.
// Force-stopping also unbinds its services until it's next launched.
//
// Side effect to undo: Android drops a force-stopped app's accessibility
// services from `enabled_accessibility_services`, which would leave a
// launcher like Luma without the permission it needs next time it's chosen.
// So those entries are remembered in `savedA11y` ({ [packageId]: [service,
// ...] }, persisted by the caller) before stopping, and re-enabled when that
// launcher is selected again. Returns the updated savedA11y.
async function setDefaultLauncher(serial, component, savedA11y = {}) {
  if (!COMPONENT_RE.test(component)) throw new Error("Invalid launcher.");
  const chosenPackage = component.split("/")[0];
  const others = [...new Set((await listLaunchers(serial)).map((l) => l.packageId))].filter((p) => p !== chosenPackage);
  const saved = { ...savedA11y };
  const A11Y_KEY = "enabled_accessibility_services";
  const splitList = (v) => (v ? v.split(":").filter(Boolean) : []);

  const enabledBefore = splitList(await getSetting(serial, "secure", A11Y_KEY));
  for (const pkg of others) {
    const mine = enabledBefore.filter((s) => s.startsWith(`${pkg}/`));
    if (mine.length) saved[pkg] = mine;
  }

  await run(["-s", serial, "shell", "cmd", "package", "set-home-activity", `'${component}'`]);
  for (const pkg of others) {
    if (!COMPONENT_RE.test(`${pkg}/x`)) continue;
    await run(["-s", serial, "shell", "am", "force-stop", pkg], { allowFailure: true });
  }

  // Give the chosen launcher its accessibility services back, if we'd taken
  // them away earlier. Values come from the device's own settings, but are
  // still checked before going near a shell.
  const toRestore = (saved[chosenPackage] || []).filter((s) => COMPONENT_RE.test(s));
  if (toRestore.length) {
    const now = splitList(await getSetting(serial, "secure", A11Y_KEY));
    const merged = [...new Set([...now, ...toRestore])];
    await putSetting(serial, "secure", A11Y_KEY, merged.join(":"));
    await putSetting(serial, "secure", "accessibility_enabled", "1");
    delete saved[chosenPackage];
  }

  await run(["-s", serial, "shell", "am", "start", ...HOME_INTENT_ARGS], { allowFailure: true });
  return saved;
}

module.exports = {
  shell,
  listLaunchers,
  getDefaultLauncher,
  setDefaultLauncher,
  listDevices,
  getDeviceInfo,
  getInstalledVersion,
  listThirdPartyPackages,
  getApkPath,
  getDeviceProfile,
  pullFile,
  pushFile,
  moveFile,
  deleteFile,
  rescanMediaFile,
  listFiles,
  install,
  uninstall,
  launchApp,
  getPid,
  startLogcat,
  reboot,
  getScreenSize,
  getSetting,
  putSetting,
  listAllPackages,
  listAllPackagesIncludingHidden,
  setPackageHidden,
};
