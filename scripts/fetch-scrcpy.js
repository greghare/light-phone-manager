#!/usr/bin/env node
// Downloads the server half of scrcpy (github.com/Genymobile/scrcpy) into
// resources/scrcpy/ so it can be bundled into the app via electron-builder's
// extraResources. It's what streams the phone's screen for "View & control
// phone" — see src/main/scrcpy.js and resources/README-scrcpy.txt.
//
//   node scripts/fetch-scrcpy.js
//
// Only the server (which runs on the phone, so it's the same file for every
// platform) and scrcpy's license are fetched; the app shows the stream in
// its own window rather than using scrcpy's desktop client.
//
// The version is pinned (src/main/scrcpyVersion.js — the server only runs
// if told its exact version) and every download is checked against a known
// SHA-256 (the server's from the release's SHA256SUMS.txt). To upgrade:
// bump the version there, update both hashes below, and delete
// resources/scrcpy/ to refetch.
"use strict";

const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");

const VERSION = require("../src/main/scrcpyVersion");
const DEST_DIR = path.join(__dirname, "..", "resources", "scrcpy");

const FILES = [
  {
    url: `https://github.com/Genymobile/scrcpy/releases/download/v${VERSION}/scrcpy-server-v${VERSION}`,
    name: "scrcpy-server",
    sha256: "764eb6f79811d5211fe9df341120882ba9994c7a61b897d7bf3fb662e53bc536",
  },
  {
    url: `https://raw.githubusercontent.com/Genymobile/scrcpy/v${VERSION}/LICENSE`,
    name: "LICENSE.txt",
    sha256: "01c12035bf35af37241298dc7ad538eb2a07e5c940437bc6876feeaa9d1951d0",
  },
];

function download(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error("Too many redirects: " + url));
    https
      .get(url, { headers: { "User-Agent": "light-phone-manager-build" } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve(download(res.headers.location, redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Failed to download ${url}: HTTP ${res.statusCode}`));
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
      })
      .on("error", reject);
  });
}

async function main() {
  const marker = path.join(DEST_DIR, ".version");
  if (fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === VERSION && FILES.every((f) => fs.existsSync(path.join(DEST_DIR, f.name)))) {
    console.log(`[scrcpy] server ${VERSION} already present, skipping (delete ${DEST_DIR} to refetch)`);
    return;
  }
  // Earlier versions of this script bundled the whole desktop client per
  // platform, in subfolders; start clean.
  fs.rmSync(DEST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DEST_DIR, { recursive: true });
  for (const f of FILES) {
    console.log(`[scrcpy] downloading ${f.url}`);
    const data = await download(f.url);
    const actual = crypto.createHash("sha256").update(data).digest("hex");
    if (actual !== f.sha256) throw new Error(`Checksum mismatch for ${f.name}: expected ${f.sha256}, got ${actual}`);
    fs.writeFileSync(path.join(DEST_DIR, f.name), data);
  }
  fs.writeFileSync(marker, `${VERSION}\n`);
  console.log(`[scrcpy] done -> ${DEST_DIR}`);
}

main().catch((err) => {
  console.error(`[scrcpy] FAILED — ${err.message}`);
  process.exit(1);
});
