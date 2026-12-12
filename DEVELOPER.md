# Developer README

This covers building and running Light Phone Manager from source. For
end-user installation, see the [main README](README.md).

## Requirements

- Node.js 18+ and npm.
- A Light Phone 3 (or any Android device) with **USB debugging** enabled
  under Settings → Developer options, connected via USB, with the "Allow USB
  debugging" prompt accepted on the device.

## Media backup

The sidebar's "Media" section has four galleries: Photos, Screenshots, Zero
(that tool's own saved images), and Videos. Choose a backup folder from any of
them and it works like a simple Windows Photos/Google Backup equivalent:
every time the phone is connected, any file not already backed up gets
copied over automatically (safe to leave the tool running — nothing is ever
deleted or re-copied), organized into a matching subfolder (`Photos/`,
`Screenshots/`, `Zero/`, `Videos/`) inside the one backup folder you picked.
Each gallery shows its local, backed-up copies.

This doesn't use Windows' `This PC\<device>\Internal shared storage\...`
MTP path directly — MTP-mounted storage isn't a real filesystem path Node
can read, and it's Windows-only anyway. Instead the tool reads these paths on
the device over the same `adb` connection used for everything else ("Internal
shared storage" is `/sdcard` internally, on any platform):

| Gallery     | Device path                    | Override env var        |
| ----------- | ------------------------------- | ------------------------ |
| Photos      | `/sdcard/Pictures/Light`        | `LTM_PHOTOS_PATH`         |
| Screenshots | `/sdcard/Pictures/Screenshots`  | `LTM_SCREENSHOTS_PATH`    |
| Zero        | `/sdcard/Pictures/Zero`         | `LTM_ZERO_PATH`           |
| Videos      | `/sdcard/Pictures/Movies`       | `LTM_VIDEOS_PATH`         |

If any of these are wrong for your phone, set the matching environment
variable before launching.

The Photos/Screenshots/Zero grids only ever load small cached thumbnails
(built with Electron's built-in image decoder, resized to a max of 480px),
never the full-resolution originals — those are only decoded full-size when
you open one in the lightbox. Thumbnails are generated in the background and
cached in a `.thumbnails` subfolder inside each gallery's backup folder, so a
tile may briefly appear empty right after a big first-time backup (or the
first run after pointing the tool at an existing folder of photos) while its
thumbnail is still being built; it fills in on its own within a few seconds,
and every run after that is instant. The Videos grid shows each clip's own
first frame directly (no separate thumbnail file) with its duration
overlaid, and clicking one plays it right in the tool (with the same
prev/next controls as the photo lightbox).

### Music

The Music screen (`src/main/music.js`) works on `/sdcard/Music` directly
over adb — override it with `LTM_MUSIC_PATH`. Nothing is backed up; every
change is made on the phone. Folder listings get title/artist/album/length
from Android's media index (`content query` on MediaStore), which needs no
download but only covers files the phone has indexed. Opening a track copies
it into the app's cache folder (pruned to about 1 GB) and reads its full tags
and cover art with the bundled ffmpeg; that copy is also what plays. After
adding, renaming or deleting files the app asks the phone's media scanner to
re-index them, so the phone's own players pick up the change.

## Getting started

```sh
npm install
npm run fetch-platform-tools   # downloads adb into resources/platform-tools/
npm run fetch-light-cli        # downloads the Light CLI + a portable Python (needs Python 3 on PATH)
npm run fetch-scrcpy           # downloads scrcpy's server into resources/scrcpy/
npm start
```

`npm install` doesn't fetch any of these — they're binaries, not npm
packages — so a fresh checkout needs these three commands before
`npm start`. Each only needs to run once (or after clearing its folder
under `resources/`).

- `fetch-platform-tools` pulls the official Google Android SDK Platform
  Tools zip and keeps just the `adb` binary (see
  `scripts/fetch-platform-tools.js`). If it's skipped, the app falls back to
  an `adb` on your system `PATH`, or the `LTM_ADB_PATH` environment variable.
- `fetch-light-cli` bundles garado/light (see
  `resources/README-light-cli.txt`). If it's skipped, set `LTM_LIGHT_PATH`
  or put `light` on your `PATH`.
- `fetch-scrcpy` downloads the server half of a pinned, checksum-verified
  [scrcpy](https://github.com/Genymobile/scrcpy) release, used by the "View &
  control phone" button (see `resources/README-scrcpy.txt`). The app shows
  the phone's screen in its own window, so scrcpy's desktop client isn't
  needed. If it's skipped, point `LTM_SCRCPY_SERVER` at a `scrcpy-server`
  file (and `LTM_SCRCPY_SERVER_VERSION` at its version, if it isn't the one
  in `src/main/scrcpyVersion.js`).

## Building installers

```sh
npm run dist:win     # NSIS installer for Windows
npm run dist:mac     # dmg for macOS
npm run dist:linux   # AppImage for Linux
npm run dist         # build for the current host platform
```

The `dist:*` scripts (and `predist`) automatically run the three fetch
scripts first, so the right `adb`, Light CLI and scrcpy server get bundled
before packaging. Each installer only bundles the binaries for its own OS
(scrcpy's server runs on the phone, so it's the same file for every OS).

Note: like most Electron tooling, cross-compiling (e.g. building the macOS
dmg from Windows) isn't supported by electron-builder — build each target on
its own OS, or use a CI matrix.

## How data is stored

Tracked repos and cached downloaded APKs live in your OS's app data folder
(Electron's `userData` — e.g. `%APPDATA%/Light Phone Manager` on
Windows, `~/Library/Application Support/Light Phone Manager` on macOS,
`~/.config/Light Phone Manager` on Linux). Nothing is sent anywhere
except direct requests to `api.github.com` and `github.com` (release
downloads) for the repos you add.

## GitHub API rate limits

Unauthenticated requests to the GitHub API are limited to 60/hour per IP,
which is normally plenty for a personal set of tracked repos. If you hit the
limit, set a `GITHUB_TOKEN` environment variable (a plain
[personal access token](https://github.com/settings/tokens), no scopes
needed for public repos) before launching the tool to raise it to 5,000/hour.

## Project layout

```
src/main/       Electron main process — adb wrapper, GitHub client, APK
                manifest parser, local JSON store, IPC handlers
src/main/preload.js   Narrow contextBridge API exposed to the renderer
src/renderer/   UI (vanilla HTML/CSS/JS, no framework/bundler)
scripts/        Build-time platform-tools fetcher
resources/      Bundled adb binaries land here (gitignored, fetched on demand)
```

## Known limitations

- Only one connected Android device is supported at a time; if multiple are
  plugged in, unplug the extras.
- A release's APK asset is picked automatically (the first non-"debug" named
  `.apk` in that GitHub release) — if a repo publishes multiple APKs per
  release (e.g. per-ABI splits) with no clearer naming, the wrong one might
  be picked.
- Reinstalling a sideloaded (drag-and-dropped) tool after uninstalling it
  requires dragging the `.apk` file in again — its file isn't kept around
  after install.
