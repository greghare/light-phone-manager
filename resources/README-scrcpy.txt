This app bundles the server part of scrcpy by Genymobile, which lets you
view and control your Light Phone's screen from this computer ("View &
control phone" button). It's fetched at build time by
scripts/fetch-scrcpy.js from the official releases at:

  https://github.com/Genymobile/scrcpy

scrcpy is Copyright (C) 2018 Genymobile and Copyright (C) 2018-2026 Romain
Vimont, and is licensed under the Apache License, Version 2.0. Its full
license text is included alongside the bundled server (LICENSE.txt).

The server (scrcpy-server) is unmodified. The app copies it to the phone
over adb, runs it there, and shows the screen it streams in the app's own
window, speaking scrcpy's protocol; scrcpy's desktop client isn't used.

If the bundled copy is missing (for example a source checkout that hasn't
run `npm run fetch-scrcpy` yet), set the LTM_SCRCPY_SERVER environment
variable to a scrcpy-server file, and LTM_SCRCPY_SERVER_VERSION to its
version if it isn't the one the app expects (src/main/scrcpyVersion.js).
