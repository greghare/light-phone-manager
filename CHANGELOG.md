# Changelog

## 2.0.0

Changes since 1.2.0.

### New features

- **Contacts management.** View, add, edit and delete the contacts on your Light Phone, and import or export them as a file.
- **In-app updates.** Light Phone Manager can now check GitHub for a new release when it starts and offer to download and install it. You can turn this off, check manually, or skip a particular version under **Settings → Light Phone Manager**.
- **Default launcher picker.** See every home-screen app installed on the phone and choose which one is the default. The phone switches to it right away.
- **Split-APK bundles.** You can now install `.apkm`, `.xapk` and `.apks` files as well as plain `.apk` files. Only the parts that match your phone's processor and screen are installed.
- **View and control your phone's screen.** Click the new phone button next to **Reboot Phone** to open a window showing your Light Phone's screen, which you can control with your mouse and keyboard. The window is styled like the rest of Light Phone Manager: click to tap, drag to swipe, scroll with the mouse wheel, type with your keyboard (Ctrl+V / ⌘V pastes), and right-click to go back. Buttons beside the screen give you **Back**, **Home**, **Recent apps**, **Volume up/down**, **Notifications** and **Power** (screen on/off); hover over a button to see its keyboard shortcut. The phone's sound stays on the phone, so the volume buttons control its speaker. Click the phone button again, or ✕, to close it. Powered by [scrcpy](https://github.com/Genymobile/scrcpy) by Genymobile, whose server is now bundled with the app (Apache License 2.0); see **Settings → About**.
- **Music.** A new **Music** screen under Media shows what's in your Light Phone's Music folder, including subfolders such as the one Amp keeps its music in. You can see each track's title, artist, album, length and size; open a track to see its cover art and full details (genre, year, track number, format, bitrate and more) and play it. Copy music or whole album folders to the phone with the upload buttons or by dragging them onto the list. Create folders, and rename, delete or save files and folders to your computer.
- **Reboot Phone button** in the device header.
- **Refresh button** to reload the connected device's information.
- **Photo and video details.** Click the ⓘ button (or press **I**) while viewing a photo or video to see when it was taken, its dimensions and file size, the camera and its settings (aperture, shutter speed, ISO, focal length, flash), the location if one was recorded, and for videos the length, frame rate and codecs. **Show in Folder** opens the file's location.
- **Markdown in Marketplace listings.** App descriptions in the Marketplace now show headings, lists, links and code properly instead of raw text.

### ⚠️ Experimental: ADB terminal (advanced users only)

> [!CAUTION]
> **This feature has only been minimally tested. Use it with extreme caution.**
>
> The ADB terminal sends commands **directly to your Light Phone** with no safety checks and no undo. The wrong command can delete your data, break apps or system settings, or **permanently brick your phone**. Light Phone Manager can't reverse anything done in the terminal.
>
> Only use it if you're an experienced Android/ADB user and know exactly what every command you run will do. If you're not sure, don't use it.

A hidden terminal window for running your own ADB commands on the connected Light Phone. Open it with **Ctrl+Shift+A** or **Ctrl+`** (**Cmd+Shift+A** / **Cmd+`** on macOS). Before it can be used, you must read a warning and confirm that you understand the risks; this happens every time it's opened.

- Commands always run on the connected Light Phone. Type them without the leading `adb` or a `-s` device flag.
- Type `shell` for an interactive shell on the phone. Type `exit` or press Ctrl+D to leave it.
- Ctrl+C or the **Stop** button stops a running command.
- Every command you run is saved in a history panel. Click an entry, or use ↑/↓, to reuse it.
- Known limitations: full-screen programs such as `top` or `vi` won't display correctly, and Ctrl+C ends the whole interactive shell session rather than just the current command.

### Improvements

- **Redesigned Settings screen**, with three tabs: *Light Phone* (the phone's own settings), *Light Phone Manager* (Light account sign-in and updates) and *About*.
- **Light CLI updated from 0.3.3 to 0.6.0.** This version adds contacts support. Actions that change data on your phone now confirm through the app's own dialogs instead of a hidden command-line prompt.
- **macOS:** builds are now ad-hoc signed, and the install instructions explain how to open the app if macOS blocks it.

### Fixes

- **Photos appear in the gallery while a backup is running.** Before, a large first backup showed nothing until every file had been copied, and thumbnails weren't made until all photos *and* videos were done, which could take many minutes. Files and thumbnails now appear as they're copied, and the gallery header shows progress ("Backing up photos… 120 of 528").
- **Backed-up photos and videos now keep the date they were taken.** Previously each copy was dated when it was backed up, so the gallery sorted by backup time, as did your computer's file browser. This only affects new backups; files already backed up keep their old dates.

- **macOS:** the system's red/yellow/green window buttons no longer appear on top of the app's title bar. The app's own minimize, maximize and close buttons are now used on every platform.
- **macOS:** reopening the window from the Dock after closing it now detects the phone being connected or disconnected again.

- **Windows:** upgrading over an existing install no longer fails with *"Failed to uninstall old application files…: 2"*. The bundled Python was writing cache files whose paths were too long for the uninstaller to remove. The app no longer creates these files, and the installer removes any left by older versions before upgrading.

### Packaging

- **Nix:** added a Nix flake for NixOS and Nixpkgs users. It pins the Light CLI and Light Phone Manager versions.
