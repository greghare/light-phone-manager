"use strict";

// The Music screen: browse, add to, and remove from the phone's Music folder
// (and any subfolder, e.g. the one Amp keeps its library in), read straight
// off the device over adb — nothing is backed up or kept in sync.
//
// Track details come from two places:
//  - Listing a folder asks Android's media index (MediaStore, through
//    `content query`) for the title/artist/album/length of every file in it.
//    That's instant and needs no download, but only covers files the phone
//    has indexed (not ones just added, or in a folder with a .nomedia file).
//  - Opening a file's details copies it to a local cache and reads its tags
//    and cover art with the bundled ffmpeg, which works for any file.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { pathToFileURL } = require("url");
const ffmpegPath = require("@ffmpeg-installer/ffmpeg").path;
const adb = require("./adb");

const MUSIC_ROOT = process.env.LTM_MUSIC_PATH || "/sdcard/Music";
// The same folder as MediaStore and the media scanner name it.
const CANONICAL_ROOT = MUSIC_ROOT.replace(/^\/sdcard(?=\/|$)/, "/storage/emulated/0");

const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|flac|ogg|oga|opus|wav|wma|amr|mid|midi|aiff?|alac|mka|3gp)$/i;
const AUDIO_EXTENSIONS = ["mp3", "m4a", "m4b", "aac", "flac", "ogg", "oga", "opus", "wav", "wma", "amr", "mid", "midi", "aif", "aiff", "mka"];

// Big folders take a while to copy either way.
const TRANSFER_TIMEOUT = 30 * 60 * 1000;

// Single-quotes a string for the phone's sh.
function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function checkName(name) {
  if (typeof name !== "string" || !name || name === "." || name === ".." || /[\/\0\n\r]/.test(name)) {
    throw new Error(`"${name}" isn't a valid file or folder name.`);
  }
  return name;
}

// "" (the Music folder itself) or "Amp/Some Album" — a path under it, from
// the renderer. Anything that could climb out of the Music folder is refused.
function checkRel(rel) {
  if (rel === "" || rel == null) return "";
  if (typeof rel !== "string") throw new Error("Bad folder.");
  return rel.split("/").map(checkName).join("/");
}

function devicePath(rel, name) {
  return [MUSIC_ROOT, rel, name].filter(Boolean).join("/");
}

function canonicalPath(rel, name) {
  return [CANONICAL_ROOT, rel, name].filter(Boolean).join("/");
}

const isAudio = (name) => AUDIO_EXT.test(name);

// One folder's contents (hidden files left out), each with whatever the
// media index knows about it. Also returns how many audio files there are
// under the whole Music folder, for the sidebar count.
async function listFolder(serial, rel) {
  rel = checkRel(rel);
  const dir = devicePath(rel);
  const q = shellQuote(dir);
  const audioTest = AUDIO_EXTENSIONS.map((e) => `-iname '*.${e}'`).join(" -o ");
  const script = [
    `if [ ! -d ${q} ]; then echo MISSING; exit 0; fi`,
    // type|size|mtime|path for each entry
    `find ${q} -mindepth 1 -maxdepth 1 ! -name '.*' -exec stat -c '%F|%s|%Y|%n' {} +`,
    `echo :::KIDS:::`,
    // children of each subfolder, to show "12 items"
    `find ${q} -mindepth 2 -maxdepth 2 ! -name '.*'`,
    `echo :::TOTAL:::`,
    `find ${shellQuote(MUSIC_ROOT)} -type f \\( ${audioTest} \\) 2>/dev/null | wc -l`,
  ].join("; ");
  const out = (await adb.shell(serial, script, { allowFailure: true })).replace(/\r/g, "");
  if (out.trim() === "MISSING") {
    if (rel) throw new Error("That folder isn't on the phone any more.");
    return { path: rel, entries: [], totalAudio: 0 };
  }
  const [statPart = "", kidsPart = "", totalPart = ""] = out.split(/:::(?:KIDS|TOTAL):::\n?/);

  const childCounts = {};
  for (const line of kidsPart.split("\n")) {
    if (!line.startsWith(dir + "/")) continue;
    const sub = line.slice(dir.length + 1).split("/")[0];
    childCounts[sub] = (childCounts[sub] || 0) + 1;
  }

  const entries = [];
  for (const line of statPart.split("\n")) {
    const m = /^([^|]+)\|(\d+)\|(\d+)\|(.*)$/.exec(line);
    if (!m) continue;
    const name = m[4].slice(m[4].lastIndexOf("/") + 1);
    const isDir = m[1] === "directory";
    entries.push({
      name,
      type: isDir ? "dir" : "file",
      size: isDir ? null : Number(m[2]),
      mtimeMs: Number(m[3]) * 1000,
      items: isDir ? childCounts[name] || 0 : undefined,
      audio: !isDir && isAudio(name),
    });
  }

  const tags = await queryMediaStore(serial, rel).catch(() => ({}));
  for (const e of entries) if (tags[e.name]) Object.assign(e, tags[e.name]);

  entries.sort((a, b) => (a.type !== b.type ? (a.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })));
  return { path: rel, entries, totalAudio: parseInt(totalPart.trim(), 10) || 0 };
}

