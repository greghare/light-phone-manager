# Light Phone Manager

A cross-platform desktop tool (Electron) for managing sideloaded tools on your
[Light Phone 3](https://www.thelightphone.com/) and providing automatic media backups. 
Track community tool repos on GitHub, install and update them over USB with one click, or drag-and-drop an
`.apk` file directly onto the tool. `adb` (Android Debug Bridge) is bundled in
— no separate Android SDK install required.

<img width="1586" height="1025" alt="Screenshot 2026-07-29 003741" src="https://github.com/user-attachments/assets/b43b6671-34c3-4b28-93cc-5ddcab61a522" />

<img width="1512" height="973" alt="Screenshot 2026-07-29 004101" src="https://github.com/user-attachments/assets/5a82db65-c9e7-4b36-88bf-333f5e3d7c0e" />

## Features

- **Track GitHub repos** — paste a `github.com/author/tool` URL and the tool
  reads its GitHub Releases, figures out the Android package name/version by
  parsing the APK itself (no `aapt`/Android SDK needed), and shows install
  status.
- **Install / update / uninstall** over USB via bundled `adb`, with live
  command output. Uninstalling asks for confirmation first, since it can't be
  undone.
- **Update all** installed tools that have a newer release in one click.
- **Drag-and-drop** an `.apk` anywhere on the window (or use "Install APK
  file…") to sideload it — automatically matched against a tracked repo if
  the package ID matches, otherwise added as a standalone sideloaded tool.
- Live device status (connected/unauthorized/model/Android version/free
  storage), polled automatically — no manual "connect" step.
- **View & control your phone's screen** from your computer with the phone
  button in the title bar, powered by
  [scrcpy](https://github.com/Genymobile/scrcpy) by Genymobile (Apache 2.0).
- Tools already on the phone (sideloaded before you started using this tool)
  are auto-discovered and listed under the "On Device" category.
- **Media** — Photos, Screenshots, Zero, and Videos galleries, with automatic
  backup to a folder you choose on your PC every time the phone is connected.
  See [Media backup](DEVELOPER.md#media-backup) in the developer README.
- **Music** — browse the phone's Music folder and its subfolders (including
  ones apps like Amp keep their music in), see each track's title, artist,
  album, length, cover art and other details, play it, copy music or whole
  album folders to the phone (or drag them in), and rename, delete or save
  files back to your computer.
- **Notes** — browse, create, edit, and delete notes on your Light Account,
  synced the same way the official Light tools do. Audio notes are listed but
  can't yet be played or edited from here.
- **Podcasts** — browse the podcasts you follow on your Light Account, search
  for new ones (via Apple's Search API) or add one directly by its RSS feed
  URL, and remove ones you no longer want.

## Linking into the app (`lpm://`)

Once installed, Light Phone Manager registers itself as the handler for
`lpm://` links, so a web page (a tool's own site, a GitHub README, a
directory like a Marketplace listing) can link straight into an action
instead of sending someone to copy a URL in by hand. Clicking one brings the
app to the front and runs it immediately:

| Link | What it does |
| --- | --- |
| `lpm://add-repo?url=<github repo URL>` | Tracks the repo, same as "+ Add Repo". |
| `lpm://install-repo?url=<github repo URL>` | Tracks the repo, then installs its latest release (needs a Light Phone 3 connected over USB). |
| `lpm://add-podcast?url=<RSS feed URL>` | Follows the podcast on your Light Account, same as Add Podcast → RSS Feed. |

`url` should be percent-encoded, e.g.:

```html
<a href="lpm://install-repo?url=https%3A%2F%2Fgithub.com%2Fauthor%2Ftool">
  Install with Light Phone Manager
</a>
```

## Requirements

- A Light Phone 3 (or any Android device) with **USB debugging** enabled
  under Settings → Developer options, connected via USB, with the "Allow USB
  debugging" prompt accepted on the device.

## Installation

Download the latest build for your platform from the
[GitHub Releases page](https://github.com/greghare/light-phone-manager/releases/latest).

- **Windows** — download the `.exe` installer and run it.
- **macOS** — download the `.dmg`, open it, and drag Light Phone Manager into
  Applications. The app is ad-hoc signed, not Developer ID signed or
  notarized. Ad-hoc signing does not make the app trusted by Gatekeeper or
  guarantee it will open without user action. If macOS blocks it, use
  **System Settings → Privacy & Security → Open Anyway**, if available,
  only if you trust the download. As an alternative user-action workaround
  for a quarantined app you trust, remove only its quarantine attribute
  from Terminal after installing:
  ```sh
  xattr -dr com.apple.quarantine "/Applications/Light Phone Manager.app"
  ```
  This does not notarize the app or guarantee that all macOS warnings disappear.
- **Linux** — download either the `.AppImage` (make it executable with
  `chmod +x`, then run it directly) or the `.deb` (install with
  `sudo dpkg -i <file>.deb` or your distro's package installer).

- **NixOS** — a Nix flake is available: `github:greghare/light-phone-manager/`

## Developer guide

For building/running from source, the project layout, media backup details,
GitHub API rate limits, and known limitations, see the
[Developer README](DEVELOPER.md).
