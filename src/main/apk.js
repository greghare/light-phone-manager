"use strict";

// Demand-load just the APK parser (avoids pulling in the .ipa/plist code path).
const fs = require("fs");
const path = require("path");
const extractZip = require("extract-zip");
const ApkParser = require("app-info-parser/src/apk");

// app-info-parser always labels the icon it extracts as "image/png" and
// doesn't check what it actually picked — for APKs whose manifest icon
// resolves to an adaptive-icon XML descriptor (res/mipmap-anydpi-v26/*.xml,
// common on modern Android) rather than a raster file, or to a real image
// in a different format (e.g. WEBP), the resulting data URI either isn't an
// image at all or is mislabeled, and browsers show a broken-image icon
// instead of sniffing the real content. Detect the real format from the
// file's magic bytes and relabel it, or drop it (falling back to the
// letter-avatar placeholder) if it isn't a raster image at all.
function sniffImageMime(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.length >= 6 && (buf.toString("ascii", 0, 6) === "GIF87a" || buf.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return "image/bmp";
  return null;
}

function fixIconDataUri(dataUri) {
  if (!dataUri) return null;
  const match = /^data:[^;]+;base64,(.+)$/s.exec(dataUri);
  if (!match) return null;
  const buf = Buffer.from(match[1], "base64");
  const mime = sniffImageMime(buf);
  if (!mime) return null;
  return `data:${mime};base64,${match[1]}`;
}

// Parses an .apk file's AndroidManifest.xml (and resources.arsc, if present)
// entirely in JS — no aapt/build-tools binary required.
async function parseApk(filePath) {
  const parser = new ApkParser(filePath);
  const info = await parser.parse();
  const label = info.application && info.application.label;
  return {
    packageId: info.package || null,
    versionName: info.versionName != null ? String(info.versionName) : null,
    versionCode: info.versionCode != null ? String(info.versionCode) : null,
    appName: typeof label === "string" && label.trim() ? label.trim() : null,
    icon: fixIconDataUri(info.icon), // "data:image/<real format>;base64,..." or null
  };
}

// ---------- split-APK bundles (.apkm / .xapk / .apks) ----------
//
// All three are plain zip archives holding a base APK plus split APKs (config
// splits for ABI / screen density / language, and optional feature splits),
// and must be installed together with `adb install-multiple`.
//   .apkm (APKMirror)  base.apk, split_config.*.apk, info.json
//   .xapk              <pkg>.apk / base.apk, config.*.apk, manifest.json (+ optional OBBs, not handled)
//   .apks (bundletool) splits/base-master.apk, splits/base-*.apk, standalones/*, toc.pb

const BUNDLE_EXT_RE = /\.(apkm|xapk|apks)$/i;

function isBundle(filePath) {
  return BUNDLE_EXT_RE.test(filePath || "");
}

function listApksRecursive(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listApksRecursive(full));
    else if (/\.apk$/i.test(entry.name)) out.push(full);
  }
  return out;
}