const MS_COLUMNS = ["_data", "title", "artist", "album", "duration", "year", "track"];
const MS_ROW = new RegExp(`^Row: \\d+ ${MS_COLUMNS.map((c) => `${c}=(.*?)`).join(", ")}$`);

// name -> { title, artist, album, durationMs, year, track } for files
// directly in this folder that Android has indexed.
async function queryMediaStore(serial, rel) {
  const dir = canonicalPath(rel);
  const like = `${dir}/%`.replace(/'/g, "''");
  const cmd = `content query --uri content://media/external/audio/media --projection ${MS_COLUMNS.join(":")} --where ${shellQuote(`_data LIKE '${like}'`)}`;
  const out = await adb.shell(serial, cmd, { allowFailure: true });
  const result = {};
  for (const line of out.replace(/\r/g, "").split("\n")) {
    const m = MS_ROW.exec(line);
    if (!m) continue;
    const [, data, title, artist, album, duration, year, track] = m.map((v) => (v === "NULL" ? null : v));
    if (!data || data.slice(0, data.lastIndexOf("/")) !== dir) continue;
    const name = data.slice(data.lastIndexOf("/") + 1);
    const clean = (v) => (v && v !== "<unknown>" ? v : null);
    result[name] = {
      title: clean(title),
      artist: clean(artist),
      album: clean(album),
      durationMs: duration ? Number(duration) || null : null,
      year: year && year !== "0" ? Number(year) : null,
      track: track && track !== "0" ? Number(track) % 1000 : null, // MediaStore stores disc*1000 + track
    };
  }
  return result;
}

// Asks the phone to (re)index these paths, so its music player sees added
// files and forgets removed ones.
async function rescan(serial, canonicalPaths) {
  for (const p of canonicalPaths) await adb.rescanMediaFile(serial, p);
}

// Copies files and/or folders from this computer into a folder on the phone.
// onProgress({ done, total, name }) is called before each copy and at the end.
async function upload(serial, rel, localPaths, onProgress = () => {}) {
  rel = checkRel(rel);
  if (!Array.isArray(localPaths) || localPaths.length === 0) return { copied: 0, failed: [] };
  await adb.shell(serial, `mkdir -p ${shellQuote(devicePath(rel))}`);
  const failed = [];
  let copied = 0;
  const scan = [];
  for (let i = 0; i < localPaths.length; i++) {
    const local = localPaths[i];
    const name = path.basename(local);
    onProgress({ done: i, total: localPaths.length, name });
    try {
      checkName(name);
      const stat = fs.statSync(local);
      // A folder is pushed into this folder rather than to its own name:
      // pushing to the name of a folder that already exists would put a
      // second copy inside it instead of adding to it.
      await adb.pushFile(serial, local, stat.isDirectory() ? devicePath(rel) : devicePath(rel, name), { timeout: TRANSFER_TIMEOUT });
      copied++;
      if (stat.isDirectory()) scan.push(...localAudioFiles(local).map((p) => canonicalPath(rel, path.relative(path.dirname(local), p).split(path.sep).join("/"))));
      else if (isAudio(name)) scan.push(canonicalPath(rel, name));
    } catch (err) {
      console.error(`Failed to copy ${local} to the phone:`, err.message);
      failed.push(name);
    }
  }
  onProgress({ done: localPaths.length, total: localPaths.length, name: null });
  await rescan(serial, scan);
  return { copied, failed };
}

function localAudioFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...localAudioFiles(p));
    else if (isAudio(ent.name)) out.push(p);
  }
  return out;
}

async function createFolder(serial, rel, name) {
  rel = checkRel(rel);
  name = checkName(String(name || "").trim());
  const target = devicePath(rel, name);
  const out = await adb.shell(serial, `if [ -e ${shellQuote(target)} ]; then echo EXISTS; else mkdir -p ${shellQuote(target)} && echo OK; fi`, { allowFailure: true });
  if (out.includes("EXISTS")) throw new Error(`"${name}" already exists here.`);
  if (!out.includes("OK")) throw new Error(`Couldn't create "${name}".`);
}

