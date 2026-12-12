"use strict";

// Reads metadata out of backed-up gallery files for the lightbox's Details
// panel: when it was taken, dimensions, camera settings, location, and for
// videos duration/codecs/frame rate. Hand-rolled parsers (JPEG EXIF, PNG
// IHDR, MP4/QuickTime boxes) rather than a dependency — they only need to
// read a few well-known fields, and only ever touch the file headers (plus
// the `moov` box for videos), never decode image or video data.
//
// Every field is optional: anything a file doesn't have is just left out.

const fs = require("fs");
const path = require("path");

const cache = new Map(); // filePath -> { mtimeMs, size, info }

async function getMediaInfo(filePath) {
  const stat = await fs.promises.stat(filePath);
  const hit = cache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.info;

  const name = path.basename(filePath);
  const ext = path.extname(name).toLowerCase();
  const info = { name, size: stat.size, format: formatName(ext) };

  try {
    if (ext === ".jpg" || ext === ".jpeg") Object.assign(info, await readJpeg(filePath));
    else if (ext === ".png") Object.assign(info, await readPng(filePath));
    else if ([".mp4", ".mov", ".m4v", ".3gp"].includes(ext)) Object.assign(info, await readMp4(filePath, stat.size));
  } catch (err) {
    console.error(`Couldn't read metadata from ${name}:`, err.message);
  }

  // Best available "taken" date: the file's own metadata, else a date in its
  // name (Light Phone photos are img_<epoch ms>.jpg, screenshots and Zero
  // photos carry yyyyMMdd_HHmmss), else the file's modified time.
  if (!info.takenAt) {
    const fromName = dateFromFilename(name);
    if (fromName) Object.assign(info, { takenAt: fromName, takenAtSource: "filename" });
    else Object.assign(info, { takenAt: localIso(new Date(stat.mtimeMs)), takenAtSource: "file" });
  }

  cache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, info });
  return info;
}