// Extracts a bundle into a fresh directory under parentDir (extract-zip
// rejects entries that would escape the destination) and works out which
// APK is the base and which are splits.
async function extractBundle(filePath, parentDir) {
  fs.mkdirSync(parentDir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parentDir, "_bundle-"));
  try {
    await extractZip(filePath, { dir });
    let apks = listApksRecursive(dir);
    // .apks also ships device-targeted "standalones" and sometimes a
    // universal.apk alongside the splits — those are alternatives to the
    // splits, not additions, so only the splits/ dir counts when present.
    const inSplits = apks.filter((p) => path.relative(dir, p).split(path.sep)[0].toLowerCase() === "splits");
    if (inSplits.length) apks = inSplits;
    if (!apks.length) throw new Error("No APK files found inside this bundle.");

    const baseName = (p) => path.basename(p).toLowerCase();
    let base = null;
    // .xapk's manifest.json names the base split explicitly.
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
      const baseEntry = (manifest.split_apks || []).find((s) => s.id === "base");
      if (baseEntry) base = apks.find((p) => path.relative(dir, p).replace(/\\/g, "/") === baseEntry.file) || null;
      if (!base && manifest.package_name) base = apks.find((p) => baseName(p) === `${manifest.package_name.toLowerCase()}.apk`) || null;
    } catch {
      /* no manifest.json — fall through to name heuristics */
    }
    if (!base) base = apks.find((p) => baseName(p) === "base.apk") || apks.find((p) => baseName(p) === "base-master.apk") || null;
    if (!base) {
      // Last resort: biggest APK that isn't obviously a config split.
      base = apks
        .filter((p) => !/^(split_|config[._])/.test(baseName(p)))
        .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    }
    if (!base) throw new Error("Couldn't find the base APK inside this bundle.");
    return { dir, base, splits: apks.filter((p) => p !== base) };
  } catch (err) {
    removeDir(dir);
    throw err;
  }
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
}

const ABI_NAMES = ["arm64_v8a", "armeabi_v7a", "armeabi", "x86_64", "x86", "mips64", "mips"];
const DENSITIES = { ldpi: 120, mdpi: 160, tvdpi: 213, hdpi: 240, xhdpi: 320, xxhdpi: 480, xxxhdpi: 640 };

// Which config-split qualifier (abi / density) a split file is, if either.
// Handles "split_config.arm64_v8a.apk", "config.xxhdpi.apk", "base-arm64_v8a.apk",
// "base-xxhdpi.apk", and bundletool's "base-arm64_v8a_2.apk" variants.
function splitQualifier(file) {
  const stem = path.basename(file).replace(/\.apk$/i, "").toLowerCase();
  const token = stem.split(/[.\-]/).pop().replace(/_\d+$/, "");
  if (ABI_NAMES.includes(token)) return { kind: "abi", value: token };
  if (token in DENSITIES) return { kind: "density", value: token };
  return null;
}

// Trims a bundle's splits down to what this device can use: just the best
// matching ABI split and nearest density split. Everything else (language
// configs, feature splits) is kept — a surplus language split is harmless,
// while a wrong-ABI one makes the install fail.
// profile = { abis: ["arm64-v8a", ...] (preference order), density: 440 }
function selectSplits(splits, profile) {
  const abis = (profile.abis || []).map((a) => a.replace(/-/g, "_").toLowerCase());
  const abiSplits = splits.filter((s) => splitQualifier(s)?.kind === "abi");
  const densitySplits = splits.filter((s) => splitQualifier(s)?.kind === "density");
  const keep = splits.filter((s) => !splitQualifier(s));

  if (abiSplits.length) {
    const wanted = abis.find((a) => abiSplits.some((s) => splitQualifier(s).value === a));
    // Unknown device ABI: keep them all and let the installer decide.
    keep.push(...abiSplits.filter((s) => !wanted || splitQualifier(s).value === wanted));
  }
  if (densitySplits.length) {
    const target = profile.density || 0;
    const best = target
      ? densitySplits.reduce((a, b) => {
          const da = Math.abs(DENSITIES[splitQualifier(a).value] - target);
          const db = Math.abs(DENSITIES[splitQualifier(b).value] - target);
          return db < da ? b : a;
        })
      : null;
    keep.push(...(best ? [best] : densitySplits));
  }
  return keep;
}

// Same shape as parseApk, but accepts a bundle: parses its base APK.
async function parseApkOrBundle(filePath, tmpParent) {
  if (!isBundle(filePath)) return parseApk(filePath);
  const { dir, base } = await extractBundle(filePath, tmpParent);
  try {
    return await parseApk(base);
  } finally {
    removeDir(dir);
  }
}

module.exports = { parseApk, parseApkOrBundle, fixIconDataUri, isBundle, extractBundle, selectSplits, removeDir };