async function rename(serial, rel, from, to) {
  rel = checkRel(rel);
  from = checkName(from);
  to = checkName(String(to || "").trim());
  if (from === to) return;
  const src = devicePath(rel, from);
  const dst = devicePath(rel, to);
  const before = await audioFilesUnder(serial, src);
  const out = await adb.shell(serial, `if [ -e ${shellQuote(dst)} ]; then echo EXISTS; else mv ${shellQuote(src)} ${shellQuote(dst)} && echo OK; fi`, { allowFailure: true });
  if (out.includes("EXISTS")) throw new Error(`"${to}" already exists here.`);
  if (!out.includes("OK")) throw new Error(`Couldn't rename "${from}".`);
  const after = before.map((p) => dst + p.slice(src.length));
  await rescan(serial, [...before, ...after].map(toCanonical));
}

// Deletes files and folders (with everything in them) from a folder.
async function remove(serial, rel, names) {
  rel = checkRel(rel);
  if (!Array.isArray(names) || names.length === 0) return;
  const targets = names.map((n) => devicePath(rel, checkName(n)));
  const audio = [];
  for (const t of targets) audio.push(...(await audioFilesUnder(serial, t)));
  await adb.shell(serial, `rm -rf -- ${targets.map(shellQuote).join(" ")}`);
  await rescan(serial, audio.map(toCanonical));
}

// Audio files at or under a device path (the path itself if it's a file).
async function audioFilesUnder(serial, target) {
  const out = await adb.shell(serial, `find ${shellQuote(target)} -type f 2>/dev/null`, { allowFailure: true });
  return out
    .replace(/\r/g, "")
    .split("\n")
    .filter((p) => p && isAudio(p));
}

function toCanonical(p) {
  return p.startsWith(MUSIC_ROOT) ? CANONICAL_ROOT + p.slice(MUSIC_ROOT.length) : p;
}

// Copies files and/or folders from the phone into a folder on this computer.
async function download(serial, rel, names, destDir, onProgress = () => {}) {
  rel = checkRel(rel);
  const failed = [];
  for (let i = 0; i < names.length; i++) {
    const name = checkName(names[i]);
    onProgress({ done: i, total: names.length, name });
    try {
      await adb.pullFile(serial, devicePath(rel, name), destDir, { preserveTimes: true, timeout: TRANSFER_TIMEOUT });
    } catch (err) {
      console.error(`Failed to copy ${name} from the phone:`, err.message);
      failed.push(name);
    }
  }
  onProgress({ done: names.length, total: names.length, name: null });
  return { copied: names.length - failed.length, failed };
}

// ---------- full tags + cover art, read from a local copy ----------

// Local copies are named by a hash of the device path, size and modified
// time, so a replaced file is fetched again.
async function fetchLocalCopy(serial, rel, name, cacheDir) {
  rel = checkRel(rel);
  name = checkName(name);
  const remote = devicePath(rel, name);
  const statOut = (await adb.shell(serial, `stat -c '%F|%s|%Y' ${shellQuote(remote)}`, { allowFailure: true })).trim();
  const m = /^([^|]+)\|(\d+)\|(\d+)$/.exec(statOut);
  if (!m || m[1] === "directory") throw new Error(`"${name}" isn't on the phone any more.`);
  const size = Number(m[2]);
  const mtimeMs = Number(m[3]) * 1000;
  const key = crypto.createHash("sha1").update(`${remote}|${size}|${mtimeMs}`).digest("hex").slice(0, 16);
  const dir = path.join(cacheDir, "music");
  fs.mkdirSync(dir, { recursive: true });
  const local = path.join(dir, key + (path.extname(name).toLowerCase() || ".bin"));
  if (!fs.existsSync(local) || fs.statSync(local).size !== size) {
    pruneCache(dir);
    const tmp = `${local}.part`;
    await adb.pullFile(serial, remote, tmp, { timeout: TRANSFER_TIMEOUT });
    fs.renameSync(tmp, local);
  }
  return { local, key, size, mtimeMs, dir };
}

// Keeps the cache of copied tracks to roughly the last 1 GB used.
const CACHE_LIMIT = 1024 * 1024 * 1024;
function pruneCache(dir) {
  try {
    const files = fs
      .readdirSync(dir)
      .map((f) => {
        const p = path.join(dir, f);
        const s = fs.statSync(p);
        return { p, size: s.size, atime: s.atimeMs };
      })
      .sort((a, b) => b.atime - a.atime);
    let total = 0;
    for (const f of files) {
      total += f.size;
      if (total > CACHE_LIMIT) fs.rmSync(f.p, { force: true });
    }
  } catch (_) {
    /* best effort */
  }
}

function runFfmpeg(args) {
  return new Promise((resolve) => {
    // ffmpeg with only an input exits with an error ("no output file"), but
    // has already printed everything we want about the input.
    execFile(ffmpegPath, args, { timeout: 30000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ err, stdout, stderr: stderr || "" }));
  });
}