function formatName(ext) {
  return (
    { ".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".gif": "GIF", ".webp": "WebP", ".heic": "HEIC", ".bmp": "BMP", ".mp4": "MP4", ".mov": "QuickTime (MOV)", ".m4v": "MP4", ".3gp": "3GP", ".mkv": "Matroska (MKV)", ".webm": "WebM" }[ext] ||
    ext.replace(".", "").toUpperCase()
  );
}

// Dates are passed around as wall-clock strings "YYYY-MM-DDTHH:MM:SS" (no
// zone) so a photo shows the time on the clock where it was taken, not
// shifted into this PC's timezone. `takenAtOffset` ("+02:00") rides along
// when the file records one.
function pad(n) {
  return String(n).padStart(2, "0");
}

function localIso(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function validDateParts(y, mo, d, h = 0, mi = 0, s = 0) {
  return y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && s <= 59;
}

function dateFromFilename(name) {
  // 20260720_112705, 20260827-004017, 20261003174208, 2026-08-29-18-01-04
  const m = name.match(/(\d{4})-?(\d{2})-?(\d{2})[-_ ]?(\d{2})-?(\d{2})-?(\d{2})/);
  if (m) {
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    if (validDateParts(y, mo, d, h, mi, s)) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  }
  // Unix epoch milliseconds (img_1780696927769.jpg) — this PC's local time.
  const ms = name.match(/(?:^|\D)(1[3-9]\d{11})(?:\D|$)/);
  if (ms) return localIso(new Date(Number(ms[1])));
  return null;
}

async function readHead(filePath, bytes) {
  const fh = await fs.promises.open(filePath, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

// ---------- PNG ----------

async function readPng(filePath) {
  const buf = await readHead(filePath, 32);
  if (buf.length < 24 || buf.toString("ascii", 12, 16) !== "IHDR") return {};
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// ---------- JPEG / EXIF ----------

const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

async function readJpeg(filePath) {
  // EXIF lives in an APP1 segment near the start (max 64 KB), and the
  // frame header with the pixel size follows the app segments.
  const buf = await readHead(filePath, 512 * 1024);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return {};
  const out = {};
  let exif = null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break; // end of image / start of scan
    const len = buf.readUInt16BE(i + 2);
    const seg = i + 4;
    if (marker === 0xe1 && !exif && buf.toString("ascii", seg, seg + 4) === "Exif") {
      exif = buf.subarray(seg + 6, Math.min(buf.length, i + 2 + len));
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && seg + 5 <= buf.length) {
      out.height = buf.readUInt16BE(seg + 1);
      out.width = buf.readUInt16BE(seg + 3);
    }
    i += 2 + len;
  }
  if (exif) Object.assign(out, parseExif(exif, out));
  return out;
}

function parseExif(tiff, base) {
  if (tiff.length < 8) return {};
  const le = tiff.toString("ascii", 0, 2) === "II";
  const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const s32 = (o) => (le ? tiff.readInt32LE(o) : tiff.readInt32BE(o));

  function readIfd(offset) {
    const tags = {};
    if (!offset || offset + 2 > tiff.length) return tags;
    const count = u16(offset);
    for (let n = 0; n < count; n++) {
      const e = offset + 2 + n * 12;
      if (e + 12 > tiff.length) break;
      const tag = u16(e);
      const type = u16(e + 2);
      const num = u32(e + 4);
      const size = TYPE_SIZES[type];
      if (!size) continue;
      const total = size * num;
      const at = total <= 4 ? e + 8 : u32(e + 8);
      if (at + total > tiff.length) continue;
      tags[tag] = readValue(type, num, at);
    }
    return tags;
  }

  function readValue(type, num, at) {
    if (type === 2) return tiff.toString("latin1", at, at + num).replace(/\0[\s\S]*$/, "").trim();
    const vals = [];
    for (let k = 0; k < Math.min(num, 16); k++) {
      if (type === 1 || type === 7) vals.push(tiff[at + k]);
      else if (type === 3) vals.push(u16(at + k * 2));
      else if (type === 4) vals.push(u32(at + k * 4));
      else if (type === 9) vals.push(s32(at + k * 4));
      else if (type === 5) vals.push(u32(at + k * 8 + 4) ? u32(at + k * 8) / u32(at + k * 8 + 4) : 0);
      else if (type === 10) vals.push(s32(at + k * 8 + 4) ? s32(at + k * 8) / s32(at + k * 8 + 4) : 0);
    }
    return num === 1 ? vals[0] : vals;
  }

  const ifd0 = readIfd(u32(4));
  const ex = readIfd(ifd0[0x8769]);
  const gps = readIfd(ifd0[0x8825]);
  const out = {};

  const exifDate = ex[0x9003] || ex[0x9004] || ifd0[0x0132];
  const dm = typeof exifDate === "string" && exifDate.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (dm && validDateParts(...dm.slice(1).map(Number))) {
    out.takenAt = `${dm[1]}-${dm[2]}-${dm[3]}T${dm[4]}:${dm[5]}:${dm[6]}`;
    out.takenAtSource = "exif";
    const offset = ex[0x9011] || ex[0x9010];
    if (offset === "-00:00") {
      // "-00:00" means the time is UTC and the local offset is unknown — the
      // Light Phone's camera writes this. Show it in this PC's local time.
      const [y, mo, d, h, mi, s] = dm.slice(1).map(Number);
      out.takenAt = localIso(new Date(Date.UTC(y, mo - 1, d, h, mi, s)));
    } else if (typeof offset === "string" && /^[+-]\d{2}:\d{2}$/.test(offset)) {
      out.takenAtOffset = offset;
    }
  }

  const make = str(ifd0[0x010f]);
  let model = str(ifd0[0x0110]);
  if (make && model && model.toLowerCase().startsWith(make.toLowerCase())) model = model.slice(make.length).trim();
  if (make || model) out.camera = [make, model].filter(Boolean).join(" ");
  if (str(ex[0xa434])) out.lens = str(ex[0xa434]);
  if (str(ifd0[0x0131])) out.software = str(ifd0[0x0131]);

  if (num(ex[0x829a])) out.exposureTime = ex[0x829a];
  if (num(ex[0x829d])) out.fNumber = ex[0x829d];
  const iso = Array.isArray(ex[0x8827]) ? ex[0x8827][0] : ex[0x8827];
  if (num(iso)) out.iso = iso;
  if (num(ex[0x920a])) out.focalLength = ex[0x920a];
  if (num(ex[0xa405])) out.focalLength35 = ex[0xa405];
  if (typeof ex[0x9209] === "number") out.flash = (ex[0x9209] & 1) === 1;
  if (num(ifd0[0x0112])) out.orientation = ifd0[0x0112];

  // The JPEG frame header is the real pixel size; EXIF's own copy is only a
  // fallback (it's sometimes stale after an edit).
  if (!base.width && num(ex[0xa002]) && num(ex[0xa003])) {
    out.width = ex[0xa002];
    out.height = ex[0xa003];
  }
  // Orientations 5–8 are rotated 90°: show the size the way the photo is viewed.
  const w = out.width || base.width;
  const h = out.height || base.height;
  if (w && h && out.orientation >= 5 && out.orientation <= 8) {
    out.width = h;
    out.height = w;
  }

  const lat = gpsCoord(gps[2], gps[1]);
  const lon = gpsCoord(gps[4], gps[3]);
  if (lat !== null && lon !== null && !(lat === 0 && lon === 0)) {
    out.location = { lat, lon };
    if (num(gps[6])) out.location.altitude = gps[5] === 1 ? -gps[6] : gps[6];
  }
  return out;
}

function str(v) {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function num(v) {
  return typeof v === "number" && isFinite(v) && v > 0;
}

function gpsCoord(dms, ref) {
  if (!Array.isArray(dms) || dms.length < 3 || dms.some((v) => typeof v !== "number" || !isFinite(v))) return null;
  const deg = dms[0] + dms[1] / 60 + dms[2] / 3600;
  return ref === "S" || ref === "W" ? -deg : deg;
}

// ---------- MP4 / QuickTime ----------

const MP4_EPOCH_OFFSET = 2082844800; // seconds from 1904-01-01 to 1970-01-01
const MAX_MOOV = 64 * 1024 * 1024;

const CODECS = {
  avc1: "H.264", avc3: "H.264", hvc1: "H.265 (HEVC)", hev1: "H.265 (HEVC)", av01: "AV1", vp09: "VP9", vp08: "VP8",
  mp4v: "MPEG-4", s263: "H.263", jpeg: "Motion JPEG", "mp4a": "AAC", samr: "AMR-NB", sawb: "AMR-WB", Opus: "Opus",
  opus: "Opus", "ac-3": "AC-3", "ec-3": "E-AC-3", lpcm: "PCM", sowt: "PCM", twos: "PCM", alac: "ALAC", ".mp3": "MP3",
};

// Finds the top-level `moov` box (which may sit after gigabytes of media
// data) by hopping box headers, then reads just that box.
async function readMp4(filePath, fileSize) {
  const fh = await fs.promises.open(filePath, "r");
  try {
    const hdr = Buffer.alloc(16);
    let pos = 0;
    while (pos + 8 <= fileSize) {
      await fh.read(hdr, 0, 16, pos);
      let size = hdr.readUInt32BE(0);
      const type = hdr.toString("latin1", 4, 8);
      let headerLen = 8;
      if (size === 1) {
        size = Number(hdr.readBigUInt64BE(8));
        headerLen = 16;
      } else if (size === 0) {
        size = fileSize - pos;
      }
      if (size < headerLen) break;
      if (type === "moov") {
        const len = Math.min(size - headerLen, MAX_MOOV);
        const moov = Buffer.alloc(len);
        await fh.read(moov, 0, len, pos + headerLen);
        return parseMoov(moov, fileSize);
      }
      pos += size;
    }
    return {};
  } finally {
    await fh.close();
  }
}

// Iterates the child boxes of `buf`, calling fn(type, body).
function eachBox(buf, fn) {
  let i = 0;
  while (i + 8 <= buf.length) {
    let size = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    let headerLen = 8;
    if (size === 1 && i + 16 <= buf.length) {
      size = Number(buf.readBigUInt64BE(i + 8));
      headerLen = 16;
    } else if (size === 0) {
      size = buf.length - i;
    }
    if (size < headerLen || i + size > buf.length) break;
    fn(type, buf.subarray(i + headerLen, i + size));
    i += size;
  }
}

function child(buf, type) {
  let found = null;
  eachBox(buf, (t, body) => {
    if (!found && t === type) found = body;
  });
  return found;
}

function parseMoov(moov, fileSize) {
  const out = {};
  const mvhd = child(moov, "mvhd");
  if (mvhd) {
    const v1 = mvhd[0] === 1;
    const created = v1 ? Number(mvhd.readBigUInt64BE(4)) : mvhd.readUInt32BE(4);
    const timescale = v1 ? mvhd.readUInt32BE(20) : mvhd.readUInt32BE(12);
    const duration = v1 ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16);
    if (timescale) out.durationSec = duration / timescale;
    // Stored in UTC (Android writes it at the end of recording); shown in
    // this PC's local time.
    if (created > MP4_EPOCH_OFFSET) {
      out.takenAt = localIso(new Date((created - MP4_EPOCH_OFFSET) * 1000));
      out.takenAtSource = "video";
    }
  }
  if (out.durationSec > 0) out.bitrate = Math.round((fileSize * 8) / out.durationSec);

  eachBox(moov, (type, trak) => {
    if (type !== "trak") return;
    const mdia = child(trak, "mdia");
    const hdlr = mdia && child(mdia, "hdlr");
    const handler = hdlr ? hdlr.toString("latin1", 8, 12) : "";
    const mdhd = mdia && child(mdia, "mdhd");
    const stbl = mdia && child(child(mdia, "minf") || Buffer.alloc(0), "stbl");
    const stsd = stbl && child(stbl, "stsd");
    const codec = stsd && stsd.length >= 16 ? stsd.toString("latin1", 12, 16) : null;
    let timescale = 0;
    let duration = 0;
    if (mdhd) {
      const v1 = mdhd[0] === 1;
      timescale = v1 ? mdhd.readUInt32BE(20) : mdhd.readUInt32BE(12);
      duration = v1 ? Number(mdhd.readBigUInt64BE(24)) : mdhd.readUInt32BE(16);
    }

    if (handler === "vide" && !out.videoCodec) {
      if (codec) out.videoCodec = CODECS[codec] || codec.trim();
      const tkhd = child(trak, "tkhd");
      if (tkhd && tkhd.length >= 84) {
        const end = tkhd.length;
        let w = Math.round(tkhd.readUInt32BE(end - 8) / 65536);
        let h = Math.round(tkhd.readUInt32BE(end - 4) / 65536);
        // Rotation from the display matrix (a, b at its start): phones record
        // portrait video as landscape frames plus a 90° rotation.
        const m = end - 8 - 36;
        const a = tkhd.readInt32BE(m) / 65536;
        const b = tkhd.readInt32BE(m + 4) / 65536;
        const rotation = (Math.round((Math.atan2(b, a) * 180) / Math.PI) + 360) % 360;
        if (rotation === 90 || rotation === 270) [w, h] = [h, w];
        if (w && h) {
          out.width = w;
          out.height = h;
        }
      }
      const stts = stbl && child(stbl, "stts");
      if (stts && timescale && duration) {
        let samples = 0;
        const entries = stts.readUInt32BE(4);
        for (let k = 0; k < entries && 8 + k * 8 + 8 <= stts.length; k++) samples += stts.readUInt32BE(8 + k * 8);
        if (samples > 1) out.frameRate = Math.round(((samples * timescale) / duration) * 100) / 100;
      }
    } else if (handler === "soun" && !out.audioCodec) {
      if (codec) out.audioCodec = CODECS[codec] || codec.trim();
      if (timescale >= 8000) out.audioSampleRate = timescale;
    }
  });

  // Location: ©xyz in udta (Android, older QuickTime), or the
  // com.apple.quicktime.location.ISO6709 key in meta/keys + ilst.
  const udta = child(moov, "udta");
  const xyz = udta && child(udta, "©xyz");
  let iso6709 = xyz && xyz.length > 4 ? xyz.toString("utf8", 4, 4 + xyz.readUInt16BE(0)) : null;
  if (!iso6709) iso6709 = quicktimeMetaValue(moov, "com.apple.quicktime.location.ISO6709");
  const loc = iso6709 && iso6709.match(/([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/);
  if (loc) {
    const lat = parseFloat(loc[1]);
    const lon = parseFloat(loc[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)) {
      out.location = { lat, lon };
      if (loc[3]) out.location.altitude = parseFloat(loc[3]);
    }
  }
  const qtDate = quicktimeMetaValue(moov, "com.apple.quicktime.creationdate");
  const qm = qtDate && qtDate.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-]\d{2}:?\d{2}|Z)?/);
  if (qm) {
    out.takenAt = `${qm[1]}-${qm[2]}-${qm[3]}T${qm[4]}:${qm[5]}:${qm[6]}`;
    out.takenAtSource = "video";
    if (qm[7] && qm[7] !== "Z") out.takenAtOffset = qm[7].includes(":") ? qm[7] : `${qm[7].slice(0, 3)}:${qm[7].slice(3)}`;
  }
  return out;
}

// Reads a string value from QuickTime's moov/meta (keys + ilst) metadata.
function quicktimeMetaValue(moov, wantedKey) {
  const meta = child(moov, "meta");
  if (!meta) return null;
  const keys = child(meta, "keys");
  const ilst = child(meta, "ilst");
  if (!keys || !ilst || keys.length < 8) return null;
  const names = [];
  let i = 8;
  const count = keys.readUInt32BE(4);
  for (let k = 0; k < count && i + 8 <= keys.length; k++) {
    const size = keys.readUInt32BE(i);
    if (size < 8) break;
    names.push(keys.toString("utf8", i + 8, i + size));
    i += size;
  }
  const index = names.indexOf(wantedKey) + 1; // ilst items are keyed by 1-based index
  if (!index) return null;
  let value = null;
  eachBox(ilst, (_t, item) => {
    if (value !== null) return;
    // The item's type field is its key index (a big-endian number, not text).
    const idx = ilst.readUInt32BE(item.byteOffset - ilst.byteOffset - 4);
    if (idx !== index) return;
    const data = child(item, "data");
    if (data && data.length > 8) value = data.toString("utf8", 8);
  });
  return value;
}

module.exports = { getMediaInfo, dateFromFilename };