// Parses the "Input #0" report ffmpeg prints for a file.
function parseFfmpegReport(text) {
  const lines = text.replace(/\r/g, "").split("\n");
  const tags = {};
  const streamTags = {};
  const info = {};
  let target = null; // which tag set the current "Metadata:" block feeds
  let lastKey = null;
  let inAudioStream = false;
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    const t = line.trim();
    if (/^Input #0/.test(t)) {
      const fm = /^Input #0, ([^,]+)/.exec(t);
      if (fm) info.container = fm[1];
      continue;
    }
    if (t === "Metadata:") {
      target = indent <= 2 ? tags : inAudioStream ? streamTags : null;
      lastKey = null;
      continue;
    }
    const d = /^Duration: (\d+):(\d+):([\d.]+)(?:, start: [^,]+)?, bitrate: (\d+) kb\/s/.exec(t);
    if (/^Duration:/.test(t)) {
      target = null;
      const dm = /^Duration: (\d+):(\d+):([\d.]+)/.exec(t);
      if (dm) info.durationSec = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
      if (d) info.bitrateKbps = Number(d[4]);
      continue;
    }
    const s = /^Stream #0:\d+.*?: (Audio|Video): (.*)$/.exec(t);
    if (s) {
      target = null;
      inAudioStream = s[1] === "Audio";
      if (s[1] === "Audio" && !info.codec) {
        const parts = s[2].split(", ");
        info.codec = parts[0].replace(/\s*\(.*?\)\s*/g, " ").trim();
        const hz = parts.find((p) => / Hz$/.test(p));
        if (hz) info.sampleRate = parseInt(hz, 10);
        if (parts[2]) info.channels = parts[2];
        const kbps = parts.find((p) => / kb\/s/.test(p));
        if (kbps && !info.bitrateKbps) info.bitrateKbps = parseInt(kbps, 10);
      }
      if (s[1] === "Video") info.hasCover = true;
      continue;
    }
    if (target) {
      const kv = /^([^:]+?)\s*: ?(.*)$/.exec(t);
      if (kv && kv[1]) {
        lastKey = kv[1].toLowerCase();
        target[lastKey] = target[lastKey] ? target[lastKey] : kv[2];
      } else if (lastKey && /^: ?/.test(t)) {
        target[lastKey] += `\n${t.replace(/^: ?/, "")}`;
      }
    }
  }
  return { tags: { ...streamTags, ...tags }, info };
}

const infoCache = new Map(); // key -> info

async function getTrackInfo(serial, rel, name, cacheDir) {
  const { local, key, size, mtimeMs, dir } = await fetchLocalCopy(serial, rel, name, cacheDir);
  if (infoCache.has(key)) return infoCache.get(key);

  const { stderr } = await runFfmpeg(["-hide_banner", "-i", local]);
  const { tags, info } = parseFfmpegReport(stderr);
  const pick = (...keys) => {
    for (const k of keys) if (tags[k] && String(tags[k]).trim()) return String(tags[k]).trim();
    return null;
  };

  let coverUrl = null;
  if (info.hasCover) {
    const cover = path.join(dir, `${key}.cover.jpg`);
    if (!fs.existsSync(cover)) await runFfmpeg(["-y", "-v", "error", "-i", local, "-an", "-map", "0:v:0", "-frames:v", "1", "-vf", "scale='min(600,iw)':-2", cover]);
    if (fs.existsSync(cover)) coverUrl = pathToFileURL(cover).href;
  }

  const result = {
    name,
    size,
    mtimeMs,
    title: pick("title"),
    artist: pick("artist"),
    albumArtist: pick("album_artist", "album artist", "albumartist"),
    album: pick("album"),
    genre: pick("genre"),
    year: pick("date", "year", "originaldate"),
    track: pick("track", "tracknumber"),
    disc: pick("disc", "discnumber"),
    composer: pick("composer"),
    // iTunes stores Sound Check (iTunNORM) volume data as a hex blob in a
    // comment frame; it's not a human comment, so drop it.
    comment: (() => {
      const c = pick("comment", "description");
      return c && /^(?:[0-9a-f]{8}\s*){4,}$/i.test(c) ? null : c;
    })(),
    durationSec: info.durationSec || null,
    bitrateKbps: info.bitrateKbps || null,
    codec: info.codec || null,
    sampleRate: info.sampleRate || null,
    channels: info.channels || null,
    format: info.container || null,
    coverUrl,
    url: pathToFileURL(local).href,
  };
  infoCache.set(key, result);
  return result;
}

module.exports = {
  MUSIC_ROOT,
  AUDIO_EXTENSIONS,
  listFolder,
  upload,
  createFolder,
  rename,
  remove,
  download,
  getTrackInfo,
  _parseFfmpegReport: parseFfmpegReport,
};
