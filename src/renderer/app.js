"use strict";

/* ---------- tiny helpers ---------- */

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

// Renders a small, safe subset of Markdown (headers, bold/italic, inline
// code, fenced code blocks, links, lists, blockquotes) to HTML. The
// Marketplace's "content" field comes from a third-party feed
// (awesome-light.garado.dev — see marketplace.js), so the raw text is
// escaped with esc() FIRST and all HTML below is built only from that
// escaped text — none of the markdown syntax characters esc() touches
// (*, _, #, [, ], etc.), so it's still safe to pattern-match on afterwards,
// but any literal "<script>" etc. in the source is inert entities by the
// time it gets here.
function renderMarkdownInline(escapedText) {
  let s = escapedText;
  s = s.replace(
    /`([^`]+)`/g,
    '<code style="background:rgba(255,255,255,0.08);border-radius:4px;padding:1px 5px;font-family:ui-monospace,monospace;font-size:0.9em">$1</code>'
  );
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/(^|[^\w])_([^_]+)_(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, text, url) => {
    // Only allow http(s)/mailto links — anything else (e.g. "javascript:",
    // which survives esc() as literal text since ":" isn't escaped) renders
    // as plain text instead of a clickable link.
    if (!/^(https?:|mailto:)/i.test(url)) return text;
    return `<span data-action="openRepoUrl" data-url="${url}" style="color:#fff;cursor:pointer;text-decoration:underline">${text}</span>`;
  });
  return s;
}

function renderMarkdown(md) {
  if (!md) return "";
  const lines = esc(md).replace(/\r\n?/g, "\n").split("\n");
  let html = "";
  let listType = null; // "ul" | "ol" | null
  let paragraphLines = [];

  const flushParagraph = () => {
    if (paragraphLines.length) {
      html += `<p style="margin:0 0 12px">${renderMarkdownInline(paragraphLines.join("<br>"))}</p>`;
      paragraphLines = [];
    }
  };
  const closeList = () => {
    if (listType) {
      html += `</${listType}>`;
      listType = null;
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      flushParagraph();
      closeList();
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip the closing fence (or run off the end if it's unterminated)
      html += `<pre style="background:rgba(255,255,255,0.06);border-radius:8px;padding:12px 14px;overflow-x:auto;margin:0 0 12px"><code style="font-family:ui-monospace,monospace;font-size:13px;color:rgba(255,255,255,0.8)">${codeLines.join(
        "\n"
      )}</code></pre>`;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      const size = { 1: 22, 2: 19, 3: 17, 4: 15, 5: 14, 6: 14 }[level];
      html += `<div style="font-size:${size}px;font-weight:600;color:#fff;margin:0 0 8px">${renderMarkdownInline(heading[2])}</div>`;
      i++;
      continue;
    }

    if (/^\s*$/.test(line)) {
      flushParagraph();
      closeList();
      i++;
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (listType !== "ul") {
        closeList();
        html += `<ul style="margin:0 0 12px;padding-left:20px">`;
        listType = "ul";
      }
      html += `<li style="margin-bottom:4px">${renderMarkdownInline(bullet[1])}</li>`;
      i++;
      continue;
    }

    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ordered) {
      flushParagraph();
      if (listType !== "ol") {
        closeList();
        html += `<ol style="margin:0 0 12px;padding-left:20px">`;
        listType = "ol";
      }
      html += `<li style="margin-bottom:4px">${renderMarkdownInline(ordered[1])}</li>`;
      i++;
      continue;
    }

    const quote = line.match(/^\s*&gt;\s?(.*)$/);
    if (quote) {
      flushParagraph();
      closeList();
      html += `<div style="border-left:2px solid rgba(255,255,255,0.25);padding-left:12px;color:rgba(255,255,255,0.5);margin:0 0 12px">${renderMarkdownInline(
        quote[1]
      )}</div>`;
      i++;
      continue;
    }

    closeList();
    paragraphLines.push(line);
    i++;
  }
  flushParagraph();
  closeList();
  return html;
}

function initial(name) {
  return (name || "?").trim().charAt(0).toUpperCase() || "?";
}

function formatBytes(bytes) {
  if (bytes == null) return null;
  const gb = bytes / (1024 * 1024 * 1024);
  return `${gb.toFixed(1)} GB`;
}

// GitHub release tags are usually "v1.2.3" but the versionName installed on
// the device is just "1.2.3" — ignore a leading "v" so that doesn't read as
// an available update.
function versionsEqual(a, b) {
  if (a == null || b == null) return false;
  const norm = (s) => String(s).trim().replace(/^v/i, "");
  return norm(a) === norm(b);
}

// Releases are listed newest-published-first, but "most recently published"
// isn't the same as "highest version" — a lower-numbered stable release can
// go out after a higher-numbered beta (e.g. v1.4.0 published after someone
// already sideloaded v2.0.0-beta.2). Comparing numerically here, instead of
// just checking inequality, keeps that from reading as an "update available"
// (or worse, offering to install it as one and quietly downgrading).
function parseVersion(v) {
  const s = String(v).trim().replace(/^v/i, "");
  const hyphen = s.indexOf("-");
  const main = hyphen === -1 ? s : s.slice(0, hyphen);
  const pre = hyphen === -1 ? null : s.slice(hyphen + 1);
  return { parts: main.split(".").map((p) => parseInt(p, 10) || 0), pre };
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.parts.length, pb.parts.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa.parts[i] || 0) - (pb.parts[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  // Equal numeric version: a prerelease (has a "-" suffix) ranks below its
  // corresponding release, per semver precedence rules.
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && pb.pre) return pa.pre.localeCompare(pb.pre);
  return 0;
}

function isVersionNewer(candidate, base) {
  if (candidate == null || base == null) return false;
  return compareVersions(candidate, base) > 0;
}

// GitHub tags can be named almost anything ("chess-v1.0.0-alpha") and don't
// have to resemble the tool's actual versionName at all, so tag-stripping
// alone can't reliably tell "up to date" from "update available". Once we've
// had a reason to download+parse a release's APK (adding the repo, or
// installing/updating to it), trueVersion holds its real internal version —
// prefer that for comparisons, and only fall back to the raw tag otherwise.
function releaseVersion(rel) {
  return (rel && (rel.trueVersion || rel.version)) || null;
}

function releaseUrl(repo, rel) {
  if (!repo.repoUrl) return null;
  return `${repo.repoUrl}/releases/tag/${encodeURIComponent(rel.version)}`;
}

// Repos have a real author (the GitHub owner); sideloaded/on-device tools
// don't, so just show the category on its own ("On Device") rather than a
// second made-up "author" next to it. Ignores whatever's in r.author for
// these regardless — older versions of this tool did store a fake one there.
function byline(r) {
  return r.sideloaded ? r.category : `${r.author} · ${r.category}`;
}

function avatar(r, size) {
  const radius = Math.round(size * 0.25);
  if (r.icon) {
    return `<img src="${esc(r.icon)}" style="width:${size}px;height:${size}px;border-radius:${radius}px;object-fit:cover;flex-shrink:0;border:1px solid rgba(255,255,255,0.1)">`;
  }
  return `<div style="width:${size}px;height:${size}px;flex-shrink:0;border-radius:${radius}px;border:1px solid rgba(255,255,255,0.15);display:flex;align-items:center;justify-content:center;font-size:${Math.round(size * 0.4)}px;font-weight:600;color:rgba(255,255,255,0.7)">${esc(initial(r.name))}</div>`;
}

/* ---------- state ---------- */

const state = {
  device: { status: "none", serial: null, model: null, androidVersion: null, freeBytes: null, totalBytes: null },
  section: "tools", // "tools" | "media" | "music" | "install" | "settings" | "ringtones" | "podcasts" | "notes" | "lightos" | "marketplace"
  settingsTab: "light", // "light" | "manager" | "about" — which tab of the Settings screen is showing
  repos: [],
  nav: "installed",
  category: "all",
  selectedId: null,
  showAddRepo: false,
  addRepoUrl: "",
  addRepoBusy: false,
  drop: null, // { filePath, parsed, matchId }
  dropBusy: false,
  toast: null,
  logOpen: {}, // id -> bool
  logs: {}, // id -> string[]
  activeRepoId: null,
  activeLabel: "",
  updateAllRunning: false,
  windowMaximized: false,
  mediaKey: "photos", // "photos" | "screenshots" | "zero" | "videos"
  mediaTypes: [], // [{ key, label, kind, devicePath }]
  media: { photos: [], screenshots: [], zero: [], videos: [] },
  mediaBackupDir: "",
  backupRunning: false,
  deviceRefreshing: false,
  deviceRebooting: false,
  mirrorRunning: false, // scrcpy's phone-screen window is open (pushed by main via mirror:state)
  mirrorStarting: false,
  currentVersion: "", // this app's own version, from update:getSettings at boot
  autoUpdateEnabled: true, // persisted setting — see the Settings screen toggle
  autoUpdateToggleBusy: false,
  updateStatus: null, // { state: "checking"|"downloading"|"up-to-date"|"downloaded"|"error", version, percent, message } — pushed from updater.js
  updateModalOpen: false, // the "update available → download progress" dialog; opened when updater.js reports "available", stays up through download/install, closed by "Not now"/Close
  updateManualCheckBusy: false, // true only while a "Check for Updates" click is awaiting its first status push (see onUpdateStatus)
  // Generic full-screen photo/video viewer, shared by the Media galleries
  // and the Marketplace screenshot gallery (and anywhere else that wants
  // one) — only one can ever be open at a time, so one state field is
  // enough. items: [{ url, name, kind }] ("image" | "video"); index: which
  // one's showing. Populated by whichever opener action was clicked (see
  // openMediaLightbox/openMarketplaceLightbox), not read from a specific
  // gallery's own state, so the shared render/nav logic never needs to know
  // where the images came from.
  lightbox: null,
  backupProgress: null, // { key, label, done, total } while a media backup is copying files, pushed by main
  // The lightbox's Details side panel (gallery photos/videos only). Remembered
  // across launches, like a photo viewer's "show info" toggle.
  lightboxInfoOpen: localStorage.getItem("lpm.lightboxInfoOpen") === "1",
  confirmDialog: null, // { message, confirmLabel, danger }
  contextMenu: null, // { x, y, repoId }
  appLogs: null, // { repoId, lines: string[], loading, error }
  osSettings: { animationsOn: null, showExternalTools: null, chromiumAvailable: null, chromiumHidden: null }, // null = unknown (no device connected yet)
  launchers: { list: [], current: null, loading: false, busy: false }, // home-screen apps on the phone, see renderLauncherRow
  osSettingsBusy: {},// { animations?: bool, showExternalTools?: bool, chromium?: bool }
  osSettingsBaseline: null, // { animationsOn, showExternalTools } as first observed this device connection — the value LightOS is actually running with until a reboot
  musicPath: "", // folder being shown, relative to the phone's Music folder ("" = Music itself)
  music: { path: null, entries: [], totalAudio: null }, // last listing, see music.js listFolder
  musicTotal: null, // audio files under Music (sidebar count); null = not checked yet
  musicLoading: false,
  musicError: null,
  musicSelected: {}, // name -> true (checkboxes)
  musicDetail: null, // name of the file open in the details pane
  musicInfo: {}, // "<path>/<name>" -> full tags from music:info, or { loading } / { error }
  musicProgress: null, // { verb, done, total, name } while copying, pushed by main
  musicBusy: null, // e.g. "Deleting…"
  musicNewFolder: null, // the inline "new folder" name field's text while it's open
  musicRenaming: null, // name being renamed inline
  musicRenameValue: "",
  onboardingDone: null, // null = not known yet (nothing is drawn), false = show onboarding, true = done
  onboardingStep: 1, // 1 = features, 2 = warning (must be accepted), 3 = setup
  onboardingAgreed: false,
  setupHelpOpen: false, // the setup instructions popup, opened from the top bar
  musicDefault: undefined, // undefined = not loaded yet, null = not chosen (show onboarding), "cloud" | "local"
  musicSource: "local", // which side of the Music screen is showing
  musicCloud: { tracks: [], capacity: null, loading: false, loaded: false, error: null },
  musicCloudSelected: {},
  musicCloudPath: [], // [artist, album] drill-down
  musicCloudUpload: null, // live upload/processing progress, see musicCloudUploadPaths
  musicPlaying: null, // "<path>/<name>" loaded in musicAudio
  ringtones: { ringtones: [], alerts: [] },
  ringtonesLoading: false,
  ringtoneBusy: {}, // remoteFilename -> bool ("uploading"/"restoring")
  ringtonePlayLoading: {}, // remoteFilename -> bool (pulling the file to play it)
  playingRingtone: null, // remoteFilename currently playing, or null

  podcasts: [], // [{ index, title, publisher }]
  podcastsLoading: false,
  podcastBusy: {}, // title -> bool
  showAddPodcast: false,
  addPodcastMode: "search", // "search" | "rss"
  addPodcastUrl: "",
  addPodcastBusy: false,
  podcastSearchAvailable: null, // null = not checked yet; set once at boot from podcasts:searchAvailable
  podcastSearchQuery: "",
  podcastSearchLoading: false,
  podcastSearchResults: [], // [{ id, title, author, feedUrl, artwork, description }]
  podcastSearchError: null,
  podcastSearchAddBusy: {}, // feedUrl -> bool

  notes: [], // [{ id, title, noteType, updatedAt, preview }]
  notesLoading: false,
  selectedNoteId: null, // a real note's id, or NEW_NOTE_ID for an unsaved draft (see actions.addNote)
  noteDetail: null, // last-saved-state of the open note: { id, title, noteType, updatedAt, content }
  noteDetailLoading: false,
  noteEditTitle: "", // live-edited copies bound to the title/content fields —
  noteEditContent: "", // diffed against noteDetail to tell whether Save has anything to do
  noteSaving: false,
  noteBusy: {}, // id -> bool (deleting)
  noteContextMenu: null, // { x, y, noteId }

  contacts: [], // [{ id, firstName, lastName, number }]
  contactsLoading: false,
  contactsQuery: "",
  selectedContactId: null, // a real contact's id, or NEW_CONTACT_ID for an unsaved draft (see actions.addContact)
  contactDetail: null, // last-saved-state of the open contact: { id, firstName, lastName, number }
  contactEditFirstName: "", // live-edited copies bound to the fields —
  contactEditLastName: "", // diffed against contactDetail to tell whether Save has anything to do
  contactEditNumber: "",
  contactSaving: false,
  contactBusy: {}, // id -> bool (deleting)
  contactImportBusy: false,
  contactExportBusy: false,

  lightOsTools: [], // [{ id, title, installed }]
  lightOsLoading: false,
  selectedLightOsId: null,
  lightOsBusy: {}, // id -> bool (installing/uninstalling)

  marketplaceApps: [], // from awesome-light's index.json, see src/main/marketplace.js
  marketplaceLoaded: false,
  marketplaceLoading: false,
  marketplaceError: null,
  marketplaceQuery: "",
  marketplaceView: "grid", // "grid" | "list"
  marketplaceCategory: "all",
  marketplaceSort: "az", // "az" | "newest" | "updated"
  selectedMarketplaceSlug: null,
  marketplaceInstallBusy: {}, // slug -> bool
  // Which custom dropdown (see renderDropdown) is currently open — "marketplaceSort" |
  // "marketplaceCategory" | null. Only one can be open at a time.
  openDropdown: null,
  // Viewport coords (top/left, in px) for the currently open dropdown's
  // panel, computed from the trigger button's own position at the moment
  // it's opened — see actions.toggleDropdown for why this can't just be
  // position:absolute off the button.
  openDropdownRect: null,

  // null fields = not checked yet (status hasn't come back from the CLI).
  light: { installed: null, loggedIn: null, devices: [], selectedDeviceId: null, error: null },
  lightEmail: "",
  lightPassword: "",
  lightLoginBusy: false,
  lightLoginError: null,
  lightDeviceSelectBusy: false,
  lightLogoutBusy: false,
};

// One shared <audio> element for previewing ringtones/alerts — reused across
// rows rather than creating a new one per row, so starting a new preview
// always stops whatever was already playing.
const ringtoneAudio = new Audio();
ringtoneAudio.addEventListener("ended", () => setState({ playingRingtone: null }));

let pendingConfirm = null;

function openConfirm({ message, confirmLabel, danger, run }) {
  pendingConfirm = run;
  setState({ confirmDialog: { message, confirmLabel, danger } });
}

let toastTimer = null;
function showToast(message) {
  state.toast = message;
  render();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    render();
  }, 3200);
}

function setState(patch) {
  Object.assign(state, patch);
  render();
}

/* ---------- derived view model ---------- */

// "Repos" only ever means things actually tracked from a GitHub repo —
// tools found already on the phone or dragged in as a raw APK belong under
// "Installed" (once installed) instead, not mixed into the repo list.
function toolsBaseList() {
  return state.repos.filter((r) => !r.sideloaded);
}

function deriveCategories() {
  const baseForCounts = state.nav === "installed" ? state.repos.filter((r) => r.installedVersion) : toolsBaseList();
  const uniqueCats = Array.from(new Set(state.repos.map((r) => r.category)));
  return [{ key: "all", label: "All" }, ...uniqueCats.map((c) => ({ key: c, label: c }))]
    .map((c) => ({
      key: c.key,
      label: c.label,
      count: c.key === "all" ? baseForCounts.length : baseForCounts.filter((r) => r.category === c.key).length,
    }))
    .filter((c) => c.key === "all" || c.count > 0);
}

function deriveList() {
  let list = state.nav === "installed" ? state.repos.filter((r) => r.installedVersion) : toolsBaseList();
  if (state.category !== "all") list = list.filter((r) => r.category === state.category);
  return list.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function repoStatus(r) {
  const latest = r.releases && r.releases[0];
  const updateAvailable = !!r.installedVersion && latest && isVersionNewer(releaseVersion(latest), r.installedVersion);
  return { latest, updateAvailable };
}

/* ---------- rendering ---------- */

function renderTopBar() {
  const d = state.device;
  const dotColor = d.status === "connected" ? "#34c759" : d.status === "none" ? "rgba(255,255,255,0.25)" : "#f5a623";
  let statusText;
  if (d.status === "connected") {
    const parts = [`Connected via USB`];
    if (d.androidVersion) parts.push(`Android ${d.androidVersion}`);
    const free = formatBytes(d.freeBytes);
    if (free) parts.push(`${free} free`);
    statusText = parts.join(" · ");
  } else if (d.status === "unauthorized") {
    statusText = "Unauthorized — check the phone's screen to allow USB debugging";
  } else if (d.status === "multiple") {
    statusText = "Multiple devices connected — disconnect the others";
  } else if (d.status === "error") {
    statusText = "Couldn't reach adb — is it installed?";
  } else {
    statusText = "Not connected — plug in your Light Phone 3";
  }

  const updatable = state.repos.filter((r) => {
    const { latest, updateAvailable } = repoStatus(r);
    return updateAvailable && latest.apkAsset;
  });

  const maximizeGlyph = state.windowMaximized ? "❐" : "▢";
  const maximizeTitle = state.windowMaximized ? "Restore" : "Maximize";

  return `
  <div data-titlebar style="height:48px;flex-shrink:0;display:flex;align-items:center;gap:10px;padding-left:16px;-webkit-app-region:drag">
    <div style="width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${dotColor}"></div>
    <div style="font-size:14px;font-weight:500;color:#fff;white-space:nowrap">Light Phone 3</div>
    ${
      d.status === "connected"
        ? `<div style="font-size:13px;color:rgba(255,255,255,0.45);white-space:nowrap">${esc(statusText)}</div>`
        : `<div data-action="openSetupHelp" title="How to set up your Light Phone 3" style="display:flex;align-items:center;gap:6px;font-size:13px;color:rgba(255,255,255,0.45);white-space:nowrap;cursor:pointer;-webkit-app-region:no-drag" onmouseover="this.style.color='#fff'" onmouseout="this.style.color='rgba(255,255,255,0.45)'">${helpIcon()}<span>${esc(statusText)}</span></div>`
    }
    <div style="flex:1"></div>
    <div style="display:flex;align-items:center;gap:8px;-webkit-app-region:no-drag;padding-right:10px">
      ${
        state.musicPlaying
          ? (() => {
              const name = state.musicPlaying.split("/").pop();
              const live = !musicAudio.paused;
              return `<button data-action="musicShowNowPlaying" title="${live ? "Now playing" : "Paused"}: ${esc(name)}" aria-label="Show now playing" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.25);color:#fff;height:28px;padding:0 10px;border-radius:6px;display:flex;align-items:center;gap:8px;cursor:pointer;max-width:240px" onmouseover="this.style.background='rgba(255,255,255,0.12)'" onmouseout="this.style.background='rgba(255,255,255,0.06)'">
                <span class="lp-eq${live ? "" : " paused"}"><i></i><i></i><i></i></span>
                <span style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(musicNowPlayingLabel())}</span>
              </button>`;
            })()
          : ""
      }
      ${
        updatable.length > 0
          ? `<button data-action="updateAll" style="background:transparent;border:1px solid rgba(245,166,35,0.5);color:#f5a623;font-size:12px;font-weight:600;padding:6px 12px;border-radius:6px;cursor:pointer" ${state.updateAllRunning ? "disabled" : ""}>${state.updateAllRunning ? "Updating…" : `Update all (${updatable.length})`}</button>`
          : ""
      }
      ${
        d.status === "connected"
          ? `<button data-action="toggleMirror" title="${state.mirrorRunning ? "Close the phone screen window" : "View & control your phone's screen (scrcpy)"}" aria-label="View and control phone screen" ${state.mirrorStarting ? "disabled" : ""} style="background:${state.mirrorRunning ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)"};border:1px solid ${state.mirrorRunning ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.25)"};color:#fff;width:30px;height:28px;border-radius:6px;display:flex;align-items:center;justify-content:center;padding:0;cursor:${state.mirrorStarting ? "default" : "pointer"};opacity:${state.mirrorStarting ? 0.5 : 1}" onmouseover="if(!this.disabled)this.style.background='rgba(255,255,255,0.12)'" onmouseout="this.style.background='${state.mirrorRunning ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)"}'">${screenIcon()}</button>`
          : ""
      }
      ${
        d.status === "connected"
          ? `<button data-action="rebootDevice" ${state.deviceRebooting ? "disabled" : ""} style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.25);color:#fff;font-size:12px;font-weight:600;padding:6px 14px;border-radius:6px;cursor:${state.deviceRebooting ? "default" : "pointer"};opacity:${state.deviceRebooting ? 0.5 : 1};white-space:nowrap" onmouseover="if(!this.disabled)this.style.background='rgba(255,255,255,0.12)'" onmouseout="this.style.background='rgba(255,255,255,0.06)'">${state.deviceRebooting ? "Rebooting…" : "Reboot Phone"}</button>`
          : ""
      }
      <button data-action="refreshDevice" title="Refresh LPM" aria-label="Refresh LPM" ${state.deviceRefreshing ? "disabled" : ""} style="background:transparent;border:none;color:rgba(255,255,255,0.55);width:28px;height:28px;border-radius:6px;display:flex;align-items:center;justify-content:center;padding:0;cursor:${state.deviceRefreshing ? "default" : "pointer"}" onmouseover="if(!this.disabled)this.style.background='rgba(255,255,255,0.1)'" onmouseout="this.style.background='transparent'">${refreshIcon(state.deviceRefreshing)}</button>
    </div>
    <div style="display:flex;height:100%">
      <button data-action="winMinimize" title="Minimize" class="winbtn">&#8722;</button>
      <button data-action="winMaximize" title="${maximizeTitle}" class="winbtn" style="font-size:11px">${maximizeGlyph}</button>
      <button data-action="winClose" title="Close" class="winbtn close">&#10005;</button>
    </div>
  </div>`;
}

// Phone glyph for the "View & control phone" (scrcpy) button: a portrait
// handset with its screen area filled in.
function screenIcon() {
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><rect x="8.5" y="5" width="7" height="11" rx="0.5" fill="currentColor" stroke="none" opacity="0.45"/><line x1="11" y1="19" x2="13" y2="19"/></svg>`;
}

// Circular-arrow refresh glyph; spins (same lp-spin keyframes the toggle
// spinner uses) while a refresh is running.
function refreshIcon(spinning) {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="${spinning ? "animation:lp-spin 0.8s linear infinite" : ""}">
    <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
    <polyline points="21 3 21 9 15 9"></polyline>
  </svg>`;
}

function renderSidebar() {
  const categories = deriveCategories();
  return `
  <div style="width:230px;flex-shrink:0;padding:20px 0;display:flex;flex-direction:column;gap:4px;overflow-y:auto">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.3);padding:0 22px;margin-bottom:6px">Tools</div>
    <div data-action="openInstallView" style="font-size:12px;color:${state.section === "install" ? "#fff" : "rgba(255,255,255,0.4)"};cursor:pointer;text-decoration:underline;padding:0 22px;margin-bottom:14px">Install APK file…</div>
    <div data-action="openMarketplace" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer;margin-bottom:18px">
      <span style="font-size:15px;font-weight:700;color:${state.section === "marketplace" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "marketplace" ? "underline" : "none"}">Marketplace</span>
      ${state.marketplaceLoaded ? `<span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.marketplaceApps.length}</span>` : ""}
    </div>
    <div data-action="selectNav" data-nav="repos" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "tools" && state.nav === "repos" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "tools" && state.nav === "repos" ? "underline" : "none"}">Repos</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${toolsBaseList().length}</span>
    </div>
    <div data-action="selectNav" data-nav="installed" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "tools" && state.nav === "installed" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "tools" && state.nav === "installed" ? "underline" : "none"}">Installed</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.repos.filter((r) => r.installedVersion).length}</span>
    </div>
    <div data-action="openLightOs" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer;margin-bottom:20px">
      <span style="font-size:15px;font-weight:700;color:${state.section === "lightos" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "lightos" ? "underline" : "none"}">Light OS</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.lightOsTools.filter((t) => t.installed).length}</span>
    </div>
    ${categories
      .map(
        (c) => `
      <div data-action="selectCategory" data-cat="${esc(c.key)}" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
        <span style="font-size:14px;font-weight:600;color:${state.section === "tools" && state.category === c.key ? "#fff" : "rgba(255,255,255,0.45)"}">${esc(c.label)}</span>
        <span style="font-size:12px;color:rgba(255,255,255,0.28)">${c.count}</span>
      </div>`
      )
      .join("")}
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.3);padding:0 22px;margin:28px 0 12px">Media</div>
    ${["photos", "screenshots", "zero", "videos"]
      .map((key) => {
        const type = state.mediaTypes.find((t) => t.key === key);
        // Falls back to a capitalized key before mediaTypes has loaded from
        // the main process (mediaGetSettings is one of the boot() calls,
        // not instant) — every one of these labels is just its key
        // capitalized anyway, so this never visibly changes once it loads.
        const label = type ? type.label : key.charAt(0).toUpperCase() + key.slice(1);
        const active = state.section === "media" && state.mediaKey === key;
        return `
      <div data-action="selectMedia" data-key="${esc(key)}" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
        <span style="font-size:15px;font-weight:700;color:${active ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${active ? "underline" : "none"}">${esc(label)}</span>
        <span style="font-size:12px;color:rgba(255,255,255,0.3)">${(state.media[key] || []).length}</span>
      </div>`;
      })
      .join("")}
    <div data-action="openMusic" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "music" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "music" ? "underline" : "none"}">Music</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.musicTotal != null ? state.musicTotal : ""}</span>
    </div>
    <div data-action="openPodcasts" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "podcasts" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "podcasts" ? "underline" : "none"}">Podcasts</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.podcasts.length}</span>
    </div>
    <div data-action="openRingtones" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "ringtones" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "ringtones" ? "underline" : "none"}">Ringtones &amp; Alerts</span>
    </div>
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.3);padding:0 22px;margin:28px 0 12px">Notes</div>
    <div data-action="openNotes" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "notes" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "notes" ? "underline" : "none"}">Notes</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.notes.length}</span>
    </div>
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.3);padding:0 22px;margin:28px 0 12px">Contacts</div>
    <div data-action="openContacts" style="display:flex;align-items:center;justify-content:space-between;padding:6px 22px;cursor:pointer">
      <span style="font-size:15px;font-weight:700;color:${state.section === "contacts" ? "#fff" : "rgba(255,255,255,0.55)"};text-decoration:${state.section === "contacts" ? "underline" : "none"}">Contacts</span>
      <span style="font-size:12px;color:rgba(255,255,255,0.3)">${state.contacts.length}</span>
    </div>

    <div style="flex:1"></div>
    <div style="padding:0 22px">
      <div data-action="openSettings" style="display:flex;align-items:center;gap:8px;padding-bottom:16px;font-size:15px;font-weight:700;color:${state.section === "settings" ? "#fff" : "rgba(255,255,255,0.55)"};cursor:pointer">
        ${gearIcon()} Settings
      </div>
    </div>
  </div>`;
}

function gearIcon() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <circle cx="12" cy="12" r="3"></circle>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
  </svg>`;
}

function gridIcon() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <rect x="3" y="3" width="7" height="7" rx="1.5"></rect>
    <rect x="14" y="3" width="7" height="7" rx="1.5"></rect>
    <rect x="3" y="14" width="7" height="7" rx="1.5"></rect>
    <rect x="14" y="14" width="7" height="7" rx="1.5"></rect>
  </svg>`;
}

function listIcon() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <line x1="8" y1="6" x2="21" y2="6"></line>
    <line x1="8" y1="12" x2="21" y2="12"></line>
    <line x1="8" y1="18" x2="21" y2="18"></line>
    <line x1="3" y1="6" x2="3.01" y2="6"></line>
    <line x1="3" y1="12" x2="3.01" y2="12"></line>
    <line x1="3" y1="18" x2="3.01" y2="18"></line>
  </svg>`;
}

function filterIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
  </svg>`;
}

function backArrowIcon() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <line x1="19" y1="12" x2="5" y2="12"></line>
    <polyline points="12 19 5 12 12 5"></polyline>
  </svg>`;
}

function chevronDownIcon() {
  return `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <polyline points="6 9 12 15 18 9"></polyline>
  </svg>`;
}

// Custom-styled stand-in for a native <select> — used wherever a dropdown
// needs to match the rest of the tool's own look instead of the OS's plain
// system control. `options` is [{ value, label }]; `action` is the actions[]
// entry invoked (with { value }) when one is picked. Only one of these can
// be open at a time, tracked in state.openDropdown by `id`.
//
// The panel is positioned with viewport-fixed coordinates from
// state.openDropdownRect (computed once, when it's opened — see
// actions.toggleDropdown) rather than position:absolute off the button.
// This dropdown can open from inside a narrow, independently-scrolling
// pane (the Marketplace list view's 360px sidebar) — position:absolute
// there gets clipped to that pane's own overflow:auto box the moment the
// panel is wider or taller than it, which read as the dropdown vanishing
// under the app's left sidebar. Fixed positioning escapes that entirely.
// Canvas measureText, not just a fixed guess — used to size a dropdown
// button to its widest option so the button doesn't grow/shrink as the
// selected option changes (see dropdownButtonWidth). Reused across calls
// rather than a fresh <canvas> each time; cheap enough to remeasure on
// every render anyway given how few options each dropdown has.
let measureCanvasCtx = null;
function measureTextWidth(text, font) {
  if (!measureCanvasCtx) measureCanvasCtx = document.createElement("canvas").getContext("2d");
  measureCanvasCtx.font = font;
  return measureCanvasCtx.measureText(text).width;
}

// Matches the button's own font/padding/icon layout below exactly (kept in
// sync manually) so the measured width lines up with what actually gets
// rendered — see renderDropdown.
function dropdownButtonWidth(options, hasIcon) {
  const font = "600 12px Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  const widestLabel = Math.max(...options.map((o) => measureTextWidth(o.label, font)));
  const iconAndGap = hasIcon ? 14 + 6 : 0; // filterIcon is 14px, plus the row's 6px gap
  const chevronAndGap = 11 + 6; // chevronDownIcon is 11px, plus its own 6px gap
  const horizontalPadding = 20; // padding: 7px 10px → 10px each side
  return Math.ceil(widestLabel + iconAndGap + chevronAndGap + horizontalPadding);
}

function renderDropdown({ id, action, value, options, minWidth, icon }) {
  const open = state.openDropdown === id;
  const current = options.find((o) => o.value === value);
  const rect = open ? state.openDropdownRect : null;
  const buttonWidth = dropdownButtonWidth(options, !!icon);
  return `
  <div style="position:relative;flex-shrink:0">
    <button data-action="toggleDropdown" data-id="${esc(id)}" data-min-width="${minWidth || 170}" style="display:flex;align-items:center;gap:6px;width:${buttonWidth}px;background:${open ? "#fff" : "rgba(255,255,255,0.06)"};color:${open ? "#000" : "#fff"};border:1px solid ${open ? "#fff" : "rgba(255,255,255,0.15)"};border-radius:8px;padding:7px 10px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap">
      ${icon || ""}<span style="flex:1;min-width:0;text-align:left;overflow:hidden;text-overflow:ellipsis">${esc(current ? current.label : "")}</span>${chevronDownIcon()}
    </button>
    ${
      open && rect
        ? `<div data-action="closeDropdowns" style="position:fixed;inset:0;z-index:50"></div>
           <div style="position:fixed;top:${rect.top}px;left:${rect.left}px;z-index:51;min-width:${minWidth || 170}px;max-width:280px;background:#181818;border:1px solid rgba(255,255,255,0.12);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,0.55);padding:6px;max-height:280px;overflow-y:auto">
             ${options
               .map(
                 (o) => `
             <div data-action="${esc(action)}" data-value="${esc(o.value)}" style="padding:8px 10px;border-radius:7px;font-size:13px;font-weight:600;color:${
                   o.value === value ? "#fff" : "rgba(255,255,255,0.7)"
                 };background:${o.value === value ? "rgba(255,255,255,0.08)" : "transparent"};cursor:pointer" onmouseover="this.style.background='rgba(255,255,255,0.08)'" onmouseout="this.style.background='${
                   o.value === value ? "rgba(255,255,255,0.08)" : "transparent"
                 }'">${esc(o.label)}</div>`
               )
               .join("")}
           </div>`
        : ""
    }
  </div>`;
}

function externalLinkIcon() {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
    <polyline points="15 3 21 3 21 9"></polyline>
    <line x1="10" y1="14" x2="21" y2="3"></line>
  </svg>`;
}

function renderList() {
  const list = deriveList();
  const items = list
    .map((r) => {
      const { latest, updateAvailable } = repoStatus(r);
      const statusText = r.installedVersion || "Not installed";
      const statusSub = updateAvailable ? `Update → ${esc(latest.version)}` : r.installedVersion ? "Up to date" : "";
      const dotColor = !r.installedVersion ? "rgba(255,255,255,0.25)" : updateAvailable ? "#f5a623" : "#34c759";
      const rowBg = r.id === state.selectedId ? "rgba(255,255,255,0.08)" : "transparent";
      return `
      <div data-action="selectRepo" data-context-repo="${esc(r.id)}" data-id="${esc(r.id)}" style="display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0 10px 2px;border-radius:12px;cursor:pointer;background:${rowBg}">
        ${avatar(r, 36)}
        <div style="flex:1;min-width:0">
          <div style="font-size:16px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.name)}</div>
          <div style="font-size:12px;color:rgba(255,255,255,0.4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:3px">${esc(byline(r))}</div>
        </div>
        <div style="text-align:right;flex-shrink:0">
          <div style="display:flex;align-items:center;gap:5px;justify-content:flex-end">
            <div style="width:6px;height:6px;border-radius:50%;background:${dotColor}"></div>
            <span style="font-size:13px;color:#fff;font-weight:600">${esc(statusText)}</span>
          </div>
          <div style="font-size:11px;color:rgba(255,255,255,0.35)">${esc(statusSub)}</div>
        </div>
      </div>`;
    })
    .join("");

  return `
  <div style="width:350px;flex-shrink:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 14px;display:flex;align-items:center;gap:8px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">${state.nav === "installed" ? "Installed" : "Repos"}</div>
      <div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3)">${list.length}</div>
      <div style="flex:1"></div>
      ${state.nav === "installed" ? "" : `<button data-action="openAddRepo" title="Add repo" style="background:#fff;color:#000;border:none;border-radius:8px;width:28px;height:28px;font-size:18px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;flex-shrink:0">+</button>`}
    </div>
    <div data-scroll-key="tools-${esc(state.nav)}" style="flex:1;min-height:0;overflow-y:auto">
      ${items}
      ${list.length === 0 ? `<div style="padding:40px 20px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35)">No tools in this view</div>` : ""}
    </div>
  </div>`;
}

function renderDetail() {
  const r = state.repos.find((x) => x.id === state.selectedId);
  if (!r) {
    return `
    <div style="flex:1;overflow-y:auto;position:relative">
      <div style="height:100%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.3);font-size:14px">Select a tool to see details</div>
    </div>`;
  }

  const { latest, updateAvailable } = repoStatus(r);
  const upToDate = !!r.installedVersion && latest && versionsEqual(releaseVersion(latest), r.installedVersion);
  const busy = state.activeRepoId === r.id;
  const notConnected = state.device.status !== "connected";

  let primaryLabel, primaryDisabled;
  if (upToDate) {
    primaryLabel = "Up to date";
    primaryDisabled = true;
  } else if (!latest) {
    primaryLabel = "No releases";
    primaryDisabled = true;
  } else if (!latest.apkAsset) {
    primaryLabel = r.sideloaded ? "Drag the APK in again to reinstall" : "No APK in this release";
    primaryDisabled = true;
  } else if (updateAvailable) {
    primaryLabel = `Update to ${latest.version}`;
    primaryDisabled = busy || notConnected;
  } else {
    primaryLabel = `Install ${latest.version}`;
    primaryDisabled = busy || notConnected;
  }

  const logLines = state.logs[r.id] || [];
  const logOpen = !!state.logOpen[r.id];

  const releasesHtml = (r.releases || [])
    .map((rel) => {
      const isCurrent = versionsEqual(releaseVersion(rel), r.installedVersion);
      const disabled = isCurrent || busy || notConnected || !rel.apkAsset;
      const label = isCurrent ? "Installed" : !rel.apkAsset ? "No APK" : "Install";
      const url = releaseUrl(r, rel);
      const titleHtml = url
        ? `<span data-action="openRepoUrl" data-url="${esc(url)}" style="cursor:pointer;text-decoration:underline">${esc(rel.version)}</span>`
        : esc(rel.version);
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0">
        <div>
          <div style="font-size:14px;font-weight:700;color:#fff">${titleHtml}</div>
          <div style="font-size:12px;color:rgba(255,255,255,0.4);margin-top:4px">${esc(rel.date)}</div>
        </div>
        <button data-action="installVersion" data-id="${esc(r.id)}" data-version="${esc(rel.version)}" ${disabled ? "disabled" : ""} style="background:${isCurrent ? "transparent" : "#fff"};color:${isCurrent ? "rgba(255,255,255,0.35)" : "#000"};border:1px solid ${isCurrent ? "rgba(255,255,255,0.15)" : "#fff"};border-radius:6px;padding:6px 14px;font-size:12px;font-weight:600;cursor:${disabled ? "default" : "pointer"}">${label}</button>
      </div>`;
    })
    .join("");

  return `
  <div style="flex:1;overflow-y:auto;position:relative">
    <div style="padding:22px 48px 60px;max-width:640px">
      <div style="display:flex;align-items:flex-start;gap:16px;margin-bottom:20px">
        ${avatar(r, 56)}
        <div style="flex:1;min-width:0">
          <div style="font-size:32px;font-weight:500;color:#fff;line-height:1.15;letter-spacing:-0.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.name)}</div>
          <div style="font-size:13px;color:rgba(255,255,255,0.4);margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
            ${r.sideloaded ? esc(r.category) : `${esc(r.author)} · ${esc(r.category)}`}
          </div>
          ${
            !r.sideloaded && r.repoUrl
              ? `<div style="font-size:13px;color:rgba(255,255,255,0.4);margin-top:2px;overflow-wrap:anywhere"><span data-action="openRepoUrl" data-url="${esc(r.repoUrl)}" style="cursor:pointer;text-decoration:underline">${esc(r.repoUrl)}</span></div>`
              : ""
          }
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0">
          ${
            r.installedVersion && !busy
              ? `<div data-action="uninstall" data-id="${esc(r.id)}" style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,120,110,0.8);cursor:pointer;white-space:nowrap">UNINSTALL FROM PHONE</div>`
              : ""
          }
          <div data-action="stopTracking" data-id="${esc(r.id)}" style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);cursor:pointer;white-space:nowrap">${r.sideloaded ? "REMOVE FROM LIST" : "STOP TRACKING REPO"}</div>
        </div>
      </div>
      <div style="font-size:14px;color:rgba(255,255,255,0.6);line-height:1.6;margin-bottom:28px">${esc(r.description)}</div>

      <div style="display:flex;flex-direction:column;gap:16px;margin-bottom:24px">
        <div>
          <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:4px">Installed</div>
          <div style="font-size:16px;color:#fff">${esc(r.installedVersion || "Not installed")}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:4px">Latest release</div>
          <div style="font-size:16px;color:#fff">${latest ? `${esc(latest.version)} · ${esc(latest.date)}` : "—"}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:4px">Package</div>
          <div style="font-size:14px;color:rgba(255,255,255,0.55);font-family:'SF Mono',ui-monospace,Menlo,monospace">${esc(r.packageId || "unknown")}</div>
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:14px;margin-bottom:8px">
        <button data-action="installLatest" data-id="${esc(r.id)}" ${primaryDisabled ? "disabled" : ""} style="background:${primaryDisabled ? "rgba(255,255,255,0.1)" : "#fff"};color:${primaryDisabled ? "rgba(255,255,255,0.4)" : "#000"};border:none;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;cursor:${primaryDisabled ? "default" : "pointer"}">${esc(primaryLabel)}</button>
        ${
          busy
            ? `<div style="display:flex;align-items:center;gap:8px">
                <div style="width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,0.2);border-top-color:#fff;animation:lp-spin 0.8s linear infinite"></div>
                <span style="font-size:13px;color:rgba(255,255,255,0.6)">${esc(state.activeLabel)}…</span>
              </div>`
            : ""
        }
      </div>
      ${notConnected ? `<div style="font-size:12px;color:#f5a623;margin-bottom:8px">Connect your Light Phone 3 to install or update.</div>` : ""}

      <div data-action="toggleLog" data-id="${esc(r.id)}" style="font-size:12px;color:rgba(255,255,255,0.4);cursor:pointer;text-decoration:underline;display:inline-block;margin:8px 0 4px">${logOpen ? "Hide command output" : "Show command output"}</div>
      ${
        logOpen
          ? `<div style="background:#0a0a0a;border-radius:10px;padding:12px 14px;margin-bottom:8px;font-family:'SF Mono',ui-monospace,Menlo,monospace;font-size:12px;color:#8fd19e;max-height:160px;overflow-y:auto">
              ${logLines.map((l) => `<div style="white-space:pre;line-height:1.6">${esc(l)}</div>`).join("")}
              ${logLines.length === 0 ? `<div style="color:rgba(255,255,255,0.3)">No output yet — run an install or update to see adb command output here.</div>` : ""}
            </div>`
          : ""
      }

      <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin:28px 0 4px">Releases</div>
      <div>${releasesHtml || `<div style="font-size:13px;color:rgba(255,255,255,0.35);padding:12px 0">No releases yet.</div>`}</div>
    </div>
  </div>`;
}

/* ---------- notes ---------- */

// "Just now" within 5 minutes (matches how fresh an edit still feels),
// otherwise a plain date — same two-tier scheme the screenshot this was
// built from uses.
function formatNoteDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const diffMs = Date.now() - d.getTime();
  if (diffMs >= 0 && diffMs < 5 * 60 * 1000) return "Just now";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function sortNotesByUpdated(a, b) {
  return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
}

// Sentinel selectedNoteId for a note that only exists in the renderer so
// far — "+" opens one of these instead of calling notesCreate immediately,
// so a note doesn't get created on the account until Save is actually
// clicked (and never, if the user just navigates away from an empty draft).
const NEW_NOTE_ID = "__new__";

function noteIsDirty() {
  const n = state.noteDetail;
  if (!n) return false;
  if (n.id === NEW_NOTE_ID) return true;
  const title = state.noteEditTitle.trim() || "Untitled";
  return title !== n.title || state.noteEditContent !== (n.content || "");
}

function renderNoteRow(n) {
  const title = n.title && n.title.trim() ? n.title : "Untitled";
  const rowBg = n.id === state.selectedNoteId ? "rgba(255,255,255,0.08)" : "transparent";
  const subtitle = n.noteType === "audio" ? "(audio note)" : n.preview || "";
  return `
  <div data-action="selectNote" data-context-note="${esc(n.id)}" data-id="${esc(n.id)}" style="display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0 10px 2px;border-radius:12px;cursor:pointer;background:${rowBg}">
    ${avatar({ name: title }, 36)}
    <div style="flex:1;min-width:0">
      <div style="font-size:15px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(title)}</div>
      <div style="font-size:12px;color:rgba(255,255,255,0.4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:3px">${esc(subtitle)}</div>
    </div>
    <div style="font-size:11px;color:rgba(255,255,255,0.3);flex-shrink:0;white-space:nowrap;align-self:flex-start;margin-top:2px">${esc(formatNoteDate(n.updatedAt))}</div>
  </div>`;
}

function renderNotesListPane() {
  const notes = state.notes;
  return `
  <div style="width:350px;flex-shrink:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 14px;display:flex;align-items:center;gap:8px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Notes</div>
      <div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3)">${notes.length}</div>
      <div style="flex:1"></div>
      <button data-action="addNote" title="New note" style="background:#fff;color:#000;border:none;border-radius:8px;width:28px;height:28px;font-size:18px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;flex-shrink:0">+</button>
    </div>
    <div data-scroll-key="notes-list" style="flex:1;min-height:0;overflow-y:auto">${
      state.notesLoading
        ? `<div style="padding:12px 24px;font-size:13px;color:rgba(255,255,255,0.4)">Loading…</div>`
        : notes.length === 0
        ? `<div style="padding:40px 20px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35)">No notes yet</div>`
        : notes.map(renderNoteRow).join("")
    }</div>
  </div>`;
}

function renderNoteDetailPane() {
  if (!state.selectedNoteId) {
    return `
    <div style="flex:1;overflow-y:auto;position:relative">
      <div style="height:100%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.3);font-size:14px">Select a note to view it, or create a new one</div>
    </div>`;
  }
  if (state.noteDetailLoading || !state.noteDetail) {
    return `
    <div style="flex:1;overflow-y:auto;position:relative">
      <div style="height:100%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.35);font-size:14px">Loading…</div>
    </div>`;
  }
  const n = state.noteDetail;
  const isNew = n.id === NEW_NOTE_ID;
  const busy = !!state.noteBusy[n.id];
  const isAudio = n.noteType === "audio";
  const dirty = noteIsDirty();
  const saveDisabled = isAudio || state.noteSaving || !dirty;
  const dateLine = isNew ? "Not saved yet" : `Last updated ${esc(formatNoteDate(n.updatedAt))}`;
  return `
  <div style="flex:1;overflow-y:auto;position:relative">
    <div style="padding:22px 48px 60px;max-width:640px">
      <input data-bind="noteEditTitle" data-note-field="title" value="${esc(state.noteEditTitle)}" placeholder="Untitled" ${isAudio ? "disabled" : ""} style="width:100%;background:transparent;border:none;color:#fff;font-size:32px;font-weight:500;letter-spacing:-0.01em;padding:0;margin-bottom:6px;outline:none">
      <div style="font-size:13px;color:rgba(255,255,255,0.4);margin-bottom:20px">${dateLine}</div>
      ${
        isAudio
          ? `<div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.6">This is an audio note — Light Phone Manager can't play or edit audio notes yet.</div>`
          : `<textarea data-bind="noteEditContent" data-note-field="content" placeholder="Start writing…" style="width:100%;min-height:320px;background:transparent;border:none;color:rgba(255,255,255,0.85);font-size:15px;line-height:1.6;padding:0;outline:none;resize:vertical;font-family:inherit">${esc(state.noteEditContent)}</textarea>`
      }
      <div style="display:flex;align-items:center;gap:16px;margin-top:32px">
        <button data-action="saveNote" ${saveDisabled ? "disabled" : ""} style="background:${saveDisabled ? "rgba(255,255,255,0.1)" : "#fff"};color:${saveDisabled ? "rgba(255,255,255,0.4)" : "#000"};border:none;border-radius:8px;padding:9px 20px;font-size:13px;font-weight:600;cursor:${saveDisabled ? "default" : "pointer"}">${state.noteSaving ? "Saving…" : "Save"}</button>
        ${
          isNew
            ? ""
            : busy
            ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:rgba(255,255,255,0.3)">DELETING…</div>`
            : `<div data-action="deleteNote" data-id="${esc(n.id)}" style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:rgba(255,120,110,0.85);cursor:pointer;display:inline-block">DELETE NOTE</div>`
        }
      </div>
    </div>
  </div>`;
}

function renderNotesView() {
  const light = state.light;
  let gateMessage = null;
  let gateColor = "rgba(255,255,255,0.45)";
  if (light.installed === false) {
    gateMessage = "The bundled Light CLI is missing or broken. Try reinstalling Light Phone Manager.";
    gateColor = "#f5a623";
  } else if (light.loggedIn === null) {
    gateMessage = "Checking your Light Account…";
  } else if (!light.loggedIn) {
    gateMessage = `Sign in to your Light Account in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> to manage notes.`;
  } else if (light.devices.length > 1 && !light.selectedDeviceId) {
    gateMessage = `Multiple Light devices found on this account — choose one in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> before managing notes.`;
    gateColor = "#f5a623";
  }

  if (gateMessage) {
    return `
    <div style="flex:1;overflow-y:auto">
      <div style="padding:22px 24px 8px"><div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Notes</div></div>
      <div style="padding:8px 24px 60px;max-width:760px"><div style="font-size:13px;color:${gateColor};line-height:1.6">${gateMessage}</div></div>
    </div>`;
  }

  return `${renderNotesListPane()}${renderNoteDetailPane()}`;
}

function renderNoteContextMenu() {
  const m = state.noteContextMenu;
  if (!m) return "";
  const note = state.notes.find((n) => n.id === m.noteId);
  if (!note) return "";
  const itemStyle = `padding:9px 12px;border-radius:7px;font-size:13px;font-weight:600;color:#ff7a6e;cursor:pointer`;
  const hoverAttrs = `onmouseover="this.style.background='rgba(255,255,255,0.08)'" onmouseout="this.style.background='transparent'"`;
  return `
  <div data-action="closeNoteContextMenu" style="position:fixed;inset:0;z-index:50"></div>
  <div style="position:fixed;left:${m.x}px;top:${m.y}px;z-index:51;min-width:170px;background:#181818;border:1px solid rgba(255,255,255,0.1);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,0.55);padding:6px;">
    <div data-action="deleteNote" data-id="${esc(note.id)}" style="${itemStyle}" ${hoverAttrs}>Delete Note</div>
  </div>`;
}

// Sentinel selectedContactId for a contact that only exists in the renderer
// so far — same idea as NEW_NOTE_ID above: "+" opens one of these instead of
// calling contactsAdd immediately, so nothing's created on the account until
// Save is actually clicked.
const NEW_CONTACT_ID = "__new_contact__";

function contactDisplayName(c) {
  return [c.firstName, c.lastName].filter((s) => s && s.trim()).join(" ").trim();
}

function contactIsDirty() {
  const c = state.contactDetail;
  if (!c) return false;
  if (c.id === NEW_CONTACT_ID) return true;
  return (
    state.contactEditFirstName.trim() !== (c.firstName || "") ||
    state.contactEditLastName.trim() !== (c.lastName || "") ||
    state.contactEditNumber.trim() !== (c.number || "")
  );
}

function renderContactRow(c) {
  const name = contactDisplayName(c) || "Unnamed contact";
  const rowBg = c.id === state.selectedContactId ? "rgba(255,255,255,0.08)" : "transparent";
  return `
  <div data-action="selectContact" data-id="${esc(c.id)}" style="display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0 10px 2px;border-radius:12px;cursor:pointer;background:${rowBg}">
    ${avatar({ name }, 36)}
    <div style="flex:1;min-width:0">
      <div style="font-size:15px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)}</div>
      <div style="font-size:12px;color:rgba(255,255,255,0.4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:3px">${esc(c.number || "")}</div>
    </div>
  </div>`;
}

// Matches by display name or number — the number check strips everything
// but digits from both the query and the contact's number first, so a
// search like "555 1234" or "(555)" still matches "+15551234" regardless of
// how either side is punctuated/spaced.
function filteredContacts() {
  const q = state.contactsQuery.trim().toLowerCase();
  if (!q) return state.contacts;
  const qDigits = q.replace(/\D/g, "");
  return state.contacts.filter((c) => {
    if (contactDisplayName(c).toLowerCase().includes(q)) return true;
    if (qDigits) return (c.number || "").replace(/\D/g, "").includes(qDigits);
    return (c.number || "").toLowerCase().includes(q);
  });
}

// Shared by the initial render and patchContactsResults (the live-typing
// path — see the `input` listener), same reasoning as
// renderMarketplaceResultsBody.
function renderContactsResultsBody(list) {
  if (state.contactsLoading) return `<div style="padding:12px 24px;font-size:13px;color:rgba(255,255,255,0.4)">Loading…</div>`;
  if (list.length === 0) {
    return `<div style="padding:40px 20px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35)">${
      state.contacts.length === 0 ? "No contacts yet" : "No contacts found"
    }</div>`;
  }
  return list.map(renderContactRow).join("");
}

function patchContactsResults() {
  const el = document.querySelector('[data-role="contactsResults"]');
  if (!el) return false;
  el.innerHTML = renderContactsResultsBody(filteredContacts());
  return true;
}

function renderContactsListPane() {
  const contacts = state.contacts;
  const list = filteredContacts();
  return `
  <div style="width:350px;flex-shrink:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 14px;flex-shrink:0">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px">
        <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Contacts</div>
        <div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3)">${contacts.length}</div>
        <div style="flex:1"></div>
        ${
          state.contactImportBusy
            ? iconSlot({ spinner: true })
            : iconSlot({ icon: uploadIcon(), title: "Import contacts from a .vcf file", action: "importContacts" })
        }
        ${
          state.contactExportBusy
            ? iconSlot({ spinner: true })
            : iconSlot({ icon: downloadIcon(), title: "Export all contacts to a .vcf file", action: "exportContacts", disabled: contacts.length === 0 })
        }
        <button data-action="addContact" title="New contact" style="background:#fff;color:#000;border:none;border-radius:8px;width:28px;height:28px;font-size:18px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;flex-shrink:0;margin-left:6px">+</button>
      </div>
      <input data-bind="contactsQuery" data-role="contactsSearchInput" value="${esc(state.contactsQuery)}" placeholder="Search contacts…" style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none">
    </div>
    <div data-role="contactsResults" data-scroll-key="contacts-list" style="flex:1;min-height:0;overflow-y:auto">${renderContactsResultsBody(list)}</div>
  </div>`;
}

function renderContactDetailPane() {
  if (!state.selectedContactId || !state.contactDetail) {
    return `
    <div style="flex:1;overflow-y:auto;position:relative">
      <div style="height:100%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.3);font-size:14px">Select a contact to view it, or create a new one</div>
    </div>`;
  }
  const c = state.contactDetail;
  const isNew = c.id === NEW_CONTACT_ID;
  const busy = !!state.contactBusy[c.id];
  const dirty = contactIsDirty();
  const saveDisabled = state.contactSaving || !dirty || !state.contactEditFirstName.trim() || !state.contactEditNumber.trim();
  const field = (label, bind, value, placeholder) => `
    <div style="margin-bottom:18px">
      <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:6px">${esc(label)}</div>
      <input data-bind="${bind}" data-contact-field="${bind}" value="${esc(value)}" placeholder="${esc(placeholder)}" style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none">
    </div>`;
  return `
  <div style="flex:1;overflow-y:auto;position:relative">
    <div style="padding:22px 48px 60px;max-width:480px">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em;margin-bottom:20px">${isNew ? "New Contact" : esc(contactDisplayName(c) || "Unnamed contact")}</div>
      ${field("First name", "contactEditFirstName", state.contactEditFirstName, "First name")}
      ${field("Last name", "contactEditLastName", state.contactEditLastName, "Last name (optional)")}
      ${field("Number", "contactEditNumber", state.contactEditNumber, "Phone number")}
      <div style="display:flex;align-items:center;gap:16px;margin-top:14px">
        <button data-action="saveContact" ${saveDisabled ? "disabled" : ""} style="background:${saveDisabled ? "rgba(255,255,255,0.1)" : "#fff"};color:${saveDisabled ? "rgba(255,255,255,0.4)" : "#000"};border:none;border-radius:8px;padding:9px 20px;font-size:13px;font-weight:600;cursor:${saveDisabled ? "default" : "pointer"}">${state.contactSaving ? "Saving…" : "Save"}</button>
        ${
          isNew
            ? ""
            : busy
            ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:rgba(255,255,255,0.3)">DELETING…</div>`
            : `<div data-action="deleteContact" data-id="${esc(c.id)}" style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:rgba(255,120,110,0.85);cursor:pointer;display:inline-block">DELETE CONTACT</div>`
        }
      </div>
    </div>
  </div>`;
}

function renderContactsView() {
  const light = state.light;
  let gateMessage = null;
  let gateColor = "rgba(255,255,255,0.45)";
  if (light.installed === false) {
    gateMessage = "The bundled Light CLI is missing or broken. Try reinstalling Light Phone Manager.";
    gateColor = "#f5a623";
  } else if (light.loggedIn === null) {
    gateMessage = "Checking your Light Account…";
  } else if (!light.loggedIn) {
    gateMessage = `Sign in to your Light Account in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> to manage contacts.`;
  } else if (light.devices.length > 1 && !light.selectedDeviceId) {
    gateMessage = `Multiple Light devices found on this account — choose one in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> before managing contacts.`;
    gateColor = "#f5a623";
  }

  if (gateMessage) {
    return `
    <div style="flex:1;overflow-y:auto">
      <div style="padding:22px 24px 8px"><div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Contacts</div></div>
      <div style="padding:8px 24px 60px;max-width:760px"><div style="font-size:13px;color:${gateColor};line-height:1.6">${gateMessage}</div></div>
    </div>`;
  }

  return `${renderContactsListPane()}${renderContactDetailPane()}`;
}

function currentMediaType() {
  return state.mediaTypes.find((t) => t.key === state.mediaKey) || { key: state.mediaKey, label: "Media", kind: "image" };
}

function currentMediaItems() {
  return state.media[state.mediaKey] || [];
}

function formatDuration(totalSeconds) {
  if (!isFinite(totalSeconds)) return "";
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return h > 0 ? `${h}:${mm}:${String(sec).padStart(2, "0")}` : `${mm}:${String(sec).padStart(2, "0")}`;
}

function renderMediaTile(p, i, kind) {
  if (kind === "video") {
    return `
    <div data-action="openMediaLightbox" data-index="${i}" style="position:relative;aspect-ratio:1;overflow:hidden;cursor:pointer;background:#111">
      <video data-video-tile src="${esc(p.url)}" muted preload="metadata" draggable="false" style="width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none"></video>
      <div data-duration-label style="position:absolute;left:0;right:0;bottom:6px;text-align:center;font-size:11px;font-weight:600;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,0.9);pointer-events:none"></div>
    </div>`;
  }
  return `
  <div data-action="openMediaLightbox" data-index="${i}" style="aspect-ratio:1;overflow:hidden;cursor:pointer;background:#111">
    ${
      p.hasThumb
        ? `<img src="${esc(p.thumbUrl)}" loading="lazy" draggable="false" style="width:100%;height:100%;object-fit:cover;display:block;-webkit-user-drag:none">`
        : "" // thumbnail still being generated in the background — an empty tile beats decoding the full-res original just to show it small
    }
  </div>`;
}

// The media header's status line: live backup progress while files are
// being copied, otherwise where backups go.
function backupStatusHtml(hasDir) {
  const p = state.backupProgress;
  if (p) {
    return `<span style="color:#fff;font-weight:600">Backing up ${esc(p.label.toLowerCase())}… ${p.done} of ${p.total}</span>`;
  }
  return hasDir ? `Backing up to <span style="color:#fff;font-weight:600">${esc(state.mediaBackupDir)}</span>` : "No backup folder set";
}

function patchBackupProgress() {
  const el = document.querySelector("[data-backup-progress]");
  if (el) el.innerHTML = backupStatusHtml(!!state.mediaBackupDir);
}

function renderMediaView() {
  const mediaType = currentMediaType();
  const items = currentMediaItems();
  const notConnected = state.device.status !== "connected";
  const hasDir = !!state.mediaBackupDir;

  let body;
  if (!hasDir) {
    body = `
    <div style="flex:1;display:flex;align-items:center;justify-content:center">
      <div style="text-align:center;max-width:360px">
        <div style="font-size:15px;font-weight:600;color:#fff;margin-bottom:8px">No backup folder set</div>
        <div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.6;margin-bottom:18px">Choose a folder on this PC and your Light Phone 3's photos, screenshots, and videos will be copied there automatically every time it's connected.</div>
        <button data-action="chooseMediaBackupDir" style="background:#fff;color:#000;border:none;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;cursor:pointer">Choose Folder…</button>
      </div>
    </div>`;
  } else if (items.length === 0) {
    body = `
    <div style="flex:1;display:flex;align-items:center;justify-content:center">
      <div style="text-align:center;font-size:13px;color:rgba(255,255,255,0.35);max-width:320px;line-height:1.6">
        ${
          state.backupProgress
            ? `Backing up from your Light Phone… ${esc(mediaType.label.toLowerCase())} will appear here as they're copied.`
            : notConnected
            ? `No ${esc(mediaType.label.toLowerCase())} backed up yet — connect your Light Phone 3 to back them up.`
            : "Nothing found yet. Try Back up now."
        }
      </div>
    </div>`;
  } else {
    body = `
    <div style="flex:1;overflow-y:auto;padding:0 24px">
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:0">
        ${items.map((p, i) => renderMediaTile(p, i, mediaType.kind)).join("")}
      </div>
    </div>`;
  }

  return `
  <div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;position:relative">
    <div style="padding:22px 24px 16px;display:flex;align-items:center;gap:18px;flex-shrink:0">
      <div style="display:flex;align-items:baseline;gap:8px;flex-shrink:0">
        <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">${esc(mediaType.label)}</div>
        <div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3)">${items.length}</div>
      </div>
      <div style="flex:1"></div>
      <div style="display:flex;align-items:center;gap:14px;min-width:0">
        <div data-backup-progress style="min-width:0;font-size:12px;color:rgba(255,255,255,0.45);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${hasDir ? esc(state.mediaBackupDir) : ""}">
          ${backupStatusHtml(hasDir)}
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-shrink:0">
          ${
            hasDir
              ? `<button data-action="openMediaBackupFolder" style="background:transparent;border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:12px;font-weight:600;padding:6px 12px;border-radius:6px;cursor:pointer">Open Folder</button>`
              : ""
          }
          <button data-action="chooseMediaBackupDir" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:12px;cursor:pointer;text-decoration:underline;padding:0">${hasDir ? "Change…" : "Choose Folder…"}</button>
          ${
            hasDir
              ? (() => {
                  const busy = state.backupRunning || !!state.backupProgress;
                  return `<button data-action="backupMediaNow" ${notConnected || busy ? "disabled" : ""} style="background:transparent;border:1px solid rgba(255,255,255,0.2);color:${notConnected || busy ? "rgba(255,255,255,0.3)" : "#fff"};font-size:12px;font-weight:600;padding:6px 12px;border-radius:6px;cursor:${notConnected || busy ? "default" : "pointer"}">${busy ? "Backing up…" : "Back up now"}</button>`;
                })()
              : ""
          }
        </div>
      </div>
    </div>
    ${body}
  </div>`;
}

// Generic — reads only state.lightbox, not any particular gallery's own
// state, so it works the same for the Media views and the Marketplace
// screenshot gallery (see openMediaLightbox/openMarketplaceLightbox). Called
// once from the shared overlay list in render(), not per-view, so it stays
// on screen (and keyboard nav keeps working) across whatever's underneath.
const LIGHTBOX_INFO_WIDTH = 320;

function renderLightbox() {
  const lb = state.lightbox;
  if (!lb) return "";
  const item = lb.items[lb.index];
  if (!item) return "";
  const isVideo = item.kind === "video";
  // The Details panel is only for gallery files (they have a mediaKey);
  // Marketplace screenshots have nothing to show there.
  const hasInfo = !!item.mediaKey;
  const infoOpen = hasInfo && state.lightboxInfoOpen;
  const panelW = infoOpen ? LIGHTBOX_INFO_WIDTH : 0;
  const maxW = infoOpen ? `calc(100vw - ${panelW + 140}px)` : "88vw";
  const border = item.bordered ? "border:1px solid rgba(255,255,255,0.5);" : "";
  const mediaEl = isVideo
    ? `<video data-lightbox-img data-action="lightboxNoop" src="${esc(item.url)}" controls autoplay style="max-width:${maxW};max-height:80vh;background:#000;${border}border-radius:8px;box-shadow:0 20px 60px rgba(0,0,0,0.6)"></video>`
    : `<img data-lightbox-img data-action="lightboxNoop" src="${esc(item.url)}" style="max-width:${maxW};max-height:80vh;object-fit:contain;${border}border-radius:8px;box-shadow:0 20px 60px rgba(0,0,0,0.6)">`;
  const iconBtn = "position:absolute;top:20px;background:transparent;border:none;cursor:pointer;line-height:1;padding:6px;border-radius:6px";
  const infoIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;
  return `
  <div data-lightbox data-action="closeLightbox" style="position:fixed;inset:0;background:rgba(0,0,0,0.92);display:flex;align-items:center;justify-content:center;padding-right:${panelW}px;z-index:30">
    ${mediaEl}
    ${
      infoOpen
        ? `<div data-lightbox-info data-action="lightboxNoop" style="position:absolute;top:0;right:0;bottom:0;width:${panelW}px;background:#0a0a0a;border-left:1px solid rgba(255,255,255,0.08);overflow-y:auto;padding:68px 22px 24px;cursor:default">${renderMediaInfoContent(item)}</div>`
        : ""
    }
    ${
      hasInfo
        ? `<button data-action="toggleLightboxInfo" title="${infoOpen ? "Hide details" : "Show details"} (I)" style="${iconBtn};right:64px;display:flex;color:${infoOpen ? "#fff" : "rgba(255,255,255,0.7)"};background:${infoOpen ? "rgba(255,255,255,0.12)" : "transparent"}">${infoIcon}</button>`
        : ""
    }
    <button data-action="closeLightbox" title="Close" style="${iconBtn};right:24px;color:rgba(255,255,255,0.7);font-size:20px">&#10005;</button>
    ${lb.items.length > 1 ? `<button data-action="lightboxPrev" title="Previous" style="position:absolute;left:20px;top:50%;transform:translateY(-50%);background:transparent;border:none;color:rgba(255,255,255,0.7);font-size:28px;cursor:pointer;padding:10px">&#8249;</button>` : ""}
    ${lb.items.length > 1 ? `<button data-action="lightboxNext" title="Next" style="position:absolute;right:${panelW + 20}px;top:50%;transform:translateY(-50%);background:transparent;border:none;color:rgba(255,255,255,0.7);font-size:28px;cursor:pointer;padding:10px">&#8250;</button>` : ""}
    ${!isVideo && item.name && !infoOpen ? `<div data-lightbox-caption data-action="lightboxNoop" style="position:absolute;bottom:22px;left:50%;transform:translateX(-50%);font-size:12px;color:rgba(255,255,255,0.55)">${esc(item.name)}</div>` : ""}
  </div>`;
}

// ---------- gallery file details (lightbox Details panel) ----------

// Per-session cache of what main's mediaInfo.js read for each file, keyed
// "<mediaKey>/<name>": the info object, or { error } if it couldn't be read.
const mediaInfoCache = new Map();
const mediaInfoPending = new Set();

function mediaInfoKey(item) {
  return `${item.mediaKey}/${item.name}`;
}

// Fetches the current lightbox item's details if the panel is open and they
// aren't cached yet, then patches the panel in place once they arrive.
function ensureLightboxMediaInfo() {
  const lb = state.lightbox;
  const item = lb && lb.items[lb.index];
  if (!item || !item.mediaKey || !state.lightboxInfoOpen) return;
  const key = mediaInfoKey(item);
  if (mediaInfoCache.has(key) || mediaInfoPending.has(key)) return;
  mediaInfoPending.add(key);
  window.api
    .mediaInfo(item.mediaKey, item.name)
    .then((info) => mediaInfoCache.set(key, info))
    .catch((err) => mediaInfoCache.set(key, { error: err.message || "Couldn't read this file's details." }))
    .finally(() => {
      mediaInfoPending.delete(key);
      patchLightboxInfo();
    });
}

function patchLightboxInfo() {
  const lb = state.lightbox;
  const item = lb && lb.items[lb.index];
  const panel = document.querySelector("[data-lightbox-info]");
  if (item && panel) panel.innerHTML = renderMediaInfoContent(item);
}

function formatFileSize(bytes) {
  if (!isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

// "2026-06-05T18:02:10" is wall-clock time (see mediaInfo.js), so build the
// Date from its parts in local time rather than letting Date parse/shift it.
function parseWallClock(s) {
  const m = typeof s === "string" && s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

function formatExposure(t) {
  if (t >= 1) return `${Math.round(t * 10) / 10} s`;
  return `1/${Math.round(1 / t)} s`;
}

function trimNumber(n, digits = 1) {
  return String(Math.round(n * 10 ** digits) / 10 ** digits);
}

function renderMediaInfoContent(item) {
  const info = mediaInfoCache.get(mediaInfoKey(item));
  const heading = `<div style="font-size:15px;font-weight:700;color:#fff;margin-bottom:18px">Details</div>`;
  if (!info) return `${heading}<div style="font-size:13px;color:rgba(255,255,255,0.4)">Reading file…</div>`;
  if (info.error) return `${heading}<div style="font-size:13px;color:#f5a623;line-height:1.5">${esc(info.error)}</div>`;

  const section = (title, rows) => {
    const body = rows.filter((r) => r && r[1]).map(([label, value]) => `
      <div style="display:flex;gap:12px;padding:5px 0;font-size:13px;line-height:1.45">
        <div style="width:84px;flex-shrink:0;color:rgba(255,255,255,0.45)">${label}</div>
        <div style="flex:1;min-width:0;color:#fff;overflow-wrap:anywhere">${value}</div>
      </div>`).join("");
    return body
      ? `<div style="margin-bottom:20px"><div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(255,255,255,0.4);margin-bottom:6px">${title}</div>${body}</div>`
      : "";
  };

  // When it was taken, big at the top — the thing people most often want.
  let taken = "";
  const d = parseWallClock(info.takenAt);
  if (d) {
    const date = d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const zone = info.takenAtOffset ? ` <span style="color:rgba(255,255,255,0.45)">(UTC${esc(info.takenAtOffset)})</span>` : "";
    const note =
      info.takenAtSource === "filename"
        ? "Based on the file name. The file itself doesn't record when it was taken."
        : info.takenAtSource === "file"
        ? "Based on the file's date. The file doesn't record when it was taken."
        : "";
    taken = `
      <div style="margin-bottom:22px">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(255,255,255,0.4);margin-bottom:6px">${item.kind === "video" ? "Recorded" : "Taken"}</div>
        <div style="font-size:15px;font-weight:600;color:#fff">${esc(date)}</div>
        <div style="font-size:13px;color:rgba(255,255,255,0.75);margin-top:2px">${esc(time)}${zone}</div>
        ${note ? `<div style="font-size:11.5px;color:rgba(255,255,255,0.35);margin-top:6px;line-height:1.45">${note}</div>` : ""}
      </div>`;
  }

  const dims = info.width && info.height ? `${info.width} × ${info.height}` : "";
  const mp = info.width && info.height && item.kind !== "video" ? ` <span style="color:rgba(255,255,255,0.45)">· ${trimNumber((info.width * info.height) / 1e6)} MP</span>` : "";
  const file = section("File", [
    ["Name", esc(info.name)],
    [item.kind === "video" ? "Resolution" : "Dimensions", dims ? `${dims}${mp}` : ""],
    ["Size", esc(formatFileSize(info.size))],
    ["Format", esc(info.format || "")],
  ]);

  let video = "";
  if (item.kind === "video") {
    const fps = info.frameRate ? (Math.abs(info.frameRate - Math.round(info.frameRate)) < 0.2 ? Math.round(info.frameRate) : trimNumber(info.frameRate, 2)) : null;
    const bitrate = info.bitrate ? (info.bitrate >= 1e6 ? `${trimNumber(info.bitrate / 1e6)} Mbps` : `${Math.round(info.bitrate / 1e3)} kbps`) : "";
    const audio = info.audioCodec ? `${info.audioCodec}${info.audioSampleRate ? ` · ${trimNumber(info.audioSampleRate / 1000)} kHz` : ""}` : "";
    video = section("Video", [
      ["Length", info.durationSec ? esc(formatDuration(info.durationSec)) : ""],
      ["Frame rate", fps ? `${fps} fps` : ""],
      ["Codec", esc(info.videoCodec || "")],
      ["Audio", esc(audio)],
      ["Bitrate", esc(bitrate)],
    ]);
  }

  const settings = [
    info.fNumber ? `ƒ/${trimNumber(info.fNumber)}` : "",
    info.exposureTime ? formatExposure(info.exposureTime) : "",
    info.iso ? `ISO ${info.iso}` : "",
  ].filter(Boolean).join(" · ");
  const focal = info.focalLength
    ? `${trimNumber(info.focalLength)} mm${info.focalLength35 ? ` <span style="color:rgba(255,255,255,0.45)">(${info.focalLength35} mm equiv.)</span>` : ""}`
    : "";
  const camera = section("Camera", [
    ["Camera", esc(info.camera || "")],
    ["Lens", esc(info.lens || "")],
    ["Settings", esc(settings)],
    ["Focal length", focal],
    ["Flash", typeof info.flash === "boolean" ? (info.flash ? "Fired" : "Off") : ""],
    ["Software", esc(info.software || "")],
  ]);

  let location = "";
  if (info.location) {
    const { lat, lon, altitude } = info.location;
    location = `
      <div style="margin-bottom:20px">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(255,255,255,0.4);margin-bottom:6px">Location</div>
        <div style="font-size:13px;color:#fff">${lat.toFixed(5)}, ${lon.toFixed(5)}</div>
        ${typeof altitude === "number" ? `<div style="font-size:12px;color:rgba(255,255,255,0.45);margin-top:2px">Altitude ${Math.round(altitude)} m</div>` : ""}
        <button data-action="openMediaLocation" data-lat="${lat}" data-lon="${lon}" style="margin-top:10px;background:transparent;border:1px solid rgba(255,255,255,0.25);color:#fff;font-size:12px;font-weight:600;padding:6px 12px;border-radius:6px;cursor:pointer">Open in Map</button>
      </div>`;
  }

  const showBtn = `<button data-action="showMediaInFolder" data-key="${esc(item.mediaKey)}" data-name="${esc(item.name)}" style="background:transparent;border:1px solid rgba(255,255,255,0.25);color:#fff;font-size:12px;font-weight:600;padding:7px 14px;border-radius:6px;cursor:pointer">Show in Folder</button>`;

  return `${heading}${taken}${file}${video}${camera}${location}${showBtn}`;
}

// Swaps the lightbox's <img> src/caption in place instead of going through
// the usual full setState()/render() — that tears down and rebuilds the
// entire tool, including the lightbox's own <img>, which visibly flashes to
// black between photos while the new element decodes. Returns false (so the
// caller can fall back to a normal render) if the lightbox isn't currently
// in the DOM to patch, or the current item is a video — a playing <video>
// needs a fresh element (new src, restart playback) rather than an in-place
// swap, so that case just re-renders normally.
// Mirrors the disabled/style logic in renderNoteDetailPane's Save button —
// kept in sync manually since this exists specifically to update that
// button without going through render() (see the `input` listener).
function patchNoteSaveButton() {
  const btn = document.querySelector('[data-action="saveNote"]');
  if (!btn || !state.noteDetail) return false;
  const disabled = state.noteDetail.noteType === "audio" || state.noteSaving || !noteIsDirty();
  btn.disabled = disabled;
  btn.style.background = disabled ? "rgba(255,255,255,0.1)" : "#fff";
  btn.style.color = disabled ? "rgba(255,255,255,0.4)" : "#000";
  btn.style.cursor = disabled ? "default" : "pointer";
  return true;
}

// Mirrors renderContactDetailPane's Save button, same reasoning as
// patchNoteSaveButton above.
function patchContactSaveButton() {
  const btn = document.querySelector('[data-action="saveContact"]');
  if (!btn || !state.contactDetail) return false;
  const disabled = state.contactSaving || !contactIsDirty() || !state.contactEditFirstName.trim() || !state.contactEditNumber.trim();
  btn.disabled = disabled;
  btn.style.background = disabled ? "rgba(255,255,255,0.1)" : "#fff";
  btn.style.color = disabled ? "rgba(255,255,255,0.4)" : "#000";
  btn.style.cursor = disabled ? "default" : "pointer";
  return true;
}

function patchLightboxImage() {
  const lb = state.lightbox;
  if (!lb) return false;
  const item = lb.items[lb.index];
  if (!item || item.kind === "video") return false;
  const overlay = document.querySelector("[data-lightbox]");
  if (!overlay) return false;
  const img = overlay.querySelector("[data-lightbox-img]");
  const caption = overlay.querySelector("[data-lightbox-caption]");
  if (img) img.src = item.url;
  if (caption) caption.textContent = item.name || "";
  patchLightboxInfo();
  ensureLightboxMediaInfo();
  return true;
}

// loadedmetadata doesn't bubble, so delegated click/input listeners can't
// catch it — wire each video tile directly after every render instead.
function wireVideoDurations() {
  document.querySelectorAll("[data-video-tile]").forEach((video) => {
    video.addEventListener(
      "loadedmetadata",
      () => {
        const label = video.parentElement && video.parentElement.querySelector("[data-duration-label]");
        if (label) label.textContent = formatDuration(video.duration);
      },
      { once: true }
    );
  });
}

const DROPZONE_IDLE = { borderColor: "rgba(255,255,255,0.15)", background: "transparent" };
const DROPZONE_OVER = { borderColor: "rgba(255,255,255,0.5)", background: "rgba(255,255,255,0.04)" };

function setDropzoneStyle(zone, styles) {
  zone.style.borderColor = styles.borderColor;
  zone.style.background = styles.background;
}

// Drag-and-drop listeners for the Install screen's own drop zone. Attached
// fresh after every render (the element itself is torn down and recreated
// each time, same as everything else in this tool) rather than delegated,
// since dragenter/dragover/drop need to be scoped to just this one element —
// this used to be wired to the whole window, which meant dragging anything
// (e.g. a photo on the Media screen) anywhere in the tool was treated as a
// potential APK install.
//
// The hover style is applied directly to the element (not via
// setState()/render()) — going through a full re-render mid-drag replaces
// the drop zone with a new DOM node while the browser's drag session is
// still tracking the old one, which makes it drop the drag entirely and the
// final "drop" event never fires.
function wireInstallDropZone() {
  const zone = document.querySelector("[data-install-dropzone]");
  if (!zone) return;
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    setDropzoneStyle(zone, DROPZONE_OVER);
  });
  zone.addEventListener("dragleave", (e) => {
    if (e.target === zone || !zone.contains(e.relatedTarget)) {
      setDropzoneStyle(zone, DROPZONE_IDLE);
    }
  });
  zone.addEventListener("drop", async (e) => {
    e.preventDefault();
    setDropzoneStyle(zone, DROPZONE_IDLE);
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.(apk|apkm|xapk|apks)$/i.test(file.name)) {
      showToast("Drop an .apk, .apkm, .xapk or .apks file");
      return;
    }
    const filePath = window.api.getPathForFile(file);
    await inspectAndShowDrop(filePath);
  });
}

// Drag-and-drop here is scoped to this screen's own drop zone (wired up in
// wireInstallDropZone, after each render) — not the whole window. Dragging
// a file anywhere else in the tool (e.g. an image over the Media grids)
// doesn't trigger anything.
function renderInstallView() {
  return `
  <div style="flex:1;overflow-y:auto;display:flex;flex-direction:column">
    <div style="padding:22px 24px 16px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Install APK</div>
    </div>
    <div style="flex:1;padding:0 24px 24px">
      <div data-install-dropzone style="height:100%;border:2px dashed ${DROPZONE_IDLE.borderColor};background:${DROPZONE_IDLE.background};border-radius:16px;display:flex;align-items:center;justify-content:center;transition:border-color 0.15s,background 0.15s">
        <div style="text-align:center;max-width:360px">
          <div style="font-size:15px;font-weight:600;color:#fff;margin-bottom:8px">Drop an APK here</div>
          <div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.6;margin-bottom:18px">Supports .apk plus split bundles (.apkm, .xapk, .apks). Or browse for a file on this PC. If it matches a tracked repo it'll update that tool; otherwise it's added as a sideloaded tool.</div>
          <button data-action="pickApkFile" style="background:#fff;color:#000;border:none;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;cursor:pointer">Browse…</button>
        </div>
      </div>
    </div>
  </div>`;
}

// LightOS's own toggle style: a small circle joined to a line — hollow with
// the circle on the left when off, filled with the circle slid to the right
// end when on. `checked === null` means "unknown" (no device connected yet)
// — shown off-but-disabled rather than guessing a state.
function renderToggleSwitch({ checked, disabled, busy }) {
  const on = !!checked;
  // The knob's own fill is white when on, so its spinner needs to be dark to
  // stay visible against it — and the reverse when off (transparent knob).
  const spinner = on
    ? `<div style="width:9px;height:9px;border-radius:50%;border:2px solid rgba(0,0,0,0.25);border-top-color:#000;animation:lp-spin 0.6s linear infinite"></div>`
    : `<div style="width:9px;height:9px;border-radius:50%;border:2px solid rgba(255,255,255,0.25);border-top-color:#fff;animation:lp-spin 0.6s linear infinite"></div>`;
  const circle = `<div style="width:14px;height:14px;border-radius:50%;flex-shrink:0;box-sizing:border-box;border:2px solid #fff;background:${on ? "#fff" : "transparent"};display:flex;align-items:center;justify-content:center">${busy ? spinner : ""}</div>`;
  const line = `<div style="flex:1;height:2px;background:#fff;opacity:${on ? 1 : 0.5}"></div>`;
  return `
  <div style="position:relative;flex-shrink:0;width:34px;height:16px;display:flex;align-items:center">
    ${on ? `${line}${circle}` : `${circle}${line}`}
  </div>`;
}

function renderToggleRow({ title, description, checked, action, disabled, busy }) {
  return `
  <div ${disabled ? "" : `data-action="${action}"`} style="display:flex;align-items:center;gap:16px;padding:20px 0;border-bottom:1px solid rgba(255,255,255,0.08);cursor:${disabled ? "default" : "pointer"};opacity:${disabled ? 0.4 : 1}">
    ${renderToggleSwitch({ checked, disabled, busy })}
    <div style="min-width:0">
      <div style="font-size:17px;font-weight:700;color:#fff">${esc(title)}</div>
      ${description ? `<div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.5;margin-top:4px">${esc(description)}</div>` : ""}
    </div>
  </div>`;
}

// Settings is a tabbed screen: the Light Phone's own OS settings, this app's
// own settings (Light account + updates), and About. The tab bar lives in
// renderSettingsView; each tab's body is its own function below.
const SETTINGS_TABS = [
  { id: "light", label: "Light Phone" },
  { id: "manager", label: "Light Phone Manager" },
  { id: "about", label: "About" },
];

function renderSettingsView() {
  const tab = SETTINGS_TABS.some((t) => t.id === state.settingsTab) ? state.settingsTab : "light";
  const body = tab === "manager" ? renderManagerSettingsTab() : tab === "about" ? renderAboutContent() : renderLightPhoneSettingsTab();
  return `
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 0;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Settings</div>
      <div style="display:flex;gap:26px;margin-top:18px;border-bottom:1px solid rgba(255,255,255,0.1)">
        ${SETTINGS_TABS.map(
          (t) =>
            `<div data-action="selectSettingsTab" data-tab="${t.id}" style="padding:0 0 10px;margin-bottom:-1px;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap;color:${
              t.id === tab ? "#fff" : "rgba(255,255,255,0.45)"
            };border-bottom:2px solid ${t.id === tab ? "#fff" : "transparent"}">${t.label}</div>`
        ).join("")}
      </div>
    </div>
    <div data-scroll-key="settings-${tab}" style="flex:1;min-height:0;overflow-y:auto">
      <div style="padding:12px 24px 60px;max-width:640px">
        ${body}
      </div>
    </div>
  </div>`;
}

// Default launcher picker: every home-screen app found on the phone, with the
// current default selected. Picking one sets it as the default and switches
// the phone to it right away.
function renderLauncherRow(notConnected) {
  const { list, current, loading, busy } = state.launchers;
  const options = list.map((l) => ({ value: l.component, label: l.label }));
  let control;
  if (notConnected) {
    control = `<div style="font-size:13px;color:rgba(255,255,255,0.4)">—</div>`;
  } else if (loading && !list.length) {
    control = `<div style="font-size:13px;color:rgba(255,255,255,0.4)">Detecting…</div>`;
  } else if (!list.length) {
    control = `<div style="font-size:13px;color:rgba(255,255,255,0.4)">None found</div>`;
  } else {
    // Nothing set as default (Android would show its own picker) → no label.
    const value = options.some((o) => o.value === current) ? current : "";
    const dropdown = renderDropdown({
      id: "launcher",
      action: "setLauncher",
      value,
      options: value ? options : [{ value: "", label: "Not set" }, ...options],
      minWidth: 180,
    });
    control = busy ? `<div style="opacity:0.4;pointer-events:none">${dropdown}</div>` : dropdown;
  }
  return `
  <div style="display:flex;align-items:center;gap:16px;padding:20px 0;border-bottom:1px solid rgba(255,255,255,0.08);${notConnected ? "opacity:0.4;" : ""}">
    <div style="min-width:0;flex:1">
      <div style="font-size:17px;font-weight:700;color:#fff">Launcher</div>
      <div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.5;margin-top:4px">Choose which home screen the Light Phone uses. Detects installed launchers and switches to the one you pick.</div>
    </div>
    ${control}
  </div>`;
}

function renderLightPhoneSettingsTab() {
  const notConnected = state.device.status !== "connected";
  const os = state.osSettings;
  const busy = state.osSettingsBusy;
  // LightOS keeps running with whatever Show External Tools was set to at
  // last boot — a settings put takes effect immediately in the settings
  // database, but not in the already-running process — so only point at a
  // reboot when the current value has actually drifted from that baseline.
  const baseline = state.osSettingsBaseline;
  const needsReboot = baseline != null && os.showExternalTools !== baseline.showExternalTools;
  return `
      ${notConnected ? `<div style="font-size:12px;color:#f5a623;margin-bottom:8px">Connect your Light Phone 3 to view and change these settings.</div>` : ""}
      ${renderToggleRow({
        title: "OS Animations",
        description: "Turns system animations on or off.",
        checked: os.animationsOn,
        action: "toggleAnimations",
        disabled: notConnected || busy.animations,
        busy: busy.animations,
      })}
      ${renderToggleRow({
        title: "Show External Tools in LightOS",
        description: "Allows viewing sideloaded tools inside LightOS.",
        checked: os.showExternalTools,
        action: "toggleShowExternalTools",
        disabled: notConnected || busy.showExternalTools,
        busy: busy.showExternalTools,
      })}
      ${
        !notConnected && os.chromiumAvailable === false
          ? ""
          : renderToggleRow({
              title: "Hide Chromium Browser",
              description: "Completely removes the Chromium browser app from the Light Phone's app list. Its data isn't lost — turn this off to restore it.",
              checked: os.chromiumHidden,
              action: "toggleChromiumHidden",
              disabled: notConnected || busy.chromium || os.chromiumAvailable === false,
              busy: busy.chromium,
            })
      }
      ${renderLauncherRow(notConnected)}
      ${
        needsReboot
          ? `<div style="padding-top:22px">
              <button data-action="rebootDevice" ${state.deviceRebooting ? "disabled" : ""} style="background:transparent;border:1px solid rgba(255,255,255,0.3);color:#fff;font-size:14px;font-weight:600;padding:9px 18px;border-radius:8px;cursor:${state.deviceRebooting ? "default" : "pointer"}">${state.deviceRebooting ? "Rebooting…" : "Reboot Light Phone"}</button>
              <div style="font-size:12px;color:rgba(255,255,255,0.45);margin-top:10px">Some setting changes require a device reboot to take effect.</div>
            </div>`
          : ""
      }
  `;
}

// This app's own settings: the Light account login, then updates.
//
// Every group here has the same shape — a small section label, then one card
// whose rows are separated by dividers, controls on the right — so the two
// sections read as siblings instead of two different styles.
function renderSettingsCard(label, rows) {
  return `
  <div style="margin-bottom:30px">
    <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:10px">${esc(label)}</div>
    <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:14px">
      ${rows.map((row, i) => `<div style="padding:18px 20px;${i > 0 ? "border-top:1px solid rgba(255,255,255,0.08)" : ""}">${row}</div>`).join("")}
    </div>
  </div>`;
}

// Title + muted description on the left, the control on the right.
function renderSettingsRow({ title, description, control }) {
  return `
  <div style="display:flex;align-items:center;gap:16px">
    <div style="min-width:0;flex:1">
      <div style="font-size:16px;font-weight:700;color:#fff">${title}</div>
      ${description ? `<div style="font-size:13px;color:rgba(255,255,255,0.5);line-height:1.5;margin-top:4px">${description}</div>` : ""}
    </div>
    ${control}
  </div>`;
}

function renderManagerSettingsTab() {
  const autoToggle = renderSettingsRow({
    title: "Automatic Updates",
    description: "Check for updates when the app starts, and ask before installing.",
    control: `<div ${state.autoUpdateToggleBusy ? "" : `data-action="toggleAutoUpdate"`} style="flex-shrink:0;cursor:${state.autoUpdateToggleBusy ? "default" : "pointer"};opacity:${state.autoUpdateToggleBusy ? 0.4 : 1}">${renderToggleSwitch({
      checked: state.autoUpdateEnabled,
      disabled: state.autoUpdateToggleBusy,
      busy: state.autoUpdateToggleBusy,
    })}</div>`,
  });
  return `
      ${renderSettingsCard("Light Account", renderLightAccountRows())}
      ${renderSettingsCard("Updates", [renderVersionRow(), autoToggle])}
  `;
}

// Returns the rows of the Light Account card (see renderManagerSettingsTab).
function renderLightAccountRows() {
  const light = state.light;
  let body;

  if (light.installed === false) {
    body = `<div style="font-size:13px;color:#f5a623;line-height:1.6">The bundled Light CLI is missing or broken. Try reinstalling Light Phone Manager.</div>`;
  } else if (light.loggedIn === null) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.4)">Checking…</div>`;
  } else if (!light.loggedIn) {
    // autocomplete hints tell the OS/password manager these are real login
    // fields (so it can offer to fill/save them the same as any other app);
    // the password value itself never leaves this form except in the single
    // ipcRenderer.invoke call submitLightLogin makes, and is cleared from
    // state right after.
    body = `
    <div style="max-width:360px">
      <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:6px">Email</div>
      <input data-bind="lightEmail" data-action="submitOnEnter" type="email" autocomplete="username" value="${esc(state.lightEmail)}" ${state.lightLoginBusy ? "disabled" : ""} style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none;margin-bottom:16px">
      <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:6px">Password</div>
      <input data-bind="lightPassword" data-action="submitOnEnter" type="password" autocomplete="current-password" value="${esc(state.lightPassword)}" ${state.lightLoginBusy ? "disabled" : ""} style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none;margin-bottom:18px">
      ${state.lightLoginError ? `<div style="font-size:12px;color:#f5a623;margin-bottom:12px">${esc(state.lightLoginError)}</div>` : ""}
      <button data-action="submitLightLogin" ${state.lightLoginBusy ? "disabled" : ""} style="background:#fff;color:#000;border:none;border-radius:8px;padding:9px 18px;font-size:14px;font-weight:600;cursor:${state.lightLoginBusy ? "default" : "pointer"}">${state.lightLoginBusy ? "Signing in…" : "Sign In"}</button>
      <div style="font-size:12px;color:rgba(255,255,255,0.35);margin-top:12px;line-height:1.5">Your password is sent straight to the Light CLI to sign in and is never stored by this tool. The CLI keeps you signed in on its own for about 30 days.</div>
    </div>`;
  } else {
    // light.devices is already filtered to TLP301 (Light Phone 3) and
    // auto-selected when there's only one — see onlyTlp301/autoSelectDeviceId
    // in main.js. This only needs to render a picker at all once that still
    // leaves more than one candidate.
    const multiDevice = light.devices.length > 1;
    const selected = light.devices.find((d) => d.deviceId === light.selectedDeviceId);
    const who = selected ? esc(selected.phoneNumber || selected.serialNumber || "") : "";
    const logoutBtn = `<button data-action="lightLogout" ${state.lightLogoutBusy ? "disabled" : ""} style="flex-shrink:0;background:transparent;border:1px solid rgba(255,255,255,0.3);color:#fff;font-size:13px;font-weight:600;padding:8px 14px;border-radius:8px;cursor:${state.lightLogoutBusy ? "default" : "pointer"};white-space:nowrap">${state.lightLogoutBusy ? "Signing out…" : "Log Out"}</button>`;
    const signedInRow = renderSettingsRow({
      title: who || "Signed in",
      description: who ? "Signed in" : "",
      control: logoutBtn,
    });
    // A second row, only when more than one Light device is on the account.
    const deviceRow = multiDevice
      ? `<div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:8px">Device</div>
         <select data-action="selectLightDevice" ${state.lightDeviceSelectBusy ? "disabled" : ""} style="width:100%;background:#111;border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:14px;padding:8px 10px;border-radius:8px;outline:none">
           <option value="" ${!light.selectedDeviceId ? "selected" : ""} disabled>Choose a device…</option>
           ${light.devices
             .map(
               (d) =>
                 `<option value="${esc(d.deviceId)}" ${d.deviceId === light.selectedDeviceId ? "selected" : ""}>${esc(d.phoneNumber || d.serialNumber || d.deviceId)}${d.sku ? ` · ${esc(d.sku)}` : ""}</option>`
             )
             .join("")}
         </select>`
      : null;
    return deviceRow ? [signedInRow, deviceRow] : [signedInRow];
  }

  return [body];
}

function attributionRow({ name, note, url }) {
  return `
  <div style="padding:16px 0;border-bottom:1px solid rgba(255,255,255,0.08)">
    <div style="font-size:15px;font-weight:700;color:#fff">${esc(name)}</div>
    <div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.5;margin-top:4px">${note}</div>
    ${
      url
        ? `<div style="font-size:13px;margin-top:4px"><span data-action="openRepoUrl" data-url="${esc(url)}" style="color:rgba(255,255,255,0.6);cursor:pointer;text-decoration:underline">${esc(url)}</span></div>`
        : ""
    }
  </div>`;
}

// Text for whatever updater.js's checkForUpdates last reported (see its
// `send()` calls and the onUpdateStatus subscription below) — null once
// there's nothing worth a status line yet (no check has run this session).
function updateStatusText() {
  const s = state.updateStatus;
  if (!s) return null;
  switch (s.state) {
    case "checking":
      return "Checking for updates…";
    case "available":
      return "A newer version is available.";
    case "downloading":
      return `Downloading${s.version ? ` ${displayVersion(s.version)}` : ""}…${s.percent != null ? ` ${s.percent}%` : ""}`;
    case "installing":
      return `Installing${s.version ? ` ${displayVersion(s.version)}` : ""} — restarting…`;
    case "up-to-date":
      return "You're up to date.";
    case "error":
      return `Update check failed: ${s.message || "unknown error"}`;
    default:
      return null;
  }
}

// "v1.2.0" -> "1.2.0" — release tags carry a leading "v", the app's own
// version doesn't; show them the same way.
function displayVersion(v) {
  return String(v || "").replace(/^v/i, "");
}

// Popup driven entirely by what updater.js last pushed (state.updateStatus):
// asks first ("available"), then shows live download progress, then the
// restart notice. Nothing is downloaded until "Update" is clicked.
function renderUpdateModal() {
  const s = state.updateStatus;
  if (!state.updateModalOpen || !s) return "";
  const v = displayVersion(s.version);
  const btn = (action, label, primary) =>
    primary
      ? `<button data-action="${action}" style="background:#fff;color:#000;border:none;border-radius:7px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer">${label}</button>`
      : `<button data-action="${action}" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:13px;font-weight:600;padding:8px 14px;cursor:pointer">${label}</button>`;
  let title;
  let body;
  let footer = "";
  if (s.state === "available") {
    title = "Update available";
    body = `<div style="font-size:14px;color:rgba(255,255,255,0.7);line-height:1.55">Light Phone Manager <b style="color:#fff">${esc(v)}</b> is available — you're on ${esc(state.currentVersion || displayVersion(s.currentVersion))}. Would you like to upgrade now?</div>`;
    // "Skip this update" is deliberately the quietest option — small, muted,
    // and left of the primary button rather than competing with it.
    const skipBtn = `<button data-action="skipUpdate" style="background:transparent;border:none;color:rgba(255,255,255,0.35);font-size:12px;font-weight:500;padding:8px 10px;cursor:pointer;text-decoration:underline">Skip this update</button>`;
    footer = `${btn("dismissUpdate", "Not now", false)}${skipBtn}${btn("startUpdate", "Update", true)}`;
  } else if (s.state === "downloading") {
    const pct = Math.max(0, Math.min(100, s.percent || 0));
    title = `Downloading ${esc(v)}`;
    body = `
      <div style="height:8px;background:rgba(255,255,255,0.12);border-radius:4px;overflow:hidden;margin-bottom:10px">
        <div style="height:100%;width:${pct}%;background:#fff;border-radius:4px;transition:width 0.15s linear"></div>
      </div>
      <div style="font-size:13px;color:rgba(255,255,255,0.55)">${pct}% — the app will restart when it's done.</div>`;
  } else if (s.state === "installing") {
    title = `Installing ${esc(v)}`;
    body = `<div style="font-size:14px;color:rgba(255,255,255,0.7);line-height:1.55">Download complete. Light Phone Manager is about to close and restart on the new version…</div>`;
  } else if (s.state === "error") {
    title = "Update failed";
    body = `<div style="font-size:14px;color:rgba(255,255,255,0.7);line-height:1.55">${esc(s.message || "Something went wrong.")}</div>`;
    footer = btn("dismissUpdate", "Close", true);
  } else {
    return "";
  }
  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:45">
    <div style="width:400px;background:#0a0a0a;border-radius:18px;padding:26px;box-shadow:0 30px 80px rgba(0,0,0,0.6)">
      <div style="font-size:17px;font-weight:700;color:#fff;margin-bottom:12px">${title}</div>
      <div style="margin-bottom:${footer ? "22px" : "4px"}">${body}</div>
      ${footer ? `<div style="display:flex;justify-content:flex-end;gap:10px">${footer}</div>` : ""}
    </div>
  </div>`;
}

// One row of the Updates card: "Version 1.2.0" + the latest check result
// (if any) on the left, the check/update button on the right.
function renderVersionRow() {
  const statusText = updateStatusText();
  const available = state.updateStatus && state.updateStatus.state === "available";
  return renderSettingsRow({
    title: `Version ${esc(state.currentVersion || "—")}`,
    description: statusText ? esc(statusText) : "",
    control: available
      ? `<button data-action="openUpdateModal" style="flex-shrink:0;background:#fff;border:none;color:#000;font-size:13px;font-weight:600;padding:8px 14px;border-radius:8px;cursor:pointer;white-space:nowrap">Update to ${esc(displayVersion(state.updateStatus.version))}</button>`
      : `<button data-action="checkForUpdates" ${state.updateManualCheckBusy ? "disabled" : ""} style="flex-shrink:0;background:transparent;border:1px solid rgba(255,255,255,0.3);color:#fff;font-size:13px;font-weight:600;padding:8px 14px;border-radius:8px;cursor:${state.updateManualCheckBusy ? "default" : "pointer"};white-space:nowrap">${state.updateManualCheckBusy ? "Checking…" : "Check for Updates"}</button>`,
  });
}

// The About tab's body (see renderSettingsView for the surrounding tabs).
function renderAboutContent() {
  const attributions = [
    {
      name: "@ffmpeg-installer/ffmpeg",
      note: "Bundles FFmpeg, used to convert uploaded audio files into the .m4a format Light Phone ringtones/alerts expect.",
      url: "https://github.com/kribblo/node-ffmpeg-installer",
    },
    {
      name: "app-info-parser",
      note: "Reads app name, package id, version, and icon out of an .apk file when tracking or installing a tool.",
      url: "https://github.com/rufengsuixing/app-info-parser",
    },
    {
      name: "Android Platform Tools (adb)",
      note: "Bundled to talk to your Light Phone 3 over USB — installing tools, backing up media, and everything else that goes over adb.",
      url: "https://developer.android.com/tools/releases/platform-tools",
    },
    {
      name: "scrcpy",
      note: "By Genymobile and Romain Vimont. Its server is bundled to stream your Light Phone 3's screen to this computer and take your mouse and keyboard input (the phone button next to Reboot Phone). Licensed under the Apache License 2.0.",
      url: "https://github.com/Genymobile/scrcpy",
    },
    {
      name: "Electron",
      note: "The application shell this tool is built on.",
      url: "https://www.electronjs.org",
    },
    {
      name: "Inter",
      note: "The typeface used throughout this tool, by The Inter Project Authors. Licensed under the SIL Open Font License.",
      url: "https://github.com/rsms/inter",
    },
    {
      name: "Apple Search API",
      note: "Podcast search results on the Add Podcast screen are provided courtesy of iTunes, via Apple's Search API.",
      url: "https://performance-partners.apple.com/search-api",
    },
  ];

  return `
      <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:20px 22px;margin-bottom:8px">
        <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:8px">Special thanks</div>
        <div style="font-size:16px;font-weight:700;color:#fff;margin-bottom:6px">Alexis Garado</div>
        <div style="font-size:13px;color:rgba(255,255,255,0.55);line-height:1.6;margin-bottom:8px">Author of the Light API/CLI/TUI, the unofficial toolkit this tool relies on for all Podcast, Music, Note, and official Light tool management on your Light Account. Also for the idea of the Marketplace and providing the backend datasource via Awesome Light.</div>
        <div style="font-size:13px"><span data-action="openRepoUrl" data-url="https://github.com/garado/light" style="color:#fff;cursor:pointer;text-decoration:underline">github.com/garado/light</span></div>
        <div style="font-size:13px"><span data-action="openRepoUrl" data-url="https://github.com/garado/awesome-light" style="color:#fff;cursor:pointer;text-decoration:underline">github.com/garado/awesome-light</span></div>
      </div>

      <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin:28px 0 4px">Also built with</div>
      <div>${attributions.map(attributionRow).join("")}</div>
  `;
}

function playIcon(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>`;
}

function stopIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="1"></rect></svg>`;
}

function uploadIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>`;
}

function downloadIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`;
}

function restoreIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 .49-9.36L1 10"></path></svg>`;
}

// Fixed 30x30 box for every slot in the icon-button row — a <button>, or (in
// the loading/busy case) a spinner sized and aligned identically — so all
// three buttons stay on the same vertical line regardless of state or which
// icon (they aren't all the same intrinsic size) is showing.
function iconSlot({ icon, title, action, dataset, disabled, spinner }) {
  const dataAttrs = Object.entries(dataset || {})
    .map(([k, v]) => `data-${k}="${esc(v)}"`)
    .join(" ");
  if (spinner) {
    return `<div style="display:inline-flex;width:30px;height:30px;align-items:center;justify-content:center;vertical-align:middle;margin-left:6px"><div style="width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,0.2);border-top-color:#fff;animation:lp-spin 0.8s linear infinite"></div></div>`;
  }
  return `
  <button title="${esc(title)}" ${disabled ? "disabled" : `data-action="${action}" ${dataAttrs}`} style="background:transparent;border:1px solid rgba(255,255,255,0.2);color:${disabled ? "rgba(255,255,255,0.25)" : "#fff"};border-radius:6px;width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;cursor:${disabled ? "default" : "pointer"};margin-left:6px">${icon}</button>`;
}

function renderRingtoneRow(entry) {
  const busy = state.ringtoneBusy[entry.remoteFilename];
  const playLoading = state.ringtonePlayLoading[entry.remoteFilename];
  const isPlaying = state.playingRingtone === entry.remoteFilename;
  const playLabel = entry.overrideName || entry.deviceName;
  return `
  <tr style="border-bottom:1px solid rgba(255,255,255,0.06)">
    <td style="padding:10px 14px 10px 0;font-size:14px;font-weight:600;color:#fff;white-space:nowrap">${esc(entry.deviceName)}</td>
    <td style="padding:10px 14px;font-size:13px;color:rgba(255,255,255,0.5)">${entry.overrideName ? esc(entry.overrideName) : "—"}</td>
    <td style="padding:10px 0;text-align:right;white-space:nowrap">
      ${
        busy
          ? iconSlot({ spinner: true })
          : `${
              playLoading
                ? iconSlot({ spinner: true })
                : iconSlot({
                    icon: isPlaying ? stopIcon() : playIcon(),
                    title: isPlaying ? `Stop playing ${playLabel}` : `Play ${playLabel}`,
                    action: "toggleRingtonePlayback",
                    dataset: { remote: entry.remoteFilename },
                  })
            }${iconSlot({
              icon: uploadIcon(),
              title: `Replace ${entry.deviceName} with a file from this PC`,
              action: "uploadRingtone",
              dataset: { remote: entry.remoteFilename, backup: entry.backupFilename },
            })}${iconSlot({
              icon: restoreIcon(),
              title: entry.hasBackup ? `Restore the original ${entry.deviceName} sound` : "No custom sound set",
              action: "restoreRingtone",
              dataset: { remote: entry.remoteFilename, backup: entry.backupFilename },
              disabled: !entry.hasBackup,
            })}`
      }
    </td>
  </tr>`;
}

function renderRingtoneTable(title, entries) {
  return `
  <div style="margin-bottom:36px">
    ${title ? `<div style="font-size:20px;font-weight:700;color:#fff;margin-bottom:12px">${esc(title)}</div>` : ""}
    ${
      entries.length === 0
        ? `<div style="font-size:13px;color:rgba(255,255,255,0.35);padding:8px 0">None found on the device.</div>`
        : `<table style="width:100%;border-collapse:collapse">
            <thead>
              <tr style="border-bottom:1px solid rgba(255,255,255,0.15)">
                <th style="text-align:left;padding:0 14px 8px 0;font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase">Device Ringtone Name</th>
                <th style="text-align:left;padding:0 14px 8px;font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase">Override Ringtone Name</th>
                <th></th>
              </tr>
            </thead>
            <tbody>${entries.map(renderRingtoneRow).join("")}</tbody>
          </table>`
    }
  </div>`;
}

function renderRingtonesView() {
  const notConnected = state.device.status !== "connected";
  const { ringtones, alerts } = state.ringtones;
  return `
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 8px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Ringtones &amp; Alerts</div>
    </div>
    <div data-scroll-key="ringtones" style="flex:1;min-height:0;overflow-y:auto">
    <div style="padding:8px 24px 60px;max-width:760px">
      ${
        notConnected
          ? `<div style="font-size:12px;color:#f5a623;margin-bottom:8px">Connect your Light Phone 3 to view and change these sounds.</div>`
          : state.ringtonesLoading
          ? `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 0">Loading…</div>`
          : `${renderRingtoneTable(null, ringtones)}${renderRingtoneTable("Messages", alerts)}`
      }
    </div>
    </div>
  </div>`;
}

function deleteIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`;
}

/* ---------- Music (the phone's Music folder, see src/main/music.js) ---------- */

// One shared player for previewing tracks, kept outside the DOM so the
// constant full re-renders don't restart it (same reason as ringtoneAudio).
const musicAudio = new Audio();
musicAudio.addEventListener("ended", () => setState({ musicPlaying: null }));
musicAudio.addEventListener("play", () => render());
musicAudio.addEventListener("pause", () => render());
musicAudio.addEventListener("timeupdate", patchMusicTime);
musicAudio.addEventListener("loadedmetadata", patchMusicTime);

function musicKey(rel, name) {
  return rel ? `${rel}/${name}` : name;
}

function formatFileSize(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function folderIcon(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`;
}

function folderPlusIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><line x1="12" y1="11" x2="12" y2="17"></line><line x1="9" y1="14" x2="15" y2="14"></line></svg>`;
}

function folderUploadIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><polyline points="9 14 12 11 15 14"></polyline><line x1="12" y1="11" x2="12" y2="18"></line></svg>`;
}

function musicNoteIcon(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>`;
}

function fileIcon(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;
}

function pauseIcon(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
}

function checkbox(checked, attrs) {
  return `<div ${attrs} style="width:16px;height:16px;border-radius:4px;border:1.5px solid ${checked ? "#fff" : "rgba(255,255,255,0.3)"};background:${checked ? "#fff" : "transparent"};display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0">${
    checked ? `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>` : ""
  }</div>`;
}

// Small button for the music selection bar.
function barBtn(action, label, data = {}, { disabled = false, danger = false, ghost = false } = {}) {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ");
  const color = disabled ? "rgba(255,255,255,0.3)" : danger ? "rgba(255,120,110,0.95)" : ghost ? "rgba(255,255,255,0.6)" : "#fff";
  const border = danger && !disabled ? "rgba(255,120,110,0.45)" : ghost ? "transparent" : "rgba(255,255,255,0.25)";
  return `<button ${disabled ? "disabled" : `data-action="${action}" ${attrs}`} style="background:transparent;border:1px solid ${border};color:${color};font-size:12px;font-weight:600;padding:5px 12px;border-radius:6px;cursor:${disabled ? "default" : "pointer"};font-family:inherit;white-space:nowrap">${label}</button>`;
}

function musicSelectedNames() {
  return Object.keys(state.musicSelected).filter((n) => state.musicSelected[n]);
}

// Shown in the Title column: the track's tagged title when it has one (with
// the file name under it), otherwise the file name.
function musicDisplayTitle(e) {
  const stem = e.name.replace(/\.[^.]+$/, "");
  return e.title && e.title !== stem ? e.title : null;
}

const MUSIC_COLUMNS = "28px 26px minmax(0,2.4fr) minmax(0,1.3fr) minmax(0,1.3fr) 56px 70px";

function renderMusicRow(e) {
  const rel = state.musicPath;
  const selected = !!state.musicSelected[e.name];
  const open = e.type === "file" && state.musicDetail === e.name;
  const playing = e.type === "file" && state.musicPlaying === musicKey(rel, e.name) && !musicAudio.paused;
  const renaming = state.musicRenaming === e.name;
  const title = e.type === "file" ? musicDisplayTitle(e) : null;
  const icon = e.type === "dir" ? folderIcon() : e.audio ? musicNoteIcon() : fileIcon();
  const muted = "rgba(255,255,255,0.45)";
  const nameCell = renaming
    ? `<input data-bind="musicRenameValue" data-music-field="rename" data-autofocus value="${esc(state.musicRenameValue)}" style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.5);color:#fff;font-size:14px;padding:3px 0;outline:none">`
    : title
    ? `<div style="font-size:14px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(title)}</div>
       <div style="font-size:11px;color:rgba(255,255,255,0.35);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.name)}</div>`
    : `<div style="font-size:14px;font-weight:600;color:${e.type === "file" && !e.audio ? "rgba(255,255,255,0.7)" : "#fff"};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.name)}</div>`;
  const cell = (v) => `<div style="font-size:13px;color:${muted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(v || "")}</div>`;
  return `
  <div ${renaming ? "" : `data-action="musicOpen" data-name="${esc(e.name)}"`} title="${esc(e.name)}" style="display:grid;grid-template-columns:${MUSIC_COLUMNS};align-items:center;gap:10px;padding:7px 14px;margin:0 10px 1px;border-radius:10px;cursor:pointer;background:${open ? "rgba(255,255,255,0.1)" : selected ? "rgba(255,255,255,0.05)" : "transparent"}" onmouseover="this.style.background='${open ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.06)"}'" onmouseout="this.style.background='${open ? "rgba(255,255,255,0.1)" : selected ? "rgba(255,255,255,0.05)" : "transparent"}'">
    ${checkbox(selected, `data-action="musicToggleSelect" data-name="${esc(e.name)}" title="Select"`)}
    <div style="color:${playing ? "#fff" : "rgba(255,255,255,0.55)"};display:flex">${playing ? musicNoteIcon() : icon}</div>
    <div style="min-width:0">${nameCell}</div>
    ${e.type === "dir" ? cell(`${e.items} item${e.items === 1 ? "" : "s"}`) : cell(e.artist)}
    ${e.type === "dir" ? cell("") : cell(e.album)}
    <div style="font-size:13px;color:${muted};text-align:right">${e.durationMs ? formatDuration(e.durationMs / 1000) : ""}</div>
    <div style="font-size:12px;color:${muted};text-align:right;white-space:nowrap">${e.type === "file" ? formatFileSize(e.size) : ""}</div>
  </div>`;
}

function renderMusicBreadcrumbs() {
  const parts = state.musicPath ? state.musicPath.split("/") : [];
  const crumbs = [{ label: "Music", path: "" }, ...parts.map((p, i) => ({ label: p, path: parts.slice(0, i + 1).join("/") }))];
  return crumbs
    .map((c, i) => {
      const last = i === crumbs.length - 1;
      return `<span ${last ? "" : `data-action="musicGo" data-path="${esc(c.path)}"`} style="font-size:13px;font-weight:600;color:${last ? "#fff" : "rgba(255,255,255,0.5)"};cursor:${last ? "default" : "pointer"};white-space:nowrap;${last ? "" : "text-decoration:underline"}">${esc(c.label)}</span>`;
    })
    .join(`<span style="color:rgba(255,255,255,0.25);font-size:13px;margin:0 6px">›</span>`);
}

function musicProgressHtml() {
  const p = state.musicProgress;
  if (p) return `${esc(p.verb)}… ${Math.min(p.done + 1, p.total)} of ${p.total}${p.name ? ` — ${esc(p.name)}` : ""}`;
  return state.musicBusy ? esc(state.musicBusy) : "";
}

function renderMusicView() {
  if (state.musicDefault === undefined) return `<div style="flex:1"></div>`;
  if (state.musicDefault === null) return renderMusicOnboarding();
  return state.musicSource === "cloud" ? renderMusicCloudView() : renderMusicLocalView();
}

function cloudIcon(size = 56, color = "#fff") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18.5H17.5A3 3 0 0 0 17.9 12.55A5.2 5.2 0 0 0 8.4 10.9A3.9 3.9 0 0 0 7 18.5Z"></path></svg>`;
}

function phoneIcon(size = 56, color = "#fff") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"></rect><circle cx="12" cy="18.5" r="1.1"></circle></svg>`;
}

// First visit to the Music tab: pick where music lives by default. Either
// side stays reachable afterwards from the toggle at the top of the screen.
function renderMusicOnboarding() {
  const box = (value, icon, label, hint) => `
    <div data-action="musicChooseDefault" data-value="${value}" style="width:240px;height:240px;border:1px solid rgba(255,255,255,0.25);border-radius:16px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;cursor:pointer;text-align:center;padding:20px" onmouseover="this.style.background='rgba(255,255,255,0.07)';this.style.borderColor='#fff'" onmouseout="this.style.background='transparent';this.style.borderColor='rgba(255,255,255,0.25)'">
      ${icon}
      <div>
        <div style="font-size:18px;font-weight:600;color:#fff">${label}</div>
        <div style="font-size:12px;color:rgba(255,255,255,0.45);margin-top:6px;line-height:1.5">${hint}</div>
      </div>
    </div>`;
  return `
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:32px;padding:24px">
    <div style="font-size:22px;font-weight:500;color:#fff;letter-spacing:-0.01em">Select your default music experience</div>
    <div style="display:flex;gap:24px">
      ${box("cloud", cloudIcon(), "Light Account", "Stored in the cloud")}
      ${box("local", phoneIcon(), "Local", "Stored on the phone, over USB")}
    </div>
    <div style="font-size:12px;color:rgba(255,255,255,0.35)">You can switch between them any time from the Music screen.</div>
  </div>`;
}

// The Light Account / Local switch shown at the top of both music views.
function renderMusicSourceToggle() {
  const opt = (value, label) => {
    const on = state.musicSource === value;
    const color = on ? "#000" : "rgba(255,255,255,0.6)";
    const icon = value === "cloud" ? cloudIcon(16, color) : phoneIcon(16, color);
    return `<button data-action="musicSetSource" data-value="${value}" style="border:none;border-radius:6px;padding:5px 12px;font-size:12px;font-weight:600;font-family:inherit;display:inline-flex;align-items:center;gap:6px;cursor:${on ? "default" : "pointer"};background:${on ? "#fff" : "transparent"};color:${color}">${icon}${label}</button>`;
  };
  return `<div style="display:inline-flex;gap:2px;padding:2px;border:1px solid rgba(255,255,255,0.25);border-radius:8px;align-self:center;margin-left:14px">${opt("cloud", "Light Account")}${opt("local", "Local")}</div>`;
}

function formatGB(bytes) {
  return `${(bytes / 1e9).toFixed(1).replace(/\.0$/, "")} GB`;
}

function musicCloudGateMessage() {
  const light = state.light;
  const settingsLink = `<span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span>`;
  if (light.installed === false) return { text: "The bundled Light CLI is missing or broken. Try reinstalling Light Phone Manager.", color: "#f5a623" };
  if (light.loggedIn === null) return { text: "Checking your Light Account…", color: "rgba(255,255,255,0.45)" };
  if (!light.loggedIn) return { text: `Sign in to your Light Account in ${settingsLink} to manage your music.`, color: "rgba(255,255,255,0.45)" };
  if (light.devices.length > 1 && !light.selectedDeviceId) return { text: `Multiple Light devices found on this account — choose one in ${settingsLink} first.`, color: "#f5a623" };
  return null;
}

// Light Account music is a flat list of tracks, shown as a virtual file browser:
// Music > Artist > Album > tracks, like the Local view's folders.
const UNKNOWN_ARTIST = "Unknown Artist";
const UNKNOWN_ALBUM = "Unknown Album";

function musicCloudEntries() {
  const path = state.musicCloudPath;
  const tracks = state.musicCloud.tracks;
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  const group = (list, keyOf) => {
    const map = new Map();
    for (const t of list) {
      const name = keyOf(t);
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(t);
    }
    return [...map].map(([name, items]) => ({ key: `d:${name}`, type: "dir", name, tracks: items })).sort(byName);
  };
  const artistOf = (t) => t.artist || UNKNOWN_ARTIST;
  const albumOf = (t) => t.album || UNKNOWN_ALBUM;
  if (path.length === 0) return group(tracks, artistOf);
  const inArtist = tracks.filter((t) => artistOf(t) === path[0]);
  if (path.length === 1) return group(inArtist, albumOf);
  return inArtist
    .filter((t) => albumOf(t) === path[1])
    .map((t) => ({ key: `t:${t.id}`, type: "file", name: t.title || t.filename, track: t, tracks: [t] }))
    .sort(byName);
}

// Live status line + progress bar for an upload, then for Light's servers
// finishing with the tracks afterwards.
function musicCloudProgressHtml() {
  const u = state.musicCloudUpload;
  if (!u && !state.musicBusy) return "";
  let text;
  let pct = null;
  if (!u) {
    text = state.musicBusy;
  } else if (u.phase === "processing") {
    text = `Upload finished. Light is still processing ${u.processing} track${u.processing === 1 ? "" : "s"} — they'll appear in the list when it's done…`;
  } else if (!u.total) {
    text = u.message || "Preparing…";
  } else {
    const done = Object.values(u.pct).reduce((a, b) => a + b, 0);
    pct = Math.min(100, Math.round(done / u.total));
    const active = Object.keys(u.pct).filter((n) => u.pct[n] < 100);
    const label = u.converting && active.includes(u.converting) && u.pct[u.converting] === 0 ? `converting ${u.converting}` : active[0] ? `${active[0]} (${u.pct[active[0]]}%)` : "";
    text = `Uploading ${Math.min(u.finished + 1, u.total)} of ${u.total}${label ? ` — ${label}` : ""}`;
  }
  const bar = pct == null ? "" : `<div style="height:3px;background:rgba(255,255,255,0.15);border-radius:2px;margin-top:6px;overflow:hidden"><div style="height:100%;width:${pct}%;background:#fff"></div></div>`;
  return `<div style="font-size:12px;color:#fff;font-weight:600;margin-top:6px;margin-bottom:2px">${esc(text)}${pct == null ? "" : ` · ${pct}%`}${bar}</div>`;
}

function musicCloudSelectedKeys() {
  const keys = new Set(musicCloudEntries().map((e) => e.key));
  return Object.keys(state.musicCloudSelected).filter((k) => state.musicCloudSelected[k] && keys.has(k));
}

function renderMusicCloudBreadcrumbs() {
  const path = state.musicCloudPath;
  const crumbs = [{ label: "Music", depth: 0 }, ...path.map((p, i) => ({ label: p, depth: i + 1 }))];
  return crumbs
    .map((c, i) => {
      const last = i === crumbs.length - 1;
      return `<span ${last ? "" : `data-action="musicCloudGo" data-depth="${c.depth}"`} style="font-size:13px;font-weight:600;color:${last ? "#fff" : "rgba(255,255,255,0.5)"};cursor:${last ? "default" : "pointer"};white-space:nowrap;${last ? "" : "text-decoration:underline"}">${esc(c.label)}</span>`;
    })
    .join(`<span style="color:rgba(255,255,255,0.25);font-size:13px;margin:0 6px">›</span>`);
}

function renderMusicCloudRow(e) {
  const selected = !!state.musicCloudSelected[e.key];
  const muted = "rgba(255,255,255,0.45)";
  const cell = (v) => `<div style="font-size:13px;color:${muted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(v || "")}</div>`;
  const bg = selected ? "rgba(255,255,255,0.05)" : "transparent";
  const isDir = e.type === "dir";
  const action = isDir ? "musicCloudOpen" : "musicCloudToggleSelect";
  const t = e.track;
  return `
  <div data-action="${action}" data-key="${esc(e.key)}" data-name="${esc(e.name)}" style="display:grid;grid-template-columns:${MUSIC_COLUMNS};align-items:center;gap:10px;padding:7px 14px;margin:0 10px 1px;border-radius:10px;cursor:pointer;background:${bg}" onmouseover="this.style.background='rgba(255,255,255,0.06)'" onmouseout="this.style.background='${bg}'">
    ${checkbox(selected, `data-action="musicCloudToggleSelect" data-key="${esc(e.key)}" title="Select"`)}
    <div style="color:rgba(255,255,255,0.55);display:flex">${isDir ? folderIcon() : musicNoteIcon()}</div>
    <div style="min-width:0">
      <div style="font-size:14px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.name)}</div>
      ${!isDir && t.filename && t.filename !== e.name ? `<div style="font-size:11px;color:rgba(255,255,255,0.35);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.filename)}</div>` : ""}
    </div>
    ${isDir ? cell(`${e.tracks.length} track${e.tracks.length === 1 ? "" : "s"}`) : cell(t.artist)}
    ${isDir ? "<div></div>" : cell(t.album)}
    <div></div><div></div>
  </div>`;
}

function renderMusicCloudView() {
  const c = state.musicCloud;
  const gate = musicCloudGateMessage();
  const busy = !!(state.musicBusy || state.musicCloudUpload);
  const entries = musicCloudEntries();
  const selected = musicCloudSelectedKeys();
  const allSelected = entries.length > 0 && selected.length === entries.length;

  let body;
  if (gate) body = `<div style="font-size:13px;color:${gate.color};padding:8px 24px;line-height:1.6">${gate.text}</div>`;
  else if (c.error) body = `<div style="font-size:13px;color:#f5a623;padding:8px 24px;line-height:1.6">${esc(c.error)}</div>`;
  else if (!c.loaded) body = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 24px">Loading your Light Account music…</div>`;
  else if (entries.length === 0) body = `<div style="padding:50px 24px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35);line-height:1.7">${state.musicCloudPath.length ? "This folder is empty." : "No music in your Light Account yet.<br>Use the upload buttons above to add some."}</div>`;
  else body = entries.map(renderMusicCloudRow).join("");

  const capacity = c.capacity && c.capacity.total ? `${formatGB(c.capacity.used)} of ${formatGB(c.capacity.total)} used` : "";
  const showList = !gate && !c.error && c.loaded && entries.length > 0;

  const header = `
    <div style="padding:22px 24px 10px;flex-shrink:0">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Music</div>
        ${c.loaded ? `<div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3);align-self:baseline;margin-top:14px" title="Tracks in your Light Account">${c.tracks.length}</div>` : ""}
        ${renderMusicSourceToggle()}
        <div style="flex:1"></div>
        ${
          gate
            ? ""
            : `${iconSlot({ icon: uploadIcon(), title: "Upload music files to your Light Account", action: "musicCloudUploadFiles", disabled: busy })}
               ${iconSlot({ icon: folderUploadIcon(), title: "Upload folders (e.g. albums) to your Light Account", action: "musicCloudUploadFolders", disabled: busy })}
               ${c.loading || busy ? iconSlot({ spinner: true }) : iconSlot({ icon: refreshIcon(false), title: "Refresh", action: "musicCloudRefresh" })}`
        }
      </div>
      ${capacity ? `<div style="font-size:12px;color:rgba(255,255,255,0.35);margin-bottom:8px">${capacity}</div>` : ""}
      <div style="display:flex;align-items:center;min-height:22px;flex-wrap:wrap;row-gap:4px">${renderMusicCloudBreadcrumbs()}</div>
      ${musicCloudProgressHtml()}
      ${
        showList
          ? `
      <div style="display:grid;grid-template-columns:${MUSIC_COLUMNS};align-items:center;gap:10px;padding:8px 14px;margin:0 -14px;border-bottom:1px solid rgba(255,255,255,0.08);min-height:42px">
        ${checkbox(allSelected, `data-action="musicCloudToggleSelectAll" title="${allSelected ? "Select none" : "Select all"}"`)}
        ${
          selected.length > 0
            ? `<div style="grid-column:span 6;display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600">
                <span style="color:#fff;margin-right:6px">${selected.length} selected</span>
                ${barBtn("musicCloudDeleteSelected", "Delete", {}, { disabled: busy, danger: true })}
                ${barBtn("musicCloudClearSelection", "Clear", {}, { ghost: true })}
              </div>`
            : (entries.every((e) => e.type === "dir") ? ["", "Name", "Contents"] : ["", "Title", "Artist", "Album", "", ""])
                .map((h) => `<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(255,255,255,0.3)">${h}</div>`)
                .join("")
        }
      </div>`
          : ""
      }
    </div>`;

  return `
  <div data-music-dropzone style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;position:relative">
    ${header}
    <div data-scroll-key="music-cloud-${esc(state.musicCloudPath.join("/"))}" style="flex:1;min-height:0;overflow-y:auto;padding:4px 0 40px">${body}</div>
    <div data-music-drop-hint style="display:none;position:absolute;inset:10px;border:2px dashed rgba(255,255,255,0.5);background:rgba(255,255,255,0.04);border-radius:16px;align-items:center;justify-content:center;pointer-events:none;font-size:15px;font-weight:600;color:#fff">Drop to upload to your Light Account</div>
  </div>`;
}

function renderMusicLocalView() {
  const notConnected = state.device.status !== "connected";
  const entries = state.music.entries;
  const selected = musicSelectedNames();
  const busy = !!(state.musicProgress || state.musicBusy);
  const allSelected = entries.length > 0 && selected.length === entries.length;

  let body;
  if (notConnected) {
    body = `<div style="font-size:13px;color:#f5a623;padding:8px 24px">Connect your Light Phone 3 to see and manage its music.</div>`;
  } else if (state.musicError) {
    body = `<div style="font-size:13px;color:#f5a623;padding:8px 24px;line-height:1.6">${esc(state.musicError)} <span data-action="musicGo" data-path="" style="color:#fff;cursor:pointer;text-decoration:underline">Back to Music</span></div>`;
  } else if (state.musicLoading && state.music.path !== state.musicPath) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 24px">Loading…</div>`;
  } else {
    const newFolderRow =
      state.musicNewFolder != null
        ? `
      <div style="display:grid;grid-template-columns:${MUSIC_COLUMNS};align-items:center;gap:10px;padding:7px 14px;margin:0 10px 1px">
        <div></div>
        <div style="color:rgba(255,255,255,0.55);display:flex">${folderIcon()}</div>
        <div style="grid-column:span 5;display:flex;align-items:center;gap:12px">
          <input data-bind="musicNewFolder" data-music-field="newFolder" data-autofocus value="${esc(state.musicNewFolder)}" placeholder="Folder name" style="flex:1;max-width:320px;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.5);color:#fff;font-size:14px;padding:3px 0;outline:none">
          <button data-action="musicSubmitNewFolder" style="background:#fff;color:#000;border:none;border-radius:6px;padding:5px 12px;font-size:12px;font-weight:600;cursor:pointer">Create</button>
          <button data-action="musicCancelEdit" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:12px;font-weight:600;cursor:pointer">Cancel</button>
        </div>
      </div>`
        : "";
    body =
      entries.length === 0 && state.musicNewFolder == null
        ? `<div style="padding:50px 24px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35);line-height:1.7">This folder is empty.<br>Drag music or folders here, or use the upload buttons above.</div>`
        : newFolderRow + entries.map(renderMusicRow).join("");
  }

  const header = `
    <div style="padding:22px 24px 10px;flex-shrink:0">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Music</div>
        ${state.musicTotal != null ? `<div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3);align-self:baseline;margin-top:14px" title="Audio files in the Music folder and its subfolders">${state.musicTotal}</div>` : ""}
        ${renderMusicSourceToggle()}
        <div style="flex:1"></div>
        ${
          notConnected
            ? ""
            : `${iconSlot({ icon: uploadIcon(), title: "Copy music files to this folder", action: "musicUploadFiles", disabled: busy })}
               ${iconSlot({ icon: folderUploadIcon(), title: "Copy folders (e.g. albums) to this folder", action: "musicUploadFolders", disabled: busy })}
               ${iconSlot({ icon: folderPlusIcon(), title: "New folder", action: "musicNewFolder", disabled: busy })}
               ${state.musicLoading ? iconSlot({ spinner: true }) : iconSlot({ icon: refreshIcon(false), title: "Refresh", action: "musicRefresh", disabled: busy })}`
        }
      </div>
      <div style="display:flex;align-items:center;min-height:22px;flex-wrap:wrap;row-gap:4px">${renderMusicBreadcrumbs()}</div>
      <div data-music-progress style="font-size:12px;color:#fff;font-weight:600;min-height:${busy ? "18px" : "0"};margin-top:${busy ? "6px" : "0"}">${musicProgressHtml()}</div>
      ${
        !notConnected && !state.musicError && entries.length > 0
          ? `
      <div style="display:grid;grid-template-columns:${MUSIC_COLUMNS};align-items:center;gap:10px;padding:8px 14px;margin:0 -14px;border-bottom:1px solid rgba(255,255,255,0.08);min-height:42px">
        ${checkbox(allSelected, `data-action="musicToggleSelectAll" title="${allSelected ? "Select none" : "Select all"}"`)}
        ${
          selected.length > 0
            ? `<div style="grid-column:span 6;display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600">
                <span style="color:#fff;margin-right:6px">${selected.length} selected</span>
                ${selected.length === 1 ? barBtn("musicStartRename", "Rename", { name: selected[0] }) : ""}
                ${barBtn("musicDownloadSelected", "Save to computer…", {}, { disabled: busy })}
                ${barBtn("musicDeleteSelected", "Delete", {}, { disabled: busy, danger: true })}
                ${barBtn("musicClearSelection", "Clear", {}, { ghost: true })}
              </div>`
            : (entries.every((e) => e.type === "dir") ? ["", "Name", "Contents"] : ["", "Title", "Artist", "Album", "Length", "Size"])
                .map((h, i) => `<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:rgba(255,255,255,0.3);${i >= 4 ? "text-align:right" : ""}">${h}</div>`)
                .join("")
        }
      </div>`
          : ""
      }
    </div>`;

  return `
  <div style="flex:1;min-width:0;display:flex;min-height:0">
    <div data-music-dropzone style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;position:relative">
      ${header}
      <div data-scroll-key="music-${esc(state.musicPath)}" style="flex:1;min-height:0;overflow-y:auto;padding:4px 0 40px">${body}</div>
      <div data-music-drop-hint style="display:none;position:absolute;inset:10px;border:2px dashed rgba(255,255,255,0.5);background:rgba(255,255,255,0.04);border-radius:16px;align-items:center;justify-content:center;pointer-events:none;font-size:15px;font-weight:600;color:#fff">Drop to copy to ${esc(state.musicPath ? state.musicPath.split("/").pop() : "Music")}</div>
    </div>
    ${renderMusicDetail()}
  </div>`;
}

function renderMusicDetail() {
  const name = state.musicDetail;
  const e = name && state.music.entries.find((x) => x.name === name && x.type === "file");
  if (!e) return "";
  const key = musicKey(state.musicPath, name);
  const info = state.musicInfo[key] || {};
  const isCurrent = state.musicPlaying === key;
  const playing = isCurrent && !musicAudio.paused;
  const canPlay = e.audio && info.url;
  const seekValue = isCurrent && musicAudio.duration ? Math.round((musicAudio.currentTime / musicAudio.duration) * 1000) : 0;
  const title = info.title || musicDisplayTitle(e) || name;
  const artist = info.artist || e.artist;
  const album = info.album || e.album;

  const rows = [
    ["Album artist", info.albumArtist],
    ["Genre", info.genre],
    ["Year", info.year || e.year],
    ["Track", info.track || e.track],
    ["Disc", info.disc],
    ["Composer", info.composer],
    ["Length", info.durationSec ? formatDuration(info.durationSec) : e.durationMs ? formatDuration(e.durationMs / 1000) : null],
    ["Format", [info.format && info.format.toUpperCase(), info.codec && info.codec.toUpperCase() !== (info.format || "").toUpperCase() ? info.codec.toUpperCase() : null].filter(Boolean).join(" · ") || null],
    ["Quality", [info.bitrateKbps && `${info.bitrateKbps} kbps`, info.sampleRate && `${(info.sampleRate / 1000).toFixed(1).replace(/\.0$/, "")} kHz`, info.channels].filter(Boolean).join(" · ") || null],
    ["Size", formatFileSize(e.size)],
    ["Modified", e.mtimeMs ? new Date(e.mtimeMs).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null],
    ["File", name],
    ["On phone", ["Music", ...(state.musicPath ? state.musicPath.split("/") : [])].join(" / ")],
  ].filter(([, v]) => v != null && v !== "");

  const cover = info.coverUrl
    ? `<img src="${esc(info.coverUrl)}" draggable="false" style="width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#111">`
    : `<div style="width:100%;aspect-ratio:1;border:1px solid rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.25)">${e.audio ? musicNoteIcon(56) : fileIcon(56)}</div>`;

  return `
  <div data-scroll-key="music-detail" style="width:340px;flex-shrink:0;overflow-y:auto;border-left:1px solid rgba(255,255,255,0.08);position:relative">
    <button data-action="musicCloseDetail" title="Close" style="position:absolute;top:14px;right:14px;background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:18px;cursor:pointer;line-height:1;padding:4px">&times;</button>
    <div style="padding:22px 24px 40px">
      <div style="width:200px;margin:0 auto 18px">${cover}</div>
      <div style="font-size:20px;font-weight:600;color:#fff;line-height:1.3;word-break:break-word">${esc(title)}</div>
      ${artist ? `<div style="font-size:14px;color:rgba(255,255,255,0.7);margin-top:4px">${esc(artist)}</div>` : ""}
      ${album ? `<div style="font-size:13px;color:rgba(255,255,255,0.45);margin-top:2px">${esc(album)}</div>` : ""}
      ${
        e.audio
          ? `
      <div style="margin-top:22px">
        <input type="range" class="lp-seek" data-music-seek min="0" max="1000" value="${seekValue}" style="--lp-progress:${seekValue / 10}%" ${isCurrent ? "" : "disabled"}>
        <div style="display:flex;justify-content:space-between;font-size:12px;color:#fff;font-variant-numeric:tabular-nums;margin-top:2px">
          <span data-music-time>${musicElapsedText(isCurrent)}</span>
          <span data-music-total>${musicTotalText(isCurrent, info, e)}</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:center;gap:28px;margin-top:10px">
          <button class="lp-ctrl" ${isCurrent ? `data-action="musicSkip" data-delta="-10"` : "disabled"} title="Back 10 seconds">${rewindIcon()}</button>
          <button class="lp-ctrl" ${canPlay ? `data-action="musicTogglePlay"` : "disabled"} title="${playing ? "Pause" : "Play"}">${
              info.loading ? `<div style="width:18px;height:18px;border-radius:50%;border:2px solid rgba(255,255,255,0.25);border-top-color:#fff;animation:lp-spin 0.8s linear infinite"></div>` : playing ? pauseIcon(30) : playIcon(30)
            }</button>
          <button class="lp-ctrl" ${isCurrent ? `data-action="musicSkip" data-delta="10"` : "disabled"} title="Forward 10 seconds">${forwardIcon()}</button>
        </div>
      </div>`
          : ""
      }
      ${info.loading ? `<div style="font-size:12px;color:rgba(255,255,255,0.4);margin-top:12px">Reading the file from your phone…</div>` : ""}
      ${info.error ? `<div style="font-size:12px;color:#f5a623;margin-top:12px;line-height:1.5">${esc(info.error)}</div>` : ""}
      <div style="margin-top:22px;display:grid;grid-template-columns:92px 1fr;gap:8px 12px">
        ${rows
          .map(
            ([k, v]) => `<div style="font-size:11px;font-weight:600;letter-spacing:0.04em;color:rgba(255,255,255,0.35);text-transform:uppercase;padding-top:2px">${esc(k)}</div><div style="font-size:13px;color:rgba(255,255,255,0.85);word-break:break-word">${esc(v)}</div>`
          )
          .join("")}
      </div>
      ${info.comment ? `<div style="font-size:12px;color:rgba(255,255,255,0.5);margin-top:16px;line-height:1.5;white-space:pre-wrap;word-break:break-word">${esc(info.comment)}</div>` : ""}
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:24px">
        <button data-action="musicDownloadOne" data-name="${esc(name)}" style="background:transparent;border:1px solid rgba(255,255,255,0.25);color:#fff;font-size:12px;font-weight:600;padding:7px 14px;border-radius:6px;cursor:pointer">Save to computer…</button>
        <button data-action="musicStartRename" data-name="${esc(name)}" style="background:transparent;border:1px solid rgba(255,255,255,0.25);color:#fff;font-size:12px;font-weight:600;padding:7px 14px;border-radius:6px;cursor:pointer">Rename</button>
      </div>
      <div data-action="musicDeleteOne" data-name="${esc(name)}" style="font-size:11px;font-weight:700;letter-spacing:0.05em;color:rgba(255,120,110,0.85);cursor:pointer;display:inline-block;margin-top:20px">DELETE FROM PHONE</div>
    </div>
  </div>`;
}

function musicTimeText(isCurrent) {
  if (!isCurrent || !isFinite(musicAudio.duration)) return "0:00";
  return `${formatDuration(musicAudio.currentTime)} / ${formatDuration(musicAudio.duration)}`;
}

function musicElapsedText(isCurrent) {
  return isCurrent && isFinite(musicAudio.currentTime) ? formatDuration(musicAudio.currentTime) : "0:00";
}

function musicTotalText(isCurrent, info, e) {
  if (isCurrent && isFinite(musicAudio.duration)) return formatDuration(musicAudio.duration);
  const sec = info.durationSec || (e.durationMs ? e.durationMs / 1000 : 0);
  return sec ? formatDuration(sec) : "0:00";
}

function rewindIcon() {
  return `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><polygon points="11 5 2 12 11 19"></polygon><polygon points="22 5 13 12 22 19"></polygon></svg>`;
}

function forwardIcon() {
  return `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 5 22 12 13 19"></polygon><polygon points="2 5 11 12 2 19"></polygon></svg>`;
}

function patchMusicTime() {
  const key = state.musicDetail && musicKey(state.musicPath, state.musicDetail);
  const isCurrent = key && state.musicPlaying === key;
  const t = document.querySelector("[data-music-time]");
  if (t) t.textContent = musicElapsedText(isCurrent);
  const tot = document.querySelector("[data-music-total]");
  if (tot && isCurrent && isFinite(musicAudio.duration)) tot.textContent = formatDuration(musicAudio.duration);
  const r = document.querySelector("[data-music-seek]");
  if (r && isCurrent && musicAudio.duration) {
    r.value = Math.round((musicAudio.currentTime / musicAudio.duration) * 1000);
    r.style.setProperty("--lp-progress", `${r.value / 10}%`);
  }
}

// Track title (or file name) of what's loaded in the player, for the top bar.
function musicNowPlayingLabel() {
  const key = state.musicPlaying;
  if (!key) return "";
  const info = state.musicInfo[key];
  return (info && info.title) || key.split("/").pop().replace(/\.[^.]+$/, "");
}

function stopMusic() {
  musicAudio.pause();
  musicAudio.removeAttribute("src");
  musicAudio.load();
  state.musicPlaying = null;
}

// Drag files or folders from the computer onto the Music list to copy them
// into the folder being shown. Wired after each render, like the Install
// screen's drop zone (see wireInstallDropZone for why the hover style is set
// directly rather than through setState).
function wireMusicDropZone() {
  const zone = document.querySelector("[data-music-dropzone]");
  const cloud = state.musicSource === "cloud";
  if (!zone || (cloud ? !!musicCloudGateMessage() : state.device.status !== "connected")) return;
  const hint = zone.querySelector("[data-music-drop-hint]");
  const hasFiles = (e) => Array.from(e.dataTransfer.types || []).includes("Files");
  zone.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hint.style.display = "flex";
  });
  zone.addEventListener("dragleave", (e) => {
    if (!zone.contains(e.relatedTarget)) hint.style.display = "none";
  });
  zone.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hint.style.display = "none";
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.api.getPathForFile(f))
      .filter(Boolean);
    if (!paths.length) return;
    if (cloud) {
      if (!state.musicBusy && !state.musicCloudUpload) musicCloudUploadPaths(paths);
    } else musicUploadPaths(paths);
  });
}

async function refreshMusic(rel = state.musicPath) {
  if (state.device.status !== "connected") return;
  setState({ musicLoading: true, musicError: null });
  try {
    const result = await window.api.musicList(rel);
    if (rel !== state.musicPath) return; // navigated elsewhere meanwhile
    // Forget selection/detail for names that are gone.
    const names = new Set(result.entries.map((e) => e.name));
    const musicSelected = {};
    for (const n of musicSelectedNames()) if (names.has(n)) musicSelected[n] = true;
    setState({
      music: result,
      musicTotal: result.totalAudio,
      musicLoading: false,
      musicSelected,
      ...(state.musicDetail && !names.has(state.musicDetail) ? { musicDetail: null } : {}),
    });
  } catch (err) {
    if (rel !== state.musicPath) return;
    setState({ musicLoading: false, musicError: cleanIpcError(err) });
  }
}

function cleanIpcError(err) {
  return String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function loadMusicInfo(name) {
  const rel = state.musicPath;
  const key = musicKey(rel, name);
  const existing = state.musicInfo[key];
  if (existing && !existing.error) return;
  setState({ musicInfo: { ...state.musicInfo, [key]: { loading: true } } });
  window.api
    .musicInfo(rel, name)
    .then((info) => setState({ musicInfo: { ...state.musicInfo, [key]: info } }))
    .catch((err) => setState({ musicInfo: { ...state.musicInfo, [key]: { error: `Couldn't read this file: ${cleanIpcError(err)}` } } }));
}

async function refreshMusicCloud() {
  if (musicCloudGateMessage()) return;
  setState({ musicCloud: { ...state.musicCloud, loading: true, error: null } });
  try {
    const { tracks, capacity } = await window.api.musicCloudList();
    // Drop the selection, and back out of a folder that no longer exists.
    state.musicCloud = { tracks, capacity, loading: false, loaded: true, error: null };
    const stillThere = state.musicCloudPath.length === 0 || musicCloudEntries().length > 0;
    setState({ musicCloudSelected: {}, ...(stillThere ? {} : { musicCloudPath: [] }) });
  } catch (err) {
    setState({ musicCloud: { ...state.musicCloud, loading: false, loaded: true, error: cleanIpcError(err) } });
  }
}

// Loads whichever side of the Music screen is showing.
function refreshMusicSource() {
  if (state.musicSource === "cloud") refreshMusicCloud();
  else refreshMusic();
}

async function musicCloudUpload(folders) {
  const paths = await window.api.musicPickFiles(folders);
  if (paths.length) musicCloudUploadPaths(paths);
}

// Folds one streamed event from music_cli.py into the progress state.
function onMusicCloudEvent(ev) {
  const u = state.musicCloudUpload;
  if (!u || u.phase !== "upload") return;
  if (ev.event === "plan") {
    u.total = ev.total;
    u.skipped = ev.skipped.length;
    u.message = ev.total ? "" : "Nothing new to upload";
  } else if (ev.event === "start") u.pct[ev.name] = 0;
  else if (ev.event === "convert") u.converting = ev.name;
  else if (ev.event === "progress") u.pct[ev.name] = ev.pct;
  else if (ev.event === "result") {
    u.pct[ev.name] = 100;
    u.finished++;
    if (!ev.success) u.failed.push({ name: ev.name, error: ev.error });
  }
  render();
}

async function musicCloudUploadPaths(paths) {
  setState({ musicCloudUpload: { phase: "upload", total: 0, pct: {}, finished: 0, skipped: 0, failed: [], processing: 0, message: "Preparing…" } });
  let summary = null;
  try {
    summary = await window.api.musicCloudUpload(paths);
  } catch (err) {
    showToast(cleanIpcError(err));
  }
  const u = state.musicCloudUpload;
  const failed = u ? u.failed : [];

  // Uploaded tracks only show up in the list once Light's servers have
  // processed them, which can lag the upload itself. Keep checking until
  // they're through (or ~10 minutes), refreshing the list as we go.
  if (summary && (summary.uploaded == null || summary.uploaded > 0)) {
    u.phase = "processing";
    for (let i = 0; i < 150; i++) {
      await new Promise((r) => setTimeout(r, i === 0 ? 1500 : 4000));
      const st = await window.api.musicCloudStatus();
      if (!st || !st.processing) break;
      u.processing = st.processing;
      await refreshMusicCloud();
    }
  }
  setState({ musicCloudUpload: null });
  await refreshMusicCloud();

  if (summary) {
    const parts = [];
    if (summary.uploaded != null) parts.push(`Uploaded ${summary.uploaded} track${summary.uploaded === 1 ? "" : "s"}`);
    else parts.push("Upload finished");
    if (summary.skipped) parts.push(`${summary.skipped} already in your Light Account`);
    if (failed.length) parts.push(`${failed.length} failed${failed[0].error ? ` (${failed[0].name}: ${failed[0].error})` : ""}`);
    showToast(parts.join(" · "));
  }
}

async function musicUploadPaths(paths) {
  const rel = state.musicPath;
  const existing = new Set(state.music.entries.map((e) => e.name));
  const clashes = paths.map((p) => p.split(/[\\/]/).pop()).filter((n) => existing.has(n));
  const run = async () => {
    try {
      const { copied, failed } = await window.api.musicUpload(rel, paths);
      setState({ musicInfo: {} });
      showToast(failed.length ? `Copied ${copied}; couldn't copy ${failed.join(", ")}` : `Copied ${copied} item${copied === 1 ? "" : "s"} to your phone`);
    } catch (err) {
      showToast(cleanIpcError(err));
    }
    refreshMusic();
  };
  if (clashes.length) {
    openConfirm({
      message: clashes.length === 1 ? `"${clashes[0]}" is already in this folder. Replace it?` : `${clashes.length} of these are already in this folder (${clashes.slice(0, 3).join(", ")}${clashes.length > 3 ? ", …" : ""}). Replace them?`,
      confirmLabel: "Replace",
      run,
    });
  } else run();
}

function musicDelete(names) {
  if (!names.length) return;
  const entries = state.music.entries.filter((e) => names.includes(e.name));
  const hasFolder = entries.some((e) => e.type === "dir");
  const what = names.length === 1 ? `"${names[0]}"` : `${names.length} items`;
  openConfirm({
    message: `Delete ${what} from your Light Phone${hasFolder ? ", including everything inside" : ""}? This can't be undone.`,
    confirmLabel: "Delete",
    danger: true,
    run: async () => {
      const rel = state.musicPath;
      if (state.musicPlaying && names.some((n) => state.musicPlaying === musicKey(rel, n) || state.musicPlaying.startsWith(musicKey(rel, n) + "/"))) stopMusic();
      setState({ musicBusy: "Deleting…" });
      try {
        await window.api.musicDelete(rel, names);
        showToast(`Deleted ${what}`);
      } catch (err) {
        showToast(cleanIpcError(err));
      }
      setState({ musicBusy: null, musicSelected: {}, musicInfo: {} });
      refreshMusic();
    },
  });
}

async function musicDownload(names) {
  if (!names.length) return;
  try {
    const result = await window.api.musicDownload(state.musicPath, names);
    if (!result) return;
    showToast(result.failed.length ? `Saved ${result.copied}; couldn't save ${result.failed.join(", ")}` : `Saved ${result.copied} item${result.copied === 1 ? "" : "s"} to ${result.dest}`);
  } catch (err) {
    showToast(cleanIpcError(err));
  }
}

const musicActions = {
  onboardingToggleAgree() {
    setState({ onboardingAgreed: !state.onboardingAgreed });
  },
  onboardingNext() {
    if (state.onboardingStep === 2 && !state.onboardingAgreed) return;
    setState({ onboardingStep: Math.min(3, state.onboardingStep + 1) });
  },
  onboardingBack() {
    setState({ onboardingStep: Math.max(1, state.onboardingStep - 1) });
  },
  async onboardingFinish() {
    await window.api.onboardingComplete();
    setState({ onboardingDone: true });
  },
  openSetupHelp() {
    setState({ setupHelpOpen: true });
  },
  closeSetupHelp() {
    setState({ setupHelpOpen: false });
  },
  openMusic() {
    setState({ section: "music", lightbox: null });
    refreshMusicSource();
  },
  async musicChooseDefault(ds) {
    const musicDefault = await window.api.musicSetDefault(ds.value);
    setState({ musicDefault, musicSource: musicDefault });
    refreshMusicSource();
  },
  musicSetSource(ds) {
    if (ds.value === state.musicSource) return;
    setState({ musicSource: ds.value });
    refreshMusicSource();
  },
  musicCloudRefresh() {
    refreshMusicCloud();
  },
  musicCloudUploadFiles() {
    musicCloudUpload(false);
  },
  musicCloudUploadFolders() {
    musicCloudUpload(true);
  },
  musicCloudOpen(ds) {
    if (state.musicCloudPath.length >= 2) return;
    setState({ musicCloudPath: [...state.musicCloudPath, ds.name], musicCloudSelected: {} });
  },
  musicCloudGo(ds) {
    setState({ musicCloudPath: state.musicCloudPath.slice(0, Number(ds.depth)), musicCloudSelected: {} });
  },
  musicCloudToggleSelect(ds, e) {
    if (e) e.stopPropagation();
    setState({ musicCloudSelected: { ...state.musicCloudSelected, [ds.key]: !state.musicCloudSelected[ds.key] } });
  },
  musicCloudToggleSelectAll() {
    const entries = musicCloudEntries();
    const all = entries.length > 0 && musicCloudSelectedKeys().length === entries.length;
    const musicCloudSelected = {};
    if (!all) for (const e of entries) musicCloudSelected[e.key] = true;
    setState({ musicCloudSelected });
  },
  musicCloudClearSelection() {
    setState({ musicCloudSelected: {} });
  },
  musicCloudDeleteSelected() {
    const chosen = new Set(musicCloudSelectedKeys());
    const picked = musicCloudEntries().filter((e) => chosen.has(e.key));
    const ids = [...new Set(picked.flatMap((e) => e.tracks.map((t) => t.id)))];
    if (!ids.length) return;
    const hasFolder = picked.some((e) => e.type === "dir");
    const what = picked.length === 1 ? `"${picked[0].name}"` : `${picked.length} items`;
    openConfirm({
      message: `Delete ${what} from your Light Account${hasFolder ? `, including ${ids.length} track${ids.length === 1 ? "" : "s"}` : ""}? This can't be undone.`,
      confirmLabel: "Delete",
      danger: true,
      run: async () => {
        setState({ musicBusy: "Deleting…" });
        try {
          await window.api.musicCloudDelete(ids);
          showToast(`Deleted ${what}`);
        } catch (err) {
          showToast(cleanIpcError(err));
        }
        setState({ musicBusy: null, musicCloudSelected: {} });
        refreshMusicCloud();
      },
    });
  },
  musicGo(ds) {
    setState({ musicPath: ds.path || "", musicSelected: {}, musicDetail: null, musicNewFolder: null, musicRenaming: null, musicError: null });
    refreshMusic(ds.path || "");
  },
  musicRefresh() {
    refreshMusic();
  },
  musicOpen(ds) {
    const e = state.music.entries.find((x) => x.name === ds.name);
    if (!e) return;
    if (e.type === "dir") return musicActions.musicGo({ path: musicKey(state.musicPath, e.name) });
    setState({ musicDetail: e.name });
    loadMusicInfo(e.name);
  },
  // Top-bar "now playing" button: jump to the folder holding the playing
  // track and open its detail/player panel.
  musicShowNowPlaying() {
    const key = state.musicPlaying;
    if (!key) return;
    const i = key.lastIndexOf("/");
    const folder = i < 0 ? "" : key.slice(0, i);
    const name = key.slice(i + 1);
    setState({ section: "music", lightbox: null, musicPath: folder, musicSelected: {}, musicDetail: name, musicNewFolder: null, musicRenaming: null, musicError: null });
    refreshMusic(folder);
    loadMusicInfo(name);
  },
  musicCloseDetail() {
    setState({ musicDetail: null });
  },
  musicToggleSelect(ds, e) {
    if (e) e.stopPropagation();
    setState({ musicSelected: { ...state.musicSelected, [ds.name]: !state.musicSelected[ds.name] } });
  },
  musicToggleSelectAll() {
    const all = state.music.entries.length > 0 && musicSelectedNames().length === state.music.entries.length;
    const musicSelected = {};
    if (!all) for (const e of state.music.entries) musicSelected[e.name] = true;
    setState({ musicSelected });
  },
  musicClearSelection() {
    setState({ musicSelected: {} });
  },
  async musicUploadFiles() {
    const paths = await window.api.musicPickFiles(false);
    if (paths.length) musicUploadPaths(paths);
  },
  async musicUploadFolders() {
    const paths = await window.api.musicPickFiles(true);
    if (paths.length) musicUploadPaths(paths);
  },
  musicNewFolder() {
    setState({ musicNewFolder: "", musicRenaming: null });
  },
  async musicSubmitNewFolder() {
    const name = (state.musicNewFolder || "").trim();
    if (!name) return;
    try {
      await window.api.musicCreateFolder(state.musicPath, name);
      setState({ musicNewFolder: null });
      refreshMusic();
    } catch (err) {
      showToast(cleanIpcError(err));
    }
  },
  musicStartRename(ds) {
    setState({ musicRenaming: ds.name, musicRenameValue: ds.name, musicNewFolder: null });
    const input = document.querySelector('[data-music-field="rename"]');
    if (input) {
      // Select the name without its extension, like a file manager.
      const dot = ds.name.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 && state.music.entries.find((x) => x.name === ds.name)?.type === "file" ? dot : ds.name.length);
    }
  },
  async musicSubmitRename() {
    const from = state.musicRenaming;
    const to = (state.musicRenameValue || "").trim();
    if (!from) return;
    if (!to || to === from) return setState({ musicRenaming: null });
    const key = musicKey(state.musicPath, from);
    if (state.musicPlaying === key || (state.musicPlaying || "").startsWith(key + "/")) stopMusic();
    try {
      await window.api.musicRename(state.musicPath, from, to);
      const sel = { ...state.musicSelected };
      if (sel[from]) {
        delete sel[from];
        sel[to] = true;
      }
      setState({ musicRenaming: null, musicSelected: sel, musicInfo: {}, ...(state.musicDetail === from ? { musicDetail: to } : {}) });
      if (state.musicDetail === to) loadMusicInfo(to);
      refreshMusic();
    } catch (err) {
      showToast(cleanIpcError(err));
    }
  },
  musicCancelEdit() {
    setState({ musicNewFolder: null, musicRenaming: null });
  },
  musicDeleteSelected() {
    musicDelete(musicSelectedNames());
  },
  musicDeleteOne(ds) {
    musicDelete([ds.name]);
  },
  musicDownloadSelected() {
    musicDownload(musicSelectedNames());
  },
  musicDownloadOne(ds) {
    musicDownload([ds.name]);
  },
  musicSkip(ds) {
    if (!musicAudio.duration) return;
    musicAudio.currentTime = Math.max(0, Math.min(musicAudio.duration, musicAudio.currentTime + Number(ds.delta)));
  },
  musicTogglePlay() {
    const name = state.musicDetail;
    if (!name) return;
    const key = musicKey(state.musicPath, name);
    const info = state.musicInfo[key];
    if (!info || !info.url) return;
    if (state.musicPlaying === key) {
      if (musicAudio.paused) musicAudio.play();
      else musicAudio.pause();
      return;
    }
    ringtoneAudio.pause();
    musicAudio.src = info.url;
    state.musicPlaying = key;
    musicAudio.play().catch((err) => {
      setState({ musicPlaying: null });
      showToast(`Can't play this file here: ${err.message}`);
    });
  },
};

function renderLightOsRow(t) {
  const dotColor = t.installed ? "#34c759" : "rgba(255,255,255,0.25)";
  const rowBg = t.id === state.selectedLightOsId ? "rgba(255,255,255,0.08)" : "transparent";
  return `
  <div data-action="selectLightOsTool" data-id="${esc(t.id)}" style="display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0 10px 2px;border-radius:12px;cursor:pointer;background:${rowBg}">
    <div style="flex:1;min-width:0">
      <div style="font-size:16px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</div>
    </div>
    <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
      <div style="width:6px;height:6px;border-radius:50%;background:${dotColor}"></div>
      <span style="font-size:13px;color:#fff;font-weight:600">${t.installed ? "Installed" : "Not installed"}</span>
    </div>
  </div>`;
}

// Same login/device gating as renderPodcastsView — Light OS tools live on
// the account's Light Phone the same way podcasts/notes do, over the same
// `light` CLI, so listing or changing any of them needs the same Light
// Account sign-in.
function renderLightOsList() {
  const light = state.light;
  const list = state.lightOsTools;
  let body;
  if (light.installed === false) {
    body = `<div style="font-size:13px;color:#f5a623;padding:8px 24px;line-height:1.6">The bundled Light CLI is missing or broken. Try reinstalling Light Phone Manager.</div>`;
  } else if (light.loggedIn === null) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 24px">Checking your Light Account…</div>`;
  } else if (!light.loggedIn) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.45);padding:8px 24px;line-height:1.6">Sign in to your Light Account in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> to manage Light OS tools.</div>`;
  } else if (light.devices.length > 1 && !light.selectedDeviceId) {
    body = `<div style="font-size:13px;color:#f5a623;padding:8px 24px;line-height:1.6">Multiple Light devices found on this account — choose one in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> before managing tools.</div>`;
  } else if (state.lightOsLoading) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 24px">Loading…</div>`;
  } else if (list.length === 0) {
    body = `<div style="padding:40px 20px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35)">No tools found</div>`;
  } else {
    body = list.map(renderLightOsRow).join("");
  }

  const canManage = light.loggedIn && (light.devices.length <= 1 || light.selectedDeviceId);
  const showCount = canManage && !state.lightOsLoading && list.length > 0;

  return `
  <div style="width:350px;flex-shrink:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 14px;display:flex;align-items:baseline;gap:8px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Light OS</div>
      ${showCount ? `<div style="font-size:15px;font-weight:600;color:rgba(255,255,255,0.3)">${list.length}</div>` : ""}
    </div>
    <div data-scroll-key="lightos-list" style="flex:1;min-height:0;overflow-y:auto">${body}</div>
  </div>`;
}

function renderLightOsDetail() {
  const t = state.lightOsTools.find((x) => x.id === state.selectedLightOsId);
  if (!t) {
    return `
    <div style="flex:1;overflow-y:auto;position:relative">
      <div style="height:100%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.3);font-size:14px">Select a tool to see details</div>
    </div>`;
  }
  const busy = !!state.lightOsBusy[t.id];
  return `
  <div style="flex:1;overflow-y:auto;position:relative">
    <div style="padding:22px 48px 60px;max-width:640px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:20px">
        <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">${esc(t.title)}</div>
        ${
          t.installed && !busy
            ? `<div data-action="uninstallLightOsTool" data-id="${esc(t.id)}" style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,120,110,0.8);cursor:pointer;white-space:nowrap;flex-shrink:0;margin-top:12px">UNINSTALL FROM PHONE</div>`
            : ""
        }
      </div>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:28px">
        <div style="width:8px;height:8px;border-radius:50%;background:${t.installed ? "#34c759" : "rgba(255,255,255,0.25)"}"></div>
        <span style="font-size:14px;color:rgba(255,255,255,0.6)">${t.installed ? "Installed on your Light Phone" : "Not installed"}</span>
      </div>
      ${
        busy
          ? `<div style="display:flex;align-items:center;gap:8px">
              <div style="width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,0.2);border-top-color:#fff;animation:lp-spin 0.8s linear infinite"></div>
              <span style="font-size:13px;color:rgba(255,255,255,0.6)">${t.installed ? "Removing" : "Installing"}…</span>
            </div>`
          : !t.installed
          ? `<button data-action="installLightOsTool" data-id="${esc(t.id)}" style="background:#fff;color:#000;border:none;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;cursor:pointer">Install</button>`
          : ""
      }
    </div>
  </div>`;
}

// Same owner/repo normalization github.js's parseRepoUrl does on the main
// side — duplicated here (client-side only, never used for the actual add)
// just to recognize when a Marketplace listing's repo matches something
// already tracked, so Install can skip straight to installing instead of
// erroring with "already tracked".
function parseGithubOwnerRepo(url) {
  if (!url) return null;
  const s = url
    .trim()
    .replace(/^git\+/, "")
    .replace(/\.git$/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^github\.com\//, "")
    .replace(/^\/+|\/+$/g, "");
  const parts = s.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[0]}/${parts[1]}`.toLowerCase();
}

function findTrackedRepoByRepoUrl(url) {
  const target = parseGithubOwnerRepo(url);
  if (!target) return null;
  return state.repos.find((r) => !r.sideloaded && r.repoUrl && parseGithubOwnerRepo(r.repoUrl) === target) || null;
}

function marketplaceCategories() {
  return Array.from(new Set(state.marketplaceApps.map((a) => a.category).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

function filteredMarketplaceApps() {
  const q = state.marketplaceQuery.trim().toLowerCase();
  const list = state.marketplaceApps.filter((a) => {
    if (state.marketplaceCategory !== "all" && a.category !== state.marketplaceCategory) return false;
    if (!q) return true;
    return (
      a.title.toLowerCase().includes(q) ||
      a.author.toLowerCase().includes(q) ||
      a.description.toLowerCase().includes(q) ||
      a.category.toLowerCase().includes(q)
    );
  });
  return list.sort((a, b) => {
    if (state.marketplaceSort === "newest") return (b.dateAdded || "").localeCompare(a.dateAdded || "");
    if (state.marketplaceSort === "updated") return (b.latestRelease.date || "").localeCompare(a.latestRelease.date || "");
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });
}

function marketplaceViewToggle() {
  const btn = (view, icon, title) => `
    <button data-action="setMarketplaceView" data-view="${view}" title="${title}" style="display:flex;align-items:center;justify-content:center;width:28px;height:26px;border-radius:6px;border:none;cursor:pointer;background:${state.marketplaceView === view ? "#fff" : "transparent"};color:${state.marketplaceView === view ? "#000" : "rgba(255,255,255,0.5)"}">${icon}</button>`;
  return `
  <div style="display:flex;align-items:center;gap:2px;background:rgba(255,255,255,0.06);border-radius:8px;padding:2px;flex-shrink:0">
    ${btn("grid", gridIcon(), "Grid view")}
    ${btn("list", listIcon(), "List view")}
  </div>`;
}

function renderMarketplaceControls() {
  const cats = marketplaceCategories();
  const categoryOptions = [{ value: "all", label: "All categories" }, ...cats.map((c) => ({ value: c, label: c }))];
  const sortOptions = [
    { value: "az", label: "A–Z" },
    { value: "newest", label: "Newest" },
    { value: "updated", label: "Last updated" },
  ];
  return `
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
    <input data-bind="marketplaceQuery" data-role="marketplaceSearchInput" value="${esc(state.marketplaceQuery)}" placeholder="Search Marketplace…" style="flex:1;min-width:160px;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none">

    ${renderDropdown({ id: "marketplaceCategory", action: "setMarketplaceCategory", value: state.marketplaceCategory, options: categoryOptions, minWidth: 190, icon: filterIcon() })}
    ${renderDropdown({ id: "marketplaceSort", action: "setMarketplaceSort", value: state.marketplaceSort, options: sortOptions, minWidth: 150 })}
    ${marketplaceViewToggle()}
  </div>`;
}

// Floor height for the no-screenshot placeholder — just keeps it from
// collapsing to nothing on a row where every other card is also short (or
// also a placeholder). Whenever a row has a taller screenshot in it, the
// placeholder's flex:1 (below) fills the rest on its own — see the comment
// there for how that lines its bottom edge up with its row-mates.
const MARKETPLACE_THUMB_HEIGHT = 160;

function renderMarketplaceGridCard(a) {
  const img = a.images[0];
  return `
  <div data-action="selectMarketplaceApp" data-slug="${esc(a.slug)}" style="cursor:pointer;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column">
    <div style="width:100%;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.5)${img ? "" : ";flex:1;display:flex;align-items:center;justify-content:center;min-height:" + MARKETPLACE_THUMB_HEIGHT + "px"}">
      ${
        img
          ? `<img src="${esc(img)}" loading="lazy" style="width:100%;height:auto;display:block">`
          : `<div style="color:rgba(255,255,255,0.25);font-size:12px">No preview</div>`
      }
    </div>
    <div style="padding:12px 14px;display:flex;align-items:center;gap:10px;min-width:0;margin-top:auto">
      ${avatar({ name: a.title }, 30)}
      <div style="min-width:0;flex:1">
        <div style="font-size:14px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.title)}</div>
        <div style="font-size:12px;color:rgba(255,255,255,0.45);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.author || "Unknown")}</div>
      </div>
    </div>
  </div>`;
}

function renderMarketplaceListRow(a) {
  const rowBg = a.slug === state.selectedMarketplaceSlug ? "rgba(255,255,255,0.08)" : "transparent";
  return `
  <div data-action="selectMarketplaceApp" data-slug="${esc(a.slug)}" style="display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0 10px 2px;border-radius:12px;cursor:pointer;background:${rowBg}">
    ${avatar({ name: a.title }, 36)}
    <div style="flex:1;min-width:0">
      <div style="font-size:15px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.title)}</div>
      <div style="font-size:12px;color:rgba(255,255,255,0.4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">${esc(a.author || "Unknown")}${a.category ? ` · ${esc(a.category)}` : ""}</div>
    </div>
  </div>`;
}

// Shared by the initial render and patchMarketplaceResults (the live-typing
// path — see the `input` listener) so both stay in sync with exactly one
// implementation of "what the current filters/sort/view produce".
function renderMarketplaceResultsBody(list) {
  if (state.marketplaceLoading) return `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:12px 24px">Loading…</div>`;
  if (state.marketplaceError) return `<div style="font-size:13px;color:#f5a623;padding:12px 24px;line-height:1.6">${esc(state.marketplaceError)}</div>`;
  if (list.length === 0) return `<div style="padding:40px 20px;text-align:center;font-size:13px;color:rgba(255,255,255,0.35)">No tools found</div>`;
  return state.marketplaceView === "grid"
    ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px">${list.map(renderMarketplaceGridCard).join("")}</div>`
    : list.map(renderMarketplaceListRow).join("");
}

function patchMarketplaceResults() {
  const el = document.querySelector('[data-role="marketplaceResults"]');
  if (!el) return false;
  el.innerHTML = renderMarketplaceResultsBody(filteredMarketplaceApps());
  return true;
}

function renderMarketplaceGridPane() {
  const list = filteredMarketplaceApps();
  return `
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 8px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em;margin-bottom:14px">Marketplace</div>
      ${renderMarketplaceControls()}
    </div>
    <div data-role="marketplaceResults" data-scroll-key="marketplace-grid" style="flex:1;min-height:0;overflow-y:auto;padding:0 24px 60px">${renderMarketplaceResultsBody(list)}</div>
  </div>`;
}

function renderMarketplaceListPane() {
  const list = filteredMarketplaceApps();
  return `
  <div style="width:360px;flex-shrink:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 8px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em;margin-bottom:14px">Marketplace</div>
      ${renderMarketplaceControls()}
    </div>
    <div data-role="marketplaceResults" data-scroll-key="marketplace-list" style="flex:1;min-height:0;overflow-y:auto">${renderMarketplaceResultsBody(list)}</div>
  </div>`;
}

function marketplaceDetailField(label, valueHtml) {
  return `
  <div>
    <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:4px">${esc(label)}</div>
    <div style="font-size:14px;color:rgba(255,255,255,0.85)">${valueHtml}</div>
  </div>`;
}

function renderMarketplaceDetail({ standalone }) {
  const a = state.marketplaceApps.find((x) => x.slug === state.selectedMarketplaceSlug);
  if (!a) {
    return `
    <div style="flex:1;overflow-y:auto;position:relative">
      <div style="height:100%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,0.3);font-size:14px">Select a tool to see details</div>
    </div>`;
  }

  const trackedRepo = findTrackedRepoByRepoUrl(a.repo);
  const installed = !!(trackedRepo && trackedRepo.installedVersion);
  const busy = !!state.marketplaceInstallBusy[a.slug] || !!(trackedRepo && state.activeRepoId === trackedRepo.id);
  const notConnected = state.device.status !== "connected";
  // "Companion Tools" listings are apps that pair with something else (an
  // external server, a browser extension, etc.) rather than something that
  // installs onto the phone itself — there's nothing for Install to do here.
  const isCompanionTool = a.category.trim().toLowerCase() === "companion tools";
  const installDisabled = busy || installed || !a.repo || notConnected;
  const installLabel = busy ? "Installing…" : installed ? "Installed" : "Install";
  const badgeLabels = { light_sdk: "Light SDK", editor_pick: "Editor's Pick" };

  return `
  <div style="flex:1;overflow-y:auto;position:relative">
    <div style="padding:22px 48px 0">
      ${
        standalone
          ? `<div data-action="backToMarketplaceGrid" style="display:flex;align-items:center;gap:6px;color:rgba(255,255,255,0.5);font-size:13px;font-weight:600;cursor:pointer;margin-bottom:18px;width:fit-content">${backArrowIcon()} Back to Marketplace</div>`
          : ""
      }
      <div style="max-width:760px">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:10px">
          <div style="min-width:0">
            <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em;line-height:1.15">${esc(a.title)}</div>
            <div style="font-size:13px;color:rgba(255,255,255,0.45);margin-top:5px">
              ${
                a.authorUrl
                  ? `<span data-action="openRepoUrl" data-url="${esc(a.authorUrl)}" style="color:rgba(255,255,255,0.7);cursor:pointer;text-decoration:underline">${esc(a.author || "Unknown")}</span>`
                  : esc(a.author || "Unknown")
              }${a.category ? ` · ${esc(a.category)}` : ""}
            </div>
          </div>
          ${
            isCompanionTool
              ? ""
              : `<button data-action="installMarketplaceApp" data-slug="${esc(a.slug)}" ${installDisabled ? "disabled" : ""} style="flex-shrink:0;background:${installDisabled ? "rgba(255,255,255,0.1)" : "#fff"};color:${installDisabled ? "rgba(255,255,255,0.4)" : "#000"};border:none;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;cursor:${installDisabled ? "default" : "pointer"};white-space:nowrap">${installLabel}</button>`
          }
        </div>
        ${
          a.badges.length > 0
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px">${a.badges
                .map((b) => `<span style="font-size:11px;font-weight:600;color:rgba(255,255,255,0.6);background:rgba(255,255,255,0.08);border-radius:6px;padding:3px 8px">${esc(badgeLabels[b] || b)}</span>`)
                .join("")}</div>`
            : ""
        }
      </div>
    </div>
    ${
      a.images.length > 0
        ? // The horizontal scrollbar of an overflow-x:auto box always spans
          // that box's own full width, padding included — so the 48px inset
          // matching the rest of the page can't just be padding-left on this
          // same div, or the scrollbar (and the scrollable range with it)
          // starts 48px left of where the first image actually is. Putting
          // the left inset on this non-scrolling wrapper instead keeps the
          // scrolling div's own left edge flush with the first image.
          //
          // No matching padding-right on the scrolling div, deliberately —
          // trailing padding counts toward its scrollable width the same as
          // any image would, so a fixed 48px there made a row that already
          // fit its screenshots (with room to spare) overflow by just that
          // padding and grow a scrollbar for content that was never actually
          // cut off. Whatever space is left over after the last image is
          // real, unpadded slack instead, so the scrollbar only ever shows
          // up when an image genuinely doesn't fit.
          `<div style="padding-left:48px">
            <div style="display:flex;gap:10px;overflow-x:auto;padding:16px 0 6px">
              ${a.images
                .map(
                  (img, i) =>
                    `<img data-action="openMarketplaceLightbox" data-slug="${esc(a.slug)}" data-index="${i}" src="${esc(img)}" style="height:220px;width:auto;display:block;border:1px solid rgba(255,255,255,0.5);flex-shrink:0;cursor:pointer">`
                )
                .join("")}
            </div>
          </div>`
        : ""
    }
    <div style="padding:20px 48px 60px;max-width:760px">
      <div style="font-size:14px;color:rgba(255,255,255,0.65);line-height:1.6;margin-bottom:20px">${renderMarkdown(a.content || a.description)}</div>
      ${
        installed && trackedRepo
          ? `<div data-action="selectRepo" data-id="${esc(trackedRepo.id)}" style="font-size:12px;color:rgba(255,255,255,0.4);cursor:pointer;text-decoration:underline;margin-bottom:24px;display:inline-block">View in Installed →</div>`
          : notConnected
          ? `<div style="font-size:12px;color:#f5a623;margin-bottom:24px">Connect your Light Phone 3 to install.</div>`
          : ""
      }
      <div style="display:flex;flex-direction:column;gap:16px">
        ${a.repo ? marketplaceDetailField("Source", `<span data-action="openRepoUrl" data-url="${esc(a.repo)}" style="color:#fff;cursor:pointer;text-decoration:underline;overflow-wrap:anywhere">${esc(a.repo)}</span>`) : ""}
        ${
          a.latestRelease.version
            ? marketplaceDetailField(
                "Latest release",
                `${a.latestRelease.url ? `<span data-action="openRepoUrl" data-url="${esc(a.latestRelease.url)}" style="color:#fff;cursor:pointer;text-decoration:underline">${esc(a.latestRelease.version)}</span>` : esc(a.latestRelease.version)}${
                  a.latestRelease.date ? ` · ${esc(formatNoteDate(a.latestRelease.date))}` : ""
                }`
              )
            : ""
        }
        ${a.dateAdded ? marketplaceDetailField("Added to Marketplace", esc(formatNoteDate(a.dateAdded))) : ""}
        ${a.permalink ? marketplaceDetailField("Listing", `<span data-action="openRepoUrl" data-url="${esc(a.permalink)}" style="color:#fff;cursor:pointer;text-decoration:underline">View on awesome-light ↗</span>`) : ""}
      </div>
    </div>
  </div>`;
}

function renderMarketplaceView() {
  if (state.marketplaceView === "grid") {
    return state.selectedMarketplaceSlug ? renderMarketplaceDetail({ standalone: true }) : renderMarketplaceGridPane();
  }
  return `${renderMarketplaceListPane()}${renderMarketplaceDetail({ standalone: false })}`;
}

function renderPodcastRow(p) {
  const busy = state.podcastBusy[p.title];
  return `
  <tr style="border-bottom:1px solid rgba(255,255,255,0.06)">
    <td style="padding:10px 14px 10px 0;font-size:14px;font-weight:600;color:#fff">${esc(p.title)}</td>
    <td style="padding:10px 14px;font-size:13px;color:rgba(255,255,255,0.5)">${p.publisher ? esc(p.publisher) : "—"}</td>
    <td style="padding:10px 0;text-align:right;white-space:nowrap">
      ${
        busy
          ? iconSlot({ spinner: true })
          : iconSlot({ icon: deleteIcon(), title: `Remove ${p.title}`, action: "deletePodcast", dataset: { title: p.title } })
      }
    </td>
  </tr>`;
}

function renderPodcastsView() {
  const light = state.light;
  const addBtn = `<button data-action="openAddPodcast" title="Add podcast" style="background:#fff;color:#000;border:none;border-radius:8px;width:28px;height:28px;font-size:18px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;flex-shrink:0">+</button>`;

  let body;
  if (light.installed === false) {
    body = `<div style="font-size:13px;color:#f5a623;padding:8px 0;line-height:1.6">The bundled Light CLI is missing or broken. Try reinstalling Light Phone Manager.</div>`;
  } else if (light.loggedIn === null) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 0">Checking your Light Account…</div>`;
  } else if (!light.loggedIn) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.45);padding:8px 0;line-height:1.6">Sign in to your Light Account in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> to manage podcasts.</div>`;
  } else if (light.devices.length > 1 && !light.selectedDeviceId) {
    body = `<div style="font-size:13px;color:#f5a623;padding:8px 0;line-height:1.6">Multiple Light devices found on this account — choose one in <span data-action="openSettings" data-tab="manager" style="color:#fff;cursor:pointer;text-decoration:underline">Settings</span> before managing podcasts.</div>`;
  } else if (state.podcastsLoading) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:8px 0">Loading…</div>`;
  } else if (state.podcasts.length === 0) {
    body = `<div style="font-size:13px;color:rgba(255,255,255,0.35);padding:8px 0">No podcasts followed yet.</div>`;
  } else {
    body = `
    <table style="width:100%;border-collapse:collapse">
      <thead>
        <tr style="border-bottom:1px solid rgba(255,255,255,0.15)">
          <th style="text-align:left;padding:0 14px 8px 0;font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase">Title</th>
          <th style="text-align:left;padding:0 14px 8px;font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase">Publisher</th>
          <th></th>
        </tr>
      </thead>
      <tbody>${state.podcasts.map(renderPodcastRow).join("")}</tbody>
    </table>`;
  }

  return `
  <div style="flex:1;min-width:0;display:flex;flex-direction:column;min-height:0">
    <div style="padding:22px 24px 8px;display:flex;align-items:center;gap:14px;flex-shrink:0">
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em">Podcasts</div>
      ${light.loggedIn && (light.devices.length <= 1 || light.selectedDeviceId) ? addBtn : ""}
    </div>
    <div data-scroll-key="podcasts" style="flex:1;min-height:0;overflow-y:auto">
      <div style="padding:8px 24px 60px;max-width:760px">${body}</div>
    </div>
  </div>`;
}

function addPodcastTabButton(mode, label) {
  const active = state.addPodcastMode === mode;
  return `<button data-action="setAddPodcastMode" data-mode="${mode}" style="flex:1;background:${active ? "#fff" : "transparent"};color:${active ? "#000" : "rgba(255,255,255,0.55)"};border:1px solid ${active ? "#fff" : "rgba(255,255,255,0.2)"};border-radius:7px;padding:8px 0;font-size:13px;font-weight:700;cursor:pointer">${label}</button>`;
}

function renderPodcastSearchResultRow(r) {
  const busy = state.podcastSearchAddBusy[r.feedUrl];
  const alreadyAdded = state.podcasts.some((p) => p.title.toLowerCase() === r.title.toLowerCase());
  const addLabel = busy ? "Adding…" : alreadyAdded ? "Added" : "Add";
  return `
  <div style="display:flex;align-items:center;gap:12px;padding:8px 4px">
    ${
      r.artwork
        ? `<img src="${esc(r.artwork)}" style="width:44px;height:44px;border-radius:8px;object-fit:cover;flex-shrink:0;border:1px solid rgba(255,255,255,0.1)">`
        : `<div style="width:44px;height:44px;border-radius:8px;background:rgba(255,255,255,0.06);flex-shrink:0"></div>`
    }
    <div style="min-width:0;flex:1">
      <div style="font-size:14px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.title)}</div>
      ${r.author ? `<div style="font-size:12px;color:rgba(255,255,255,0.45);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.author)}</div>` : ""}
    </div>
    <button data-action="addSearchedPodcast" data-feed-url="${esc(r.feedUrl)}" data-title="${esc(r.title)}" ${busy || alreadyAdded ? "disabled" : ""} style="flex-shrink:0;background:${alreadyAdded ? "transparent" : "#fff"};color:${alreadyAdded ? "rgba(255,255,255,0.35)" : "#000"};border:${alreadyAdded ? "1px solid rgba(255,255,255,0.2)" : "none"};border-radius:7px;padding:6px 14px;font-size:12px;font-weight:700;cursor:${busy || alreadyAdded ? "default" : "pointer"}">${addLabel}</button>
  </div>`;
}

function renderPodcastSearchTab() {
  if (state.podcastSearchAvailable === false) {
    return `<div style="font-size:13px;color:rgba(255,255,255,0.45);line-height:1.6;padding:4px 0 2px">Podcast search isn't set up for this build. Use the RSS Feed tab to add a podcast by its feed URL instead.</div>`;
  }
  let resultsBody;
  if (state.podcastSearchError) {
    resultsBody = `<div style="font-size:13px;color:#f5a623;padding:10px 4px">${esc(state.podcastSearchError)}</div>`;
  } else if (state.podcastSearchLoading) {
    resultsBody = `<div style="font-size:13px;color:rgba(255,255,255,0.4);padding:10px 4px">Searching…</div>`;
  } else if (state.podcastSearchResults.length > 0) {
    resultsBody = state.podcastSearchResults.map(renderPodcastSearchResultRow).join("");
  } else if (state.podcastSearchQuery.trim()) {
    resultsBody = `<div style="font-size:13px;color:rgba(255,255,255,0.35);padding:10px 4px">No podcasts found.</div>`;
  } else {
    resultsBody = "";
  }
  return `
  <div style="display:flex;gap:8px;margin-bottom:4px">
    <input data-bind="podcastSearchQuery" data-action="submitOnEnter" value="${esc(state.podcastSearchQuery)}" placeholder="Search podcasts…" autofocus style="flex:1;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none">
    <button data-action="searchPodcasts" ${state.podcastSearchLoading ? "disabled" : ""} style="flex-shrink:0;background:#fff;color:#000;border:none;border-radius:7px;padding:8px 16px;font-size:13px;font-weight:700;cursor:pointer">Search</button>
  </div>
  <div style="max-height:340px;overflow-y:auto">${resultsBody}</div>`;
}

function renderPodcastRssTab() {
  return `
  <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:6px">Podcast RSS feed URL</div>
  <input data-bind="addPodcastUrl" data-action="submitOnEnter" value="${esc(state.addPodcastUrl)}" placeholder="https://feeds.example.com/podcast.rss" ${state.addPodcastBusy ? "disabled" : ""} style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none">
  <div style="display:flex;justify-content:flex-end;margin-top:16px">
    <button data-action="submitAddPodcast" ${state.addPodcastBusy ? "disabled" : ""} style="background:#fff;color:#000;border:none;border-radius:7px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer">${state.addPodcastBusy ? "Adding…" : "Add"}</button>
  </div>`;
}

function renderAddPodcastModal() {
  if (!state.showAddPodcast) return "";
  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:10">
    <div style="width:460px;background:#0a0a0a;border-radius:18px;padding:26px;box-shadow:0 30px 80px rgba(0,0,0,0.6)">
      <div style="font-size:20px;font-weight:500;color:#fff;margin-bottom:18px">Add Podcast</div>
      <div style="display:flex;gap:8px;margin-bottom:20px">${addPodcastTabButton("search", "Search")}${addPodcastTabButton("rss", "RSS Feed")}</div>
      ${state.addPodcastMode === "search" ? renderPodcastSearchTab() : renderPodcastRssTab()}
      <div style="display:flex;justify-content:flex-end;margin-top:18px">
        <button data-action="closeAddPodcast" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:13px;font-weight:600;padding:8px 14px;cursor:pointer">Close</button>
      </div>
    </div>
  </div>`;
}

function renderAddRepoModal() {
  if (!state.showAddRepo) return "";
  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:10">
    <div style="width:420px;background:#0a0a0a;border-radius:18px;padding:26px;box-shadow:0 30px 80px rgba(0,0,0,0.6)">
      <div style="font-size:20px;font-weight:500;color:#fff;margin-bottom:18px">Add Repo</div>
      <div style="font-size:11px;font-weight:600;letter-spacing:0.05em;color:rgba(255,255,255,0.35);text-transform:uppercase;margin-bottom:6px">GitHub repository URL</div>
      <input data-bind="addRepoUrl" data-action="submitOnEnter" value="${esc(state.addRepoUrl)}" placeholder="github.com/author/tool" ${state.addRepoBusy ? "disabled" : ""} style="width:100%;background:transparent;border:none;border-bottom:1px solid rgba(255,255,255,0.2);color:#fff;font-size:15px;padding:6px 0;outline:none;margin-bottom:22px">
      <div style="display:flex;justify-content:flex-end;gap:10px">
        <button data-action="closeAddRepo" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:13px;font-weight:600;padding:8px 14px;cursor:pointer">Cancel</button>
        <button data-action="submitAddRepo" ${state.addRepoBusy ? "disabled" : ""} style="background:#fff;color:#000;border:none;border-radius:7px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer">${state.addRepoBusy ? "Fetching…" : "Add"}</button>
      </div>
    </div>
  </div>`;
}

function renderDropModal() {
  const d = state.drop;
  if (!d) return "";
  const parsed = d.parsed;
  const name = parsed.appName || parsed.packageId || "Unknown Tool";
  const notConnected = state.device.status !== "connected";
  let message;
  if (d.matchId) {
    const repo = state.repos.find((r) => r.id === d.matchId);
    const sameVersion = repo && versionsEqual(repo.installedVersion, parsed.versionName);
    message = sameVersion
      ? `This matches your tracked repo. ${esc(name)} ${esc(parsed.versionName)} is already installed — reinstall it?`
      : `This matches your tracked repo. Install ${esc(name)} ${esc(parsed.versionName)}?`;
  } else {
    message = "This tool isn't tracked from a repo. Install it as a sideloaded tool?";
  }
  const matchedRepoForLabel = d.matchId && state.repos.find((r) => r.id === d.matchId);
  const actionLabel = matchedRepoForLabel && versionsEqual(matchedRepoForLabel.installedVersion, parsed.versionName) ? "Reinstall" : "Install";

  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:10">
    <div style="width:440px;background:#0a0a0a;border-radius:18px;padding:26px;box-shadow:0 30px 80px rgba(0,0,0,0.6)">
      <div style="font-size:20px;font-weight:500;color:#fff;margin-bottom:18px">Install APK</div>
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
        ${avatar({ name, icon: parsed.icon }, 44)}
        <div>
          <div style="font-size:15px;font-weight:600;color:#fff">${esc(name)}</div>
          <div style="font-size:12px;color:rgba(255,255,255,0.4);font-family:'SF Mono',ui-monospace,Menlo,monospace">${esc(parsed.packageId || "unknown")} · ${esc(parsed.versionName || "?")}</div>
        </div>
      </div>
      <div style="font-size:13px;color:rgba(255,255,255,0.6);line-height:1.5;margin-bottom:12px">${message}</div>
      ${notConnected ? `<div style="font-size:12px;color:#f5a623;margin-bottom:10px">Connect your Light Phone 3 to install.</div>` : ""}
      <div style="display:flex;justify-content:flex-end;gap:10px">
        <button data-action="cancelDrop" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:13px;font-weight:600;padding:8px 14px;cursor:pointer">Cancel</button>
        <button data-action="confirmDrop" ${notConnected || state.dropBusy ? "disabled" : ""} style="background:#fff;color:#000;border:none;border-radius:7px;padding:8px 18px;font-size:13px;font-weight:600;cursor:${notConnected || state.dropBusy ? "default" : "pointer"}">${state.dropBusy ? "Installing…" : actionLabel}</button>
      </div>
    </div>
  </div>`;
}

function renderBareTitleBar() {
  const maximizeGlyph = state.windowMaximized ? "❐" : "▢";
  return `
  <div data-titlebar style="height:48px;flex-shrink:0;display:flex;align-items:center;-webkit-app-region:drag">
    <div style="flex:1"></div>
    <div style="display:flex;height:100%">
      <button data-action="winMinimize" title="Minimize" class="winbtn">&#8722;</button>
      <button data-action="winMaximize" title="${state.windowMaximized ? "Restore" : "Maximize"}" class="winbtn" style="font-size:11px">${maximizeGlyph}</button>
      <button data-action="winClose" title="Close" class="winbtn close">&#10005;</button>
    </div>
  </div>`;
}

function helpIcon(size = 15) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><circle cx="12" cy="12" r="10"></circle><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4"></path><line x1="12" y1="17.5" x2="12" y2="17.6"></line></svg>`;
}

// The phone-side setup steps, shown in onboarding and again in the help popup.
function setupStepsHtml() {
  const steps = [
    "Open the Phone tool and call <b>*7412369#</b>",
    "Go to <b>Settings</b>, scroll down and click on <b>Debug</b>",
    "Find the <b>Android Dev Mode</b> toggle and enable it",
    "Connect your Light Phone 3 via USB to your PC/Mac",
  ];
  return `<div style="display:flex;flex-direction:column;gap:14px">${steps
    .map(
      (t, i) => `<div style="display:flex;gap:14px;align-items:flex-start">
        <div style="width:26px;height:26px;border-radius:50%;border:1px solid rgba(255,255,255,0.35);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:#fff;flex-shrink:0">${i + 1}</div>
        <div style="font-size:15px;color:rgba(255,255,255,0.85);line-height:1.5;padding-top:2px">${t}</div>
      </div>`
    )
    .join("")}</div>`;
}

function renderSetupHelpModal() {
  if (!state.setupHelpOpen) return "";
  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:45">
    <div style="width:440px;background:#0a0a0a;border-radius:18px;padding:28px;box-shadow:0 30px 80px rgba(0,0,0,0.6)">
      <div style="font-size:20px;font-weight:600;color:#fff;margin-bottom:6px">Set up your Light Phone 3</div>
      <div style="font-size:13px;color:rgba(255,255,255,0.45);margin-bottom:22px">Follow these steps to let Light Phone Manager talk to your phone.</div>
      ${setupStepsHtml()}
      <div style="display:flex;justify-content:flex-end;margin-top:26px">
        <button data-action="closeSetupHelp" style="background:#fff;color:#000;border:none;border-radius:7px;padding:8px 20px;font-size:13px;font-weight:600;cursor:pointer">Got it</button>
      </div>
    </div>
  </div>`;
}

// First-run flow every user has to go through once: risks (must be
// accepted), features, then phone setup.
function renderOnboarding() {
  if (state.onboardingDone !== false) return "";
  const step = state.onboardingStep;
  let title;
  let body;
  if (step === 2) {
    title = "Before you begin";
    body = `
      <div style="font-size:15px;color:rgba(255,255,255,0.8);line-height:1.65;display:flex;flex-direction:column;gap:14px">
        <p style="margin:0">Light Phone Manager lets you make changes to your Light Phone 3 that <b style="color:#fff">are not supported by the manufacturer</b> and <b style="color:#fff">may void your warranty</b>.</p>
        <p style="margin:0">This includes enabling developer mode (Android Dev Mode) and installing or sideloading third-party applications. These can cause apps or the phone to misbehave, lose data, or stop working properly, and you use them at your own risk.</p>
        <p style="margin:0">Light Phone Manager and its developers, including the developers of any other libraries it uses, <b style="color:#fff">provide no guarantees or warranties</b> and are <b style="color:#fff">not responsible for any issues</b> that may arise from using this software.</p>
      </div>
      <div data-action="onboardingToggleAgree" style="display:flex;align-items:center;gap:12px;margin-top:26px;cursor:pointer;padding:14px 16px;border:1px solid rgba(255,255,255,0.2);border-radius:10px">
        ${checkbox(state.onboardingAgreed, "")}
        <div style="font-size:14px;color:#fff;font-weight:600">I understand the risks and agree to the above</div>
      </div>`;
  } else if (step === 1) {
    title = "Light Phone Manager lets you...";
    const features = [
      "Install applications from the Awesome Light marketplace or sideload an APK from another source",
      "Automatically back up photos and videos to your computer over USB",
      "Manage Music, Podcasts, Ringtones and other media",
      "Manage Notes",
      "Manage Contacts",
      "View and control your Light Phone screen from your PC",
      "…and more!",
    ];
    body = `<div style="display:flex;flex-direction:column;gap:14px">${features
      .map((f) => `<div style="display:flex;gap:14px;align-items:flex-start"><div style="width:6px;height:6px;border-radius:50%;background:#fff;margin-top:9px;flex-shrink:0"></div><div style="font-size:16px;color:rgba(255,255,255,0.85);line-height:1.5">${f}</div></div>`)
      .join("")}</div>`;
  } else {
    title = "Set up your phone";
    body = setupStepsHtml();
  }
  const last = step === 3;
  const canNext = step !== 2 || state.onboardingAgreed;
  const btn = (action, label, primary, disabled) =>
    `<button ${disabled ? "disabled" : `data-action="${action}"`} style="background:${primary ? (disabled ? "rgba(255,255,255,0.2)" : "#fff") : "transparent"};color:${primary ? (disabled ? "rgba(255,255,255,0.4)" : "#000") : "rgba(255,255,255,0.6)"};border:${primary ? "none" : "1px solid rgba(255,255,255,0.25)"};border-radius:8px;padding:10px 24px;font-size:14px;font-weight:600;font-family:inherit;cursor:${disabled ? "default" : "pointer"}">${label}</button>`;
  const dots = [1, 2, 3].map((n) => `<div style="width:8px;height:8px;border-radius:50%;background:${n === step ? "#fff" : "rgba(255,255,255,0.25)"}"></div>`).join("");
  return `
  <div style="position:absolute;inset:0;background:#000;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;overflow-y:auto">
    <div style="width:600px;max-width:100%">
      <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.35);margin-bottom:10px">Step ${step} of 3</div>
      <div style="font-size:32px;font-weight:500;color:#fff;letter-spacing:-0.01em;margin-bottom:26px">${title}</div>
      ${body}
      <div style="display:flex;align-items:center;justify-content:space-between;margin-top:34px">
        <div style="display:flex;gap:8px">${dots}</div>
        <div style="display:flex;gap:10px">
          ${step > 1 ? btn("onboardingBack", "Back", false, false) : ""}
          ${last ? btn("onboardingFinish", "Finish", true, false) : btn("onboardingNext", "Continue", true, !canNext)}
        </div>
      </div>
    </div>
  </div>`;
}

function renderConfirmModal() {
  const c = state.confirmDialog;
  if (!c) return "";
  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:40">
    <div style="width:380px;background:#0a0a0a;border-radius:18px;padding:26px;box-shadow:0 30px 80px rgba(0,0,0,0.6)">
      <div style="font-size:14px;color:rgba(255,255,255,0.8);line-height:1.55;margin-bottom:22px">${esc(c.message)}</div>
      <div style="display:flex;justify-content:flex-end;gap:10px">
        <button data-action="cancelConfirm" style="background:transparent;border:none;color:rgba(255,255,255,0.5);font-size:13px;font-weight:600;padding:8px 14px;cursor:pointer">Cancel</button>
        <button data-action="confirmConfirm" style="background:${c.danger ? "#e5484d" : "#fff"};color:${c.danger ? "#fff" : "#000"};border:none;border-radius:7px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer">${esc(c.confirmLabel)}</button>
      </div>
    </div>
  </div>`;
}

function renderContextMenu() {
  const m = state.contextMenu;
  if (!m) return "";
  const repo = state.repos.find((r) => r.id === m.repoId);
  if (!repo) return "";
  const disabled = !repo.packageId || state.device.status !== "connected";
  const title = state.device.status !== "connected" ? "Connect your Light Phone 3 to launch apps" : !repo.packageId ? "No package to launch" : "";
  const itemStyle = (dis) =>
    `padding:9px 12px;border-radius:7px;font-size:13px;font-weight:600;color:${dis ? "rgba(255,255,255,0.3)" : "#fff"};cursor:${dis ? "default" : "pointer"}`;
  const hoverAttrs = `onmouseover="this.style.background='rgba(255,255,255,0.08)'" onmouseout="this.style.background='transparent'"`;
  return `
  <div data-action="closeContextMenu" style="position:fixed;inset:0;z-index:50"></div>
  <div style="position:fixed;left:${m.x}px;top:${m.y}px;z-index:51;min-width:170px;background:#181818;border:1px solid rgba(255,255,255,0.1);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,0.55);padding:6px;">
    <div data-action="launchApp" data-id="${esc(repo.id)}" title="${esc(title)}" style="${itemStyle(disabled)}" ${disabled ? "" : hoverAttrs}>Launch App</div>
    <div data-action="viewAppLogs" data-id="${esc(repo.id)}" title="${esc(title)}" style="${itemStyle(disabled)}" ${disabled ? "" : hoverAttrs}>View Logs</div>
  </div>`;
}

function renderAppLogsModal() {
  const a = state.appLogs;
  if (!a) return "";
  const repo = state.repos.find((r) => r.id === a.repoId);
  return `
  <div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:40">
    <div style="width:640px;max-width:90%;height:70%;background:#0a0a0a;border-radius:18px;padding:22px;box-shadow:0 30px 80px rgba(0,0,0,0.6);display:flex;flex-direction:column">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;flex-shrink:0">
        <div style="font-size:16px;font-weight:700;color:#fff">${esc(repo ? repo.name : "App")} logs</div>
        <div data-action="closeAppLogs" style="font-size:12px;font-weight:600;color:rgba(255,255,255,0.5);cursor:pointer">CLOSE</div>
      </div>
      ${
        a.error
          ? `<div style="font-size:13px;color:#f5a623">${esc(a.error)}</div>`
          : `<div data-role="appLogsBox" style="flex:1;overflow-y:auto;background:#000;border-radius:10px;padding:12px 14px;font-family:'SF Mono',ui-monospace,Menlo,monospace;font-size:12px;color:#8fd19e">
              ${a.lines.map((l) => `<div style="white-space:pre-wrap;line-height:1.6">${esc(l)}</div>`).join("")}
              ${a.lines.length === 0 ? `<div style="color:rgba(255,255,255,0.3)">${a.loading ? "Waiting for output…" : "No output yet."}</div>` : ""}
            </div>`
      }
    </div>
  </div>`;
}

function renderToast() {
  if (!state.toast) return "";
  return `<div style="position:absolute;bottom:24px;left:50%;transform:translateX(-50%);background:#0a0a0a;color:#fff;font-size:13px;font-weight:600;padding:10px 18px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,0.55);z-index:20">${esc(state.toast)}</div>`;
}

// Scroll positions of elements tagged with [data-scroll-key], keyed by that
// attribute's value. render() replaces app.innerHTML wholesale on every
// setState, which would otherwise snap any scrolled view (e.g. the ringtones
// list) back to the top whenever something unrelated changes (like starting
// a sound preview). Saved before the DOM is torn down, restored after.
const scrollPositions = {};

function render() {
  const app = document.getElementById("app");
  app.querySelectorAll("[data-scroll-key]").forEach((el) => {
    scrollPositions[el.getAttribute("data-scroll-key")] = el.scrollTop;
  });
  // Until we know the user has finished onboarding, draw nothing but the
  // window chrome (and the onboarding itself) so the app UI never flashes.
  const gated = state.onboardingDone !== true;
  app.innerHTML = gated
    ? `${renderBareTitleBar()}<div style="flex:1;display:flex;min-height:0;position:relative">${renderOnboarding()}</div>`
    : `
    ${renderTopBar()}
    <div style="flex:1;display:flex;min-height:0;position:relative">
      ${renderSidebar()}
      ${
        state.section === "media"
          ? renderMediaView()
          : state.section === "music"
          ? renderMusicView()
          : state.section === "install"
          ? renderInstallView()
          : state.section === "settings"
          ? renderSettingsView()
          : state.section === "ringtones"
          ? renderRingtonesView()
          : state.section === "podcasts"
          ? renderPodcastsView()
          : state.section === "notes"
          ? renderNotesView()
          : state.section === "contacts"
          ? renderContactsView()
          : state.section === "lightos"
          ? `${renderLightOsList()}${renderLightOsDetail()}`
          : state.section === "marketplace"
          ? renderMarketplaceView()
          : `${renderList()}${renderDetail()}`
      }
      ${renderAddRepoModal()}
      ${renderAddPodcastModal()}
      ${renderDropModal()}
      ${renderConfirmModal()}
      ${renderUpdateModal()}
      ${renderContextMenu()}
      ${renderNoteContextMenu()}
      ${renderAppLogsModal()}
      ${renderLightbox()}
      ${renderSetupHelpModal()}
      ${renderToast()}
    </div>
  `;
  wireVideoDurations();
  wireInstallDropZone();
  wireMusicDropZone();
  const autofocus = app.querySelector("[data-autofocus]");
  if (autofocus) {
    autofocus.focus();
    autofocus.setSelectionRange(autofocus.value.length, autofocus.value.length);
  }
  app.querySelectorAll("[data-scroll-key]").forEach((el) => {
    const key = el.getAttribute("data-scroll-key");
    if (key in scrollPositions) el.scrollTop = scrollPositions[key];
  });
  const logsBox = app.querySelector('[data-role="appLogsBox"]');
  if (logsBox) logsBox.scrollTop = logsBox.scrollHeight;
  ensureLightboxMediaInfo();
}

/* ---------- actions ---------- */

const actions = {
  cancelConfirm() {
    pendingConfirm = null;
    setState({ confirmDialog: null });
  },
  confirmConfirm() {
    const run = pendingConfirm;
    pendingConfirm = null;
    setState({ confirmDialog: null });
    if (run) run();
  },
  selectMedia(ds) {
    setState({ section: "media", mediaKey: ds.key, lightbox: null });
  },
  openInstallView() {
    setState({ section: "install" });
  },
  openSettings(ds) {
    // Links that say "sign in to your Light Account in Settings" pass
    // data-tab="manager"; the sidebar entry passes none and keeps whichever
    // tab was last open.
    setState({ section: "settings", ...(ds && ds.tab ? { settingsTab: ds.tab } : {}) });
    // state.osSettings may still hold whatever was cached at boot/connect
    // time — see the os-settings:refresh handler in main.js for why that can
    // be stale on the very first visit — so pull a current read each time
    // this screen is opened rather than trusting it's still accurate.
    if (state.device.status === "connected") {
      window.api.osSettingsRefresh().then(applyOsSettings).catch(() => {});
      refreshLaunchers();
    }
  },
  selectSettingsTab(ds) {
    setState({ settingsTab: ds.tab });
  },
  openRingtones() {
    setState({ section: "ringtones" });
    refreshRingtones();
  },
  openPodcasts() {
    setState({ section: "podcasts" });
    refreshPodcasts();
  },
  openAddPodcast() {
    setState({
      showAddPodcast: true,
      addPodcastMode: state.podcastSearchAvailable === false ? "rss" : "search",
      addPodcastUrl: "",
      podcastSearchQuery: "",
      podcastSearchResults: [],
      podcastSearchError: null,
    });
  },
  closeAddPodcast() {
    setState({ showAddPodcast: false });
  },
  setAddPodcastMode(ds) {
    if (state.addPodcastMode === ds.mode) return;
    setState({ addPodcastMode: ds.mode });
  },
  async searchPodcasts() {
    const term = state.podcastSearchQuery.trim();
    if (!term || state.podcastSearchLoading) return;
    setState({ podcastSearchLoading: true, podcastSearchError: null });
    try {
      const results = await window.api.podcastsSearch(term);
      setState({ podcastSearchResults: results, podcastSearchLoading: false });
    } catch (err) {
      setState({ podcastSearchLoading: false, podcastSearchError: err.message || "Search failed" });
    }
  },
  async addSearchedPodcast(ds) {
    if (state.podcastSearchAddBusy[ds.feedUrl]) return;
    setState({ podcastSearchAddBusy: { ...state.podcastSearchAddBusy, [ds.feedUrl]: true } });
    try {
      const podcasts = await window.api.podcastsAdd(ds.feedUrl);
      setState({ podcasts, podcastSearchAddBusy: { ...state.podcastSearchAddBusy, [ds.feedUrl]: false } });
    } catch (err) {
      setState({ podcastSearchAddBusy: { ...state.podcastSearchAddBusy, [ds.feedUrl]: false } });
      showToast(err.message || "Couldn't add that podcast");
    }
  },
  async submitAddPodcast() {
    const url = state.addPodcastUrl.trim();
    if (!url || state.addPodcastBusy) return;
    setState({ addPodcastBusy: true });
    try {
      const podcasts = await window.api.podcastsAdd(url);
      // main.js already sends the "Podcast added" toast once the CLI call
      // resolves — no need to show a second one here.
      setState({ showAddPodcast: false, addPodcastBusy: false, podcasts });
    } catch (err) {
      setState({ addPodcastBusy: false });
      showToast(err.message || "Couldn't add that podcast");
    }
  },
  deletePodcast(ds) {
    openConfirm({
      message: `Remove "${ds.title}" from your podcasts?`,
      confirmLabel: "Remove",
      danger: true,
      run: () => actions.performDeletePodcast(ds),
    });
  },
  async performDeletePodcast(ds) {
    setState({ podcastBusy: { ...state.podcastBusy, [ds.title]: true } });
    try {
      await window.api.podcastsRemove(ds.title);
      // Removed locally right away rather than waiting on a second `light`
      // round trip (its own Python process + a call to Light's API) just to
      // refetch a list we can already produce ourselves — that second call
      // was most of what made this feel slow. A silent background refresh
      // still follows to reconcile, in case the delete didn't actually
      // match what's on the account (e.g. a stale title).
      setState({
        podcasts: state.podcasts.filter((p) => p.title !== ds.title),
        podcastBusy: { ...state.podcastBusy, [ds.title]: false },
      });
      refreshPodcasts({ silent: true });
    } catch (err) {
      showToast(err.message || "Couldn't remove that podcast");
      setState({ podcastBusy: { ...state.podcastBusy, [ds.title]: false } });
    }
  },
  openNotes() {
    setState({ section: "notes" });
    refreshNotes();
  },
  openLightOs() {
    setState({ section: "lightos" });
    refreshLightOsTools();
  },
  selectLightOsTool(ds) {
    setState({ selectedLightOsId: ds.id });
  },
  async installLightOsTool(ds) {
    if (state.lightOsBusy[ds.id]) return;
    setState({ lightOsBusy: { ...state.lightOsBusy, [ds.id]: true } });
    try {
      const lightOsTools = await window.api.lightOsInstall(ds.id);
      setState({ lightOsTools, lightOsBusy: { ...state.lightOsBusy, [ds.id]: false } });
    } catch (err) {
      setState({ lightOsBusy: { ...state.lightOsBusy, [ds.id]: false } });
      showToast(err.message || "Couldn't install that tool");
    }
  },
  uninstallLightOsTool(ds) {
    const tool = state.lightOsTools.find((t) => t.id === ds.id);
    if (!tool) return;
    openConfirm({
      message: `Uninstall ${tool.title} from your Light Phone 3? This can't be undone and its data will be lost — back up anything you want to keep first.`,
      confirmLabel: "Uninstall",
      danger: true,
      run: () => actions.performUninstallLightOsTool(ds),
    });
  },
  async performUninstallLightOsTool(ds) {
    setState({ lightOsBusy: { ...state.lightOsBusy, [ds.id]: true } });
    try {
      const lightOsTools = await window.api.lightOsUninstall(ds.id);
      setState({ lightOsTools, lightOsBusy: { ...state.lightOsBusy, [ds.id]: false } });
    } catch (err) {
      setState({ lightOsBusy: { ...state.lightOsBusy, [ds.id]: false } });
      showToast(err.message || "Couldn't uninstall that tool");
    }
  },
  openMarketplace() {
    setState({ section: "marketplace" });
    refreshMarketplace();
  },
  setMarketplaceView(ds) {
    if (state.marketplaceView === ds.view) return;
    // Switching views can leave a stale selection dangling in the mode
    // that just got left (grid's standalone detail has no list to return
    // to in list mode, and vice versa reads oddly) — grid starts fresh with
    // nothing selected, while list always shows a detail pane next to the
    // list itself, so it starts on whatever's first under the current
    // search/filter/sort instead of sitting empty.
    const firstSlug = ds.view === "list" ? (filteredMarketplaceApps()[0] || {}).slug || null : null;
    setState({ marketplaceView: ds.view, selectedMarketplaceSlug: firstSlug });
  },
  toggleDropdown(ds, e) {
    if (state.openDropdown === ds.id) {
      setState({ openDropdown: null, openDropdownRect: null });
      return;
    }
    const btn = e.target.closest('[data-action="toggleDropdown"]');
    if (!btn) return;
    // Computed once, here, rather than positioned via CSS off the button —
    // see the comment on renderDropdown for why (this dropdown can open
    // from inside a pane that clips position:absolute children).
    const r = btn.getBoundingClientRect();
    const minWidth = Number(btn.dataset.minWidth) || 170;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - minWidth - 12));
    setState({ openDropdown: ds.id, openDropdownRect: { top: r.bottom + 6, left } });
  },
  closeDropdowns() {
    setState({ openDropdown: null, openDropdownRect: null });
  },
  setMarketplaceCategory(ds) {
    setState({ marketplaceCategory: ds.value, openDropdown: null, openDropdownRect: null });
  },
  async setLauncher(ds) {
    setState({ openDropdown: null, openDropdownRect: null });
    if (!ds.value || state.device.status !== "connected" || state.launchers.busy || ds.value === state.launchers.current) return;
    setState({ launchers: { ...state.launchers, busy: true } });
    try {
      const result = await window.api.launchersSet(ds.value);
      setState({ launchers: { list: result.launchers, current: result.current, loading: false, busy: false } });
    } catch (err) {
      setState({ launchers: { ...state.launchers, busy: false } });
      showToast(err.message || "Couldn't switch launcher");
    }
  },
  setMarketplaceSort(ds) {
    setState({ marketplaceSort: ds.value, openDropdown: null, openDropdownRect: null });
  },
  selectMarketplaceApp(ds) {
    setState({ selectedMarketplaceSlug: ds.slug });
    const app = state.marketplaceApps.find((a) => a.slug === ds.slug);
    if (app && app.repo && !app.liveChecked) {
      app.liveChecked = true;
      window.api.marketplaceLiveRelease(app.repo).then((live) => {
        if (!live) return;
        setState({
          marketplaceApps: state.marketplaceApps.map((a) => (a.slug === ds.slug ? { ...a, latestRelease: live } : a)),
        });
      });
    }
  },
  backToMarketplaceGrid() {
    setState({ selectedMarketplaceSlug: null });
  },
  // Reuses the exact same repos:add flow as the "Add Repo" modal (see
  // submitAddRepo) — a Marketplace install is just that, aimed at a repo URL
  // from the listing instead of one typed in by hand — and then chains
  // straight into installLatest so "Install" here really does finish with
  // the tool installed on the phone, not just tracked.
  async installMarketplaceApp(ds) {
    const app = state.marketplaceApps.find((a) => a.slug === ds.slug);
    if (!app || state.marketplaceInstallBusy[ds.slug]) return;
    if (app.category.trim().toLowerCase() === "companion tools") return; // no Install button for these — see renderMarketplaceDetail
    if (!app.repo) {
      showToast("This tool doesn't list a source repo to install from.");
      return;
    }
    setState({ marketplaceInstallBusy: { ...state.marketplaceInstallBusy, [ds.slug]: true } });
    let repo = findTrackedRepoByRepoUrl(app.repo);
    try {
      if (!repo) repo = await window.api.reposAdd(app.repo);
    } catch (err) {
      setState({ marketplaceInstallBusy: { ...state.marketplaceInstallBusy, [ds.slug]: false } });
      showToast(err.message || "Couldn't add that tool's repo");
      return;
    }
    // reposAdd's own "repos:changed" broadcast (see main.js) normally beats
    // its invoke() reply back to the renderer, so state.repos usually
    // already has this by now — but installLatest below looks the repo up
    // by id in state.repos and silently no-ops if it's missing, so this
    // merge guarantees that lookup succeeds even if that event is still in
    // flight, rather than relying on the two staying in that order.
    if (!state.repos.some((r) => r.id === repo.id)) {
      setState({ repos: [...state.repos, repo] });
    }
    setState({ marketplaceInstallBusy: { ...state.marketplaceInstallBusy, [ds.slug]: false } });
    if (repo.installedVersion) {
      showToast(`${repo.name} is already installed`);
      return;
    }
    await actions.installLatest({ id: repo.id });
  },
  // Opens a draft that only exists in the renderer — nothing is created on
  // the account until Save is clicked (see NEW_NOTE_ID). Silently discards
  // whatever draft was already open if this is clicked again or another
  // note is selected before saving; there's nothing server-side to clean up
  // since it was never created.
  addNote() {
    setState({
      selectedNoteId: NEW_NOTE_ID,
      noteDetail: { id: NEW_NOTE_ID, title: "", noteType: "text", updatedAt: null, content: "" },
      noteDetailLoading: false,
      noteEditTitle: "",
      noteEditContent: "",
    });
  },
  async selectNote(ds) {
    if (state.selectedNoteId === ds.id) return;
    setState({ selectedNoteId: ds.id, noteDetail: null, noteDetailLoading: true, noteEditTitle: "", noteEditContent: "" });
    try {
      const note = await window.api.notesGet(ds.id);
      // The user may have clicked another note (or navigated away) while
      // this was in flight — don't clobber whatever's selected now with a
      // response for a note that's no longer the one on screen.
      if (state.selectedNoteId !== ds.id) return;
      setState({ noteDetail: note, noteDetailLoading: false, noteEditTitle: note.title, noteEditContent: note.content || "" });
    } catch (err) {
      if (state.selectedNoteId !== ds.id) return;
      setState({ noteDetailLoading: false });
      showToast(err.message || "Couldn't load that note");
    }
  },
  // Only runs on an explicit click of the Save button — each save is its
  // own `light` invocation (a fresh Python process round-tripping to
  // Light's API), so saving on every keystroke or field blur made normal
  // typing/tabbing feel laggy. A new note (NEW_NOTE_ID) is created here for
  // the first time; after that, saves are ordinary updates.
  async saveNote() {
    const n = state.noteDetail;
    if (!n || n.noteType === "audio" || state.noteSaving || !noteIsDirty()) return;
    const title = state.noteEditTitle.trim() || "Untitled";
    const content = state.noteEditContent;
    setState({ noteSaving: true });
    try {
      const saved = n.id === NEW_NOTE_ID ? await window.api.notesCreate(title, content) : await window.api.notesUpdate(n.id, { title, content });
      const merged = { ...saved, content };
      const stillSelected = state.selectedNoteId === n.id;
      setState({
        // The save itself always went through — only the fields that reflect
        // what's on screen right now are conditional on not having navigated
        // away to a different note in the meantime.
        ...(stillSelected ? { selectedNoteId: merged.id, noteDetail: merged, noteEditTitle: merged.title } : {}),
        noteSaving: false,
        notes:
          n.id === NEW_NOTE_ID
            ? [merged, ...state.notes].sort(sortNotesByUpdated)
            : state.notes.map((x) => (x.id === n.id ? { ...x, title: merged.title, updatedAt: merged.updatedAt, preview: content.split("\n")[0] || "" } : x)).sort(sortNotesByUpdated),
      });
    } catch (err) {
      setState({ noteSaving: false });
      showToast(err.message || "Couldn't save that note");
    }
  },
  deleteNote(ds) {
    const note = state.notes.find((n) => n.id === ds.id) || state.noteDetail;
    setState({ noteContextMenu: null });
    openConfirm({
      message: `Delete "${(note && note.title) || "this note"}"? This can't be undone.`,
      confirmLabel: "Delete",
      danger: true,
      run: () => actions.performDeleteNote(ds),
    });
  },
  async performDeleteNote(ds) {
    setState({ noteBusy: { ...state.noteBusy, [ds.id]: true } });
    try {
      await window.api.notesRemove(ds.id);
      const wasSelected = state.selectedNoteId === ds.id;
      setState({
        notes: state.notes.filter((n) => n.id !== ds.id),
        noteBusy: { ...state.noteBusy, [ds.id]: false },
        ...(wasSelected ? { selectedNoteId: null, noteDetail: null, noteEditTitle: "", noteEditContent: "" } : {}),
      });
    } catch (err) {
      showToast(err.message || "Couldn't delete that note");
      setState({ noteBusy: { ...state.noteBusy, [ds.id]: false } });
    }
  },
  closeNoteContextMenu() {
    setState({ noteContextMenu: null });
  },
  openContacts() {
    setState({ section: "contacts" });
    refreshContacts();
  },
  // Opens a draft that only exists in the renderer — nothing is created on
  // the account until Save is clicked (see NEW_CONTACT_ID), same as addNote.
  addContact() {
    setState({
      selectedContactId: NEW_CONTACT_ID,
      contactDetail: { id: NEW_CONTACT_ID, firstName: "", lastName: "", number: "" },
      contactEditFirstName: "",
      contactEditLastName: "",
      contactEditNumber: "",
    });
  },
  // Unlike selectNote, this needs no round trip — contacts:list already
  // returns every field for every contact (see light.js's contactsList), so
  // the row clicked already has everything the detail pane needs.
  selectContact(ds) {
    if (state.selectedContactId === ds.id) return;
    const c = state.contacts.find((x) => x.id === ds.id);
    if (!c) return;
    setState({
      selectedContactId: c.id,
      contactDetail: c,
      contactEditFirstName: c.firstName || "",
      contactEditLastName: c.lastName || "",
      contactEditNumber: c.number || "",
    });
  },
  async saveContact() {
    const c = state.contactDetail;
    if (!c || state.contactSaving || !contactIsDirty()) return;
    const firstName = state.contactEditFirstName.trim();
    const lastName = state.contactEditLastName.trim();
    const number = state.contactEditNumber.trim();
    if (!firstName || !number) return;
    setState({ contactSaving: true });
    try {
      const saved =
        c.id === NEW_CONTACT_ID
          ? await window.api.contactsAdd(firstName, lastName, number)
          : await window.api.contactsUpdate(c.id, { firstName, lastName, number });
      const stillSelected = state.selectedContactId === c.id;
      setState({
        // The save itself always went through — only the fields reflecting
        // what's on screen right now are conditional on not having navigated
        // away to a different contact in the meantime.
        ...(stillSelected
          ? { selectedContactId: saved.id, contactDetail: saved, contactEditFirstName: saved.firstName, contactEditLastName: saved.lastName, contactEditNumber: saved.number }
          : {}),
        contactSaving: false,
        contacts: (c.id === NEW_CONTACT_ID ? [...state.contacts, saved] : state.contacts.map((x) => (x.id === c.id ? saved : x))).sort((a, b) =>
          contactDisplayName(a).localeCompare(contactDisplayName(b), undefined, { sensitivity: "base" })
        ),
      });
    } catch (err) {
      setState({ contactSaving: false });
      showToast(err.message || "Couldn't save that contact");
    }
  },
  deleteContact(ds) {
    const contact = state.contacts.find((c) => c.id === ds.id) || state.contactDetail;
    openConfirm({
      message: `Delete ${(contact && contactDisplayName(contact)) || "this contact"}? This can't be undone.`,
      confirmLabel: "Delete",
      danger: true,
      run: () => actions.performDeleteContact(ds),
    });
  },
  async performDeleteContact(ds) {
    setState({ contactBusy: { ...state.contactBusy, [ds.id]: true } });
    try {
      await window.api.contactsRemove(ds.id);
      const wasSelected = state.selectedContactId === ds.id;
      setState({
        contacts: state.contacts.filter((c) => c.id !== ds.id),
        contactBusy: { ...state.contactBusy, [ds.id]: false },
        ...(wasSelected ? { selectedContactId: null, contactDetail: null, contactEditFirstName: "", contactEditLastName: "", contactEditNumber: "" } : {}),
      });
    } catch (err) {
      showToast(err.message || "Couldn't delete that contact");
      setState({ contactBusy: { ...state.contactBusy, [ds.id]: false } });
    }
  },
  // The file picker (and the toast reporting how many contacts came in) both
  // live in the main process — see contacts:import in main.js — since the
  // renderer can't see the real filesystem (index.html's CSP) or resolve a
  // dropped <input type=file>'s path to anything `light contacts import`
  // could read. A null result just means the dialog was canceled.
  async importContacts() {
    if (state.contactImportBusy) return;
    setState({ contactImportBusy: true });
    try {
      const contacts = await window.api.contactsImport();
      if (contacts) setState({ contacts });
    } catch (err) {
      showToast(err.message || "Couldn't import that file");
    } finally {
      setState({ contactImportBusy: false });
    }
  },
  async exportContacts() {
    if (state.contactExportBusy || state.contacts.length === 0) return;
    setState({ contactExportBusy: true });
    try {
      await window.api.contactsExport();
    } catch (err) {
      showToast(err.message || "Couldn't export contacts");
    } finally {
      setState({ contactExportBusy: false });
    }
  },
  async submitLightLogin() {
    const email = state.lightEmail.trim();
    const password = state.lightPassword;
    if (!email || !password || state.lightLoginBusy) return;
    setState({ lightLoginBusy: true, lightLoginError: null });
    try {
      const light = await window.api.lightLogin(email, password);
      // Clear the password out of renderer state the instant it's no longer
      // needed, win or lose — it has nowhere else to live once this returns.
      setState({ light, lightPassword: "", lightLoginBusy: false });
      if (light.loggedIn) {
        showToast("Signed in to Light Account");
        refreshPodcasts();
        refreshNotes();
        refreshContacts();
      }
    } catch (err) {
      setState({ lightPassword: "", lightLoginBusy: false, lightLoginError: err.message || "Sign in failed" });
    }
  },
  async selectLightDevice(ds) {
    if (!ds.value || state.lightDeviceSelectBusy) return;
    setState({ lightDeviceSelectBusy: true });
    try {
      const light = await window.api.lightSelectDevice(ds.value);
      setState({ light, lightDeviceSelectBusy: false });
      showToast("Device selected");
      refreshPodcasts();
      refreshNotes();
      refreshContacts();
    } catch (err) {
      setState({ lightDeviceSelectBusy: false });
      showToast(err.message || "Couldn't select that device");
    }
  },
  async lightLogout() {
    if (state.lightLogoutBusy) return;
    setState({ lightLogoutBusy: true });
    try {
      const light = await window.api.lightLogout();
      setState({
        light,
        lightLogoutBusy: false,
        podcasts: [],
        notes: [],
        selectedNoteId: null,
        noteDetail: null,
        contacts: [],
        contactsQuery: "",
        selectedContactId: null,
        contactDetail: null,
      });
      showToast("Signed out of Light Account");
    } catch (err) {
      setState({ lightLogoutBusy: false });
      showToast(err.message || "Sign out failed");
    }
  },
  async toggleRingtonePlayback(ds) {
    if (state.playingRingtone === ds.remote) {
      stopRingtonePlayback();
      return;
    }
    if (state.device.status !== "connected" || state.ringtonePlayLoading[ds.remote]) return;
    stopRingtonePlayback();
    setState({ ringtonePlayLoading: { ...state.ringtonePlayLoading, [ds.remote]: true } });
    try {
      const url = await window.api.ringtonesGetPlayUrl(ds.remote);
      ringtoneAudio.src = url;
      await ringtoneAudio.play();
      setState({ playingRingtone: ds.remote });
    } catch (err) {
      showToast(err.message || "Couldn't play that sound");
    } finally {
      setState({ ringtonePlayLoading: { ...state.ringtonePlayLoading, [ds.remote]: false } });
    }
  },
  async uploadRingtone(ds) {
    if (state.device.status !== "connected" || state.ringtoneBusy[ds.remote]) return;
    stopRingtonePlayback();
    setState({ ringtoneBusy: { ...state.ringtoneBusy, [ds.remote]: true } });
    try {
      const result = await window.api.ringtonesUpload(ds.remote, ds.backup);
      if (result) setState({ ringtones: result });
    } catch (err) {
      showToast(err.message || "Couldn't replace that sound");
    } finally {
      setState({ ringtoneBusy: { ...state.ringtoneBusy, [ds.remote]: false } });
    }
  },
  async restoreRingtone(ds) {
    if (state.device.status !== "connected" || state.ringtoneBusy[ds.remote]) return;
    stopRingtonePlayback();
    setState({ ringtoneBusy: { ...state.ringtoneBusy, [ds.remote]: true } });
    try {
      const result = await window.api.ringtonesRestore(ds.remote, ds.backup);
      if (result) setState({ ringtones: result });
    } catch (err) {
      showToast(err.message || "Couldn't restore that sound");
    } finally {
      setState({ ringtoneBusy: { ...state.ringtoneBusy, [ds.remote]: false } });
    }
  },
  async toggleAnimations() {
    if (state.device.status !== "connected" || state.osSettingsBusy.animations) return;
    const next = !state.osSettings.animationsOn;
    setState({ osSettingsBusy: { ...state.osSettingsBusy, animations: true } });
    try {
      const os = await window.api.osSettingsSetAnimations(next);
      setState({ osSettings: os });
    } catch (err) {
      showToast(err.message || "Couldn't change OS animations");
    } finally {
      setState({ osSettingsBusy: { ...state.osSettingsBusy, animations: false } });
    }
  },
  async toggleShowExternalTools() {
    if (state.device.status !== "connected" || state.osSettingsBusy.showExternalTools) return;
    const next = !state.osSettings.showExternalTools;
    setState({ osSettingsBusy: { ...state.osSettingsBusy, showExternalTools: true } });
    try {
      const os = await window.api.osSettingsSetShowExternalTools(next);
      setState({ osSettings: os });
    } catch (err) {
      showToast(err.message || "Couldn't change that setting");
    } finally {
      setState({ osSettingsBusy: { ...state.osSettingsBusy, showExternalTools: false } });
    }
  },
  async toggleChromiumHidden() {
    if (state.device.status !== "connected" || state.osSettingsBusy.chromium || state.osSettings.chromiumAvailable === false) return;
    const next = !state.osSettings.chromiumHidden;
    setState({ osSettingsBusy: { ...state.osSettingsBusy, chromium: true } });
    try {
      const os = await window.api.osSettingsSetChromiumHidden(next);
      setState({ osSettings: os });
    } catch (err) {
      showToast(err.message || "Couldn't change that setting");
    } finally {
      setState({ osSettingsBusy: { ...state.osSettingsBusy, chromium: false } });
    }
  },
  selectNav(ds) {
    setState({ section: "tools", nav: ds.nav, category: "all" });
  },
  selectCategory(ds) {
    setState({ section: "tools", category: ds.cat });
  },
  selectRepo(ds) {
    setState({ section: "tools", selectedId: ds.id });
  },
  openAddRepo() {
    setState({ showAddRepo: true, addRepoUrl: "" });
  },
  closeAddRepo() {
    setState({ showAddRepo: false });
  },
  async submitAddRepo() {
    const url = state.addRepoUrl.trim();
    if (!url || state.addRepoBusy) return;
    setState({ addRepoBusy: true });
    try {
      const repo = await window.api.reposAdd(url);
      setState({
        showAddRepo: false,
        addRepoBusy: false,
        nav: "repos",
        category: "all",
        selectedId: repo.id,
      });
      showToast(`${repo.name} added`);
    } catch (err) {
      setState({ addRepoBusy: false });
      showToast(err.message || "Couldn't add that repo");
    }
  },
  toggleLog(ds) {
    setState({ logOpen: { ...state.logOpen, [ds.id]: !state.logOpen[ds.id] } });
  },
  async installLatest(ds) {
    const repo = state.repos.find((r) => r.id === ds.id);
    if (!repo) return;
    const label = repo.installedVersion ? "Updating" : "Installing";
    setState({ activeRepoId: ds.id, activeLabel: label, logs: { ...state.logs, [ds.id]: [] }, logOpen: { ...state.logOpen, [ds.id]: true } });
    try {
      await window.api.installLatest(ds.id);
    } catch (err) {
      showToast(err.message || "Install failed");
    } finally {
      if (state.activeRepoId === ds.id) setState({ activeRepoId: null });
    }
  },
  async installVersion(ds) {
    const repo = state.repos.find((r) => r.id === ds.id);
    if (!repo) return;
    const label = repo.installedVersion ? "Updating" : "Installing";
    setState({ activeRepoId: ds.id, activeLabel: label, logs: { ...state.logs, [ds.id]: [] }, logOpen: { ...state.logOpen, [ds.id]: true } });
    try {
      await window.api.installStart(ds.id, ds.version);
    } catch (err) {
      showToast(err.message || "Install failed");
    } finally {
      if (state.activeRepoId === ds.id) setState({ activeRepoId: null });
    }
  },
  uninstall(ds) {
    const repo = state.repos.find((r) => r.id === ds.id);
    if (!repo) return;
    openConfirm({
      message: `Uninstall ${repo.name} from your Light Phone 3? This can't be undone and its data will be lost — back up anything you want to keep first.`,
      confirmLabel: "Uninstall",
      danger: true,
      run: () => actions.performUninstall(ds),
    });
  },
  async performUninstall(ds) {
    const listBefore = deriveList();
    const removedIndex = listBefore.findIndex((r) => r.id === ds.id);
    setState({ activeRepoId: ds.id, activeLabel: "Removing", logs: { ...state.logs, [ds.id]: [] }, logOpen: { ...state.logOpen, [ds.id]: true } });
    try {
      await window.api.uninstallStart(ds.id);
      // Uninstalling can drop the app out of the current view entirely (e.g.
      // it no longer belongs in "Installed") — if that's what was selected,
      // move the selection to whatever now sits at that spot in the list
      // rather than leaving detail view pointed at a row that's gone.
      if (state.selectedId === ds.id && removedIndex !== -1) {
        const listAfter = deriveList();
        if (!listAfter.some((r) => r.id === ds.id)) {
          const next = listAfter[removedIndex] || listAfter[removedIndex - 1] || null;
          setState({ selectedId: next ? next.id : null });
        }
      }
    } catch (err) {
      showToast(err.message || "Uninstall failed");
    } finally {
      if (state.activeRepoId === ds.id) setState({ activeRepoId: null });
    }
  },
  closeContextMenu() {
    setState({ contextMenu: null });
  },
  async launchApp(ds) {
    const repo = state.repos.find((r) => r.id === ds.id);
    setState({ contextMenu: null });
    if (!repo || !repo.packageId || state.device.status !== "connected") return;
    try {
      await window.api.appLaunch(ds.id);
    } catch (err) {
      showToast(err.message || "Launch failed");
    }
  },
  async viewAppLogs(ds) {
    const repo = state.repos.find((r) => r.id === ds.id);
    setState({ contextMenu: null });
    if (!repo || !repo.packageId || state.device.status !== "connected") return;
    setState({ appLogs: { repoId: ds.id, lines: [], loading: true, error: null } });
    try {
      await window.api.appLogsStart(ds.id);
    } catch (err) {
      setState({ appLogs: { repoId: ds.id, lines: [], loading: false, error: err.message || "Couldn't read logs" } });
    }
  },
  closeAppLogs() {
    window.api.appLogsStop();
    setState({ appLogs: null });
  },
  stopTracking(ds) {
    const repo = state.repos.find((r) => r.id === ds.id);
    window.api.reposRemove(ds.id);
    // If it's still installed, the entry sticks around (now untracked) so
    // there's no reason to boot the user out of the detail view for it.
    if (state.selectedId === ds.id && !(repo && repo.installedVersion)) {
      setState({ selectedId: null });
    }
    showToast(
      repo && repo.installedVersion
        ? `Stopped tracking ${repo.name} — still installed`
        : `Stopped tracking ${repo ? repo.name : "repo"}`
    );
  },
  async updateAll() {
    setState({ updateAllRunning: true });
    try {
      await window.api.installUpdateAll();
    } finally {
      setState({ updateAllRunning: false, activeRepoId: null });
    }
  },
  // deviceRefresh() alone only covers what pollDevice(force=true) touches
  // in main.js — the adb-visible stuff (connection info, installed
  // versions, device app discovery, media backup, OS settings). Whatever's
  // actually on screen right now might be none of that (Podcasts/Notes/
  // Contacts/Light OS come from the Light Account, not adb; Marketplace is
  // its own HTTP catalog) — see refreshCurrentSectionData for the rest.
  async refreshDevice() {
    if (state.deviceRefreshing) return;
    setState({ deviceRefreshing: true });
    try {
      await Promise.all([window.api.deviceRefresh(), refreshCurrentSectionData()]);
      showToast("Refreshed");
    } finally {
      setState({ deviceRefreshing: false });
    }
  },
  rebootDevice() {
    if (state.deviceRebooting) return;
    openConfirm({
      message: "Reboot your Light Phone 3?",
      confirmLabel: "Reboot",
      danger: false,
      run: () => actions.performReboot(),
    });
  },
  // Opens scrcpy's mirroring window, or closes it if it's already open.
  async toggleMirror() {
    if (state.mirrorStarting) return;
    if (state.mirrorRunning) {
      window.api.mirrorStop();
      return;
    }
    setState({ mirrorStarting: true });
    try {
      await window.api.mirrorStart();
    } catch (err) {
      showToast(`Couldn't open the phone screen: ${String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}`);
    } finally {
      setState({ mirrorStarting: false });
    }
  },
  async performReboot() {
    setState({ deviceRebooting: true });
    try {
      await window.api.deviceReboot();
      showToast("Rebooting…");
    } catch (err) {
      showToast(err.message || "Reboot failed");
    } finally {
      setState({ deviceRebooting: false });
    }
  },
  async toggleAutoUpdate() {
    if (state.autoUpdateToggleBusy) return;
    setState({ autoUpdateToggleBusy: true });
    try {
      const { enabled } = await window.api.updateSetEnabled(!state.autoUpdateEnabled);
      setState({ autoUpdateEnabled: enabled });
    } catch (err) {
      showToast(err.message || "Couldn't change that setting");
    } finally {
      setState({ autoUpdateToggleBusy: false });
    }
  },
  // Works regardless of the Automatic Updates toggle (see update:check in
  // main.js) — busy/result state arrives via onUpdateStatus below, not this
  // call's own return value, since the same push covers the startup check
  // too and both need to land in exactly one place.
  async checkForUpdates() {
    if (state.updateManualCheckBusy) return;
    setState({ updateManualCheckBusy: true });
    try {
      await window.api.updateCheck();
    } catch (err) {
      setState({ updateManualCheckBusy: false });
      showToast(err.message || "Couldn't check for updates");
    }
  },
  // The user said yes in the "update available" dialog — only now does
  // updater.js download anything. Progress/installing/error come back
  // through onUpdateStatus below and re-render the same dialog.
  async startUpdate() {
    try {
      await window.api.updateInstall();
    } catch (err) {
      showToast(err.message || "Couldn't start the update");
    }
  },
  dismissUpdate() {
    setState({ updateModalOpen: false });
  },
  async skipUpdate() {
    const v = state.updateStatus && state.updateStatus.version;
    if (!v) return;
    try {
      await window.api.updateSkip(v);
      setState({ updateModalOpen: false });
      showToast(`Skipping ${displayVersion(v)} — you can still update from Settings.`);
    } catch (err) {
      showToast(err.message || "Couldn't skip that update");
    }
  },
  openUpdateModal() {
    setState({ updateModalOpen: true });
  },
  winMinimize() {
    window.api.windowMinimize();
  },
  async winMaximize() {
    await window.api.windowToggleMaximize();
  },
  winClose() {
    window.api.windowClose();
  },
  openRepoUrl(ds) {
    window.api.openExternal(ds.url);
  },
  async pickApkFile() {
    const filePath = await window.api.apkPickFile();
    if (!filePath) return;
    await inspectAndShowDrop(filePath);
  },
  cancelDrop() {
    setState({ drop: null, dropBusy: false });
  },
  async confirmDrop() {
    if (!state.drop || state.dropBusy) return;
    const { filePath, parsed, matchId } = state.drop;
    setState({ dropBusy: true });
    const newRepoId = matchId ? null : `sideload-${Date.now()}`;
    if (newRepoId) {
      setState({ section: "tools", nav: "installed", selectedId: newRepoId, activeRepoId: newRepoId, activeLabel: "Installing" });
    } else {
      const matchedRepo = state.repos.find((r) => r.id === matchId);
      const label = matchedRepo && matchedRepo.installedVersion ? "Updating" : "Installing";
      setState({ section: "tools", nav: "repos", selectedId: matchId, activeRepoId: matchId, activeLabel: label });
    }
    try {
      await window.api.apkInstallDropped(filePath, parsed, matchId, newRepoId);
      setState({ drop: null, dropBusy: false });
    } catch (err) {
      setState({ drop: null, dropBusy: false });
      showToast(err.message || "Install failed");
    } finally {
      setState({ activeRepoId: null });
    }
  },

  async chooseMediaBackupDir() {
    const dir = await window.api.mediaChooseBackupDir();
    if (!dir) return;
    const keys = Object.keys(state.media);
    const lists = await Promise.all(keys.map((k) => window.api.mediaList(k)));
    const media = { ...state.media };
    keys.forEach((k, i) => (media[k] = lists[i]));
    setState({ mediaBackupDir: dir, media });
  },
  openMediaBackupFolder() {
    if (!state.mediaBackupDir) return;
    window.api.mediaOpenFolder(state.mediaKey);
  },
  async backupMediaNow() {
    if (state.backupRunning) return;
    setState({ backupRunning: true });
    try {
      await window.api.mediaBackupNow();
    } catch (err) {
      showToast(err.message || "Backup failed");
    } finally {
      setState({ backupRunning: false });
    }
  },
  openMediaLightbox(ds) {
    const mediaType = currentMediaType();
    const items = currentMediaItems().map((p) => ({ url: p.url, name: p.name, kind: mediaType.kind, mediaKey: mediaType.key }));
    setState({ lightbox: { items, index: Number(ds.index) } });
  },
  openMarketplaceLightbox(ds) {
    const app = state.marketplaceApps.find((a) => a.slug === ds.slug);
    if (!app || app.images.length === 0) return;
    // bordered: true carries the same white border the screenshot thumbnails
    // have (see renderMarketplaceGridCard/the detail gallery) into the
    // enlarged view — see renderLightbox/patchLightboxImage.
    const items = app.images.map((url, i) => ({ url, name: `${app.title} — screenshot ${i + 1}`, kind: "image", bordered: true }));
    setState({ lightbox: { items, index: Number(ds.index) } });
  },
  closeLightbox() {
    setState({ lightbox: null });
  },
  toggleLightboxInfo() {
    const open = !state.lightboxInfoOpen;
    localStorage.setItem("lpm.lightboxInfoOpen", open ? "1" : "0");
    setState({ lightboxInfoOpen: open });
  },
  showMediaInFolder(ds) {
    window.api.mediaShowInFolder(ds.key, ds.name).catch((err) => showToast(err.message || "Couldn't open the folder"));
  },
  openMediaLocation(ds) {
    const lat = Number(ds.lat);
    const lon = Number(ds.lon);
    if (!isFinite(lat) || !isFinite(lon)) return;
    window.api.openExternal(`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`);
  },
  lightboxNoop() {},
  lightboxPrev() {
    if (!state.lightbox || state.lightbox.items.length === 0) return;
    const { items, index } = state.lightbox;
    state.lightbox = { items, index: (index - 1 + items.length) % items.length };
    if (!patchLightboxImage()) render();
  },
  lightboxNext() {
    if (!state.lightbox || state.lightbox.items.length === 0) return;
    const { items, index } = state.lightbox;
    state.lightbox = { items, index: (index + 1) % items.length };
    if (!patchLightboxImage()) render();
  },
};

// Records osSettings and, the first time a real (non-null) value is seen
// for this device connection, freezes it as the baseline LightOS is
// actually running with — later toggles change state.osSettings but leave
// the baseline alone, so the Settings screen can tell "written to the
// settings db" apart from "in effect until a reboot". Cleared back to
// null on disconnect so the next connection captures its own baseline.
function applyOsSettings(osSettings) {
  if (osSettings.showExternalTools === null && osSettings.animationsOn === null) {
    state.osSettingsBaseline = null;
  } else if (state.osSettingsBaseline == null) {
    state.osSettingsBaseline = { ...osSettings };
  }
  setState({ osSettings });
}

async function refreshLaunchers() {
  if (state.launchers.busy) return;
  setState({ launchers: { ...state.launchers, loading: true } });
  try {
    const result = await window.api.launchersList();
    setState({ launchers: { list: result.launchers, current: result.current, loading: false, busy: false } });
  } catch {
    setState({ launchers: { ...state.launchers, loading: false } });
  }
}

function stopRingtonePlayback() {
  if (state.playingRingtone == null) return;
  ringtoneAudio.pause();
  ringtoneAudio.currentTime = 0;
  setState({ playingRingtone: null });
}

// Drives the titlebar Refresh button's "refresh whatever I'm actually
// looking at" behavior (see actions.refreshDevice) — dispatches on the
// section (and, for "tools", the repos/installed nav) currently on screen to
// whichever fetch actually backs that view: a Light Account call for
// Podcasts/Notes/Contacts/Light OS, GitHub for tracked repos' releases, the
// Marketplace's own HTTP catalog, or nothing extra for views deviceRefresh()
// itself already covers (Media, Installed's adb-side version check,
// Settings' OS toggles).
function refreshCurrentSectionData() {
  switch (state.section) {
    case "tools":
      return refreshAllRepoReleases();
    case "podcasts":
      return refreshPodcasts();
    case "notes":
      return refreshNotes();
    case "contacts":
      return refreshContacts();
    case "lightos":
      return refreshLightOsTools();
    case "ringtones":
      return refreshRingtones();
    case "marketplace":
      return refreshMarketplace({ force: true });
    default:
      return Promise.resolve();
  }
}

// repos:list only ever returns whatever releases were cached from the last
// add/refresh — it never hits GitHub itself on its own. This re-checks every
// tracked (non-sideloaded) repo's releases in the background; each one's
// result arrives via the repos:changed broadcast (see onReposChanged) rather
// than anything returned here, so callers don't need to do anything with
// the result besides await it finishing.
async function refreshAllRepoReleases() {
  await Promise.all(
    state.repos
      .filter((r) => !r.sideloaded)
      .map((r) => window.api.reposRefresh(r.id).catch(() => {}))
  );
}

async function refreshRingtones() {
  if (state.device.status !== "connected") return;
  setState({ ringtonesLoading: true });
  try {
    const data = await window.api.ringtonesList();
    setState({ ringtones: data });
  } finally {
    setState({ ringtonesLoading: false });
  }
}

// `silent: true` is for reconciling in the background after an optimistic
// local update (see performDeletePodcast) — it fetches the same way, but
// skips the loading flag (no re-flashing "Loading…" over a list already on
// screen) and skips the error toast (a background reconcile failing isn't
// worth interrupting the user over; the next normal refresh will retry).
async function refreshPodcasts({ silent = false } = {}) {
  const light = state.light;
  const canManage = light.loggedIn && (light.devices.length <= 1 || light.selectedDeviceId);
  if (!canManage) return;
  if (!silent) setState({ podcastsLoading: true });
  try {
    const podcasts = await window.api.podcastsList();
    setState({ podcasts });
  } catch (err) {
    if (!silent) showToast(err.message || "Couldn't load podcasts");
  } finally {
    if (!silent) setState({ podcastsLoading: false });
  }
}

async function refreshLightOsTools({ silent = false } = {}) {
  const light = state.light;
  const canManage = light.loggedIn && (light.devices.length <= 1 || light.selectedDeviceId);
  if (!canManage) return;
  if (!silent) setState({ lightOsLoading: true });
  try {
    const lightOsTools = await window.api.lightOsList();
    setState({ lightOsTools });
  } catch (err) {
    if (!silent) showToast(err.message || "Couldn't load Light OS tools");
  } finally {
    if (!silent) setState({ lightOsLoading: false });
  }
}

// Unlike podcasts/notes/Light OS tools, this doesn't need a Light Account —
// it's a third-party catalog fetched over plain HTTP (see
// src/main/marketplace.js) — so there's no login gating here, just a normal
// loading/error/data cycle. Fetched lazily on first visit rather than at
// boot, since it's a network call to a server this app doesn't otherwise
// depend on. `force` re-fetches even if already loaded — used by the
// titlebar Refresh button (see refreshCurrentSectionData) to bypass the
// "only ever load this once" guard that every other caller wants.
async function refreshMarketplace({ force = false } = {}) {
  if (state.marketplaceLoading) return;
  if (!force && state.marketplaceLoaded) return;
  setState({ marketplaceLoading: true, marketplaceError: null });
  try {
    const marketplaceApps = await window.api.marketplaceList();
    setState({ marketplaceApps, marketplaceLoaded: true, marketplaceLoading: false });
  } catch (err) {
    setState({ marketplaceLoading: false, marketplaceError: err.message || "Couldn't load the Marketplace listing" });
  }
}

async function refreshNotes({ silent = false } = {}) {
  const light = state.light;
  const canManage = light.loggedIn && (light.devices.length <= 1 || light.selectedDeviceId);
  if (!canManage) return;
  if (!silent) setState({ notesLoading: true });
  try {
    const notes = await window.api.notesList();
    setState({ notes });
    // Previews are a lot slower (one extra API round trip per note — see
    // notes:listPreviews) — fetch them separately and merge in whenever
    // they land, instead of making the list wait on them to appear at all.
    // Not awaited: this runs in the background regardless of `silent`.
    enrichNotePreviews();
  } catch (err) {
    if (!silent) showToast(err.message || "Couldn't load notes");
  } finally {
    if (!silent) setState({ notesLoading: false });
  }
}

// See refreshNotes — fire-and-forget by design. `notesGeneration` guards
// against a slow previews fetch clobbering a list that's since moved on
// (e.g. the account/device was switched, or notes were added/removed)
// while it was still in flight.
let notesGeneration = 0;
async function enrichNotePreviews() {
  const generation = ++notesGeneration;
  try {
    const withPreviews = await window.api.notesListPreviews();
    if (generation !== notesGeneration) return;
    const previewById = new Map(withPreviews.map((n) => [n.id, n.preview]));
    setState({ notes: state.notes.map((n) => (previewById.has(n.id) ? { ...n, preview: previewById.get(n.id) } : n)) });
  } catch {
    // Best-effort — the list is already fully usable without previews.
  }
}

async function refreshContacts({ silent = false } = {}) {
  const light = state.light;
  const canManage = light.loggedIn && (light.devices.length <= 1 || light.selectedDeviceId);
  if (!canManage) return;
  if (!silent) setState({ contactsLoading: true });
  try {
    const contacts = await window.api.contactsList();
    // If the contact currently open in the detail pane was deleted
    // elsewhere (the Light Phone's own Contacts app, another session) since
    // the last load, it'd otherwise keep showing here even though it just
    // vanished from the list above it.
    const openId = state.selectedContactId;
    const staleSelection = openId && openId !== NEW_CONTACT_ID && !contacts.some((c) => c.id === openId);
    setState({
      contacts,
      ...(staleSelection ? { selectedContactId: null, contactDetail: null, contactEditFirstName: "", contactEditLastName: "", contactEditNumber: "" } : {}),
    });
  } catch (err) {
    if (!silent) showToast(err.message || "Couldn't load contacts");
  } finally {
    if (!silent) setState({ contactsLoading: false });
  }
}

async function inspectAndShowDrop(filePath) {
  try {
    const parsed = await window.api.apkInspect(filePath);
    setState({ drop: { filePath, parsed, matchId: parsed.matchId }, dropBusy: false });
  } catch (err) {
    showToast(err.message || "Couldn't read that APK");
  }
}

Object.assign(actions, musicActions);

/* ---------- event wiring ---------- */

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action === "submitOnEnter") return; // handled by keydown, not click
  // A <select> with data-action fires that action on "change" (see the
  // change listener below), not on the click that opens its options — firing
  // it here too would setState()/re-render on that very click, tearing the
  // <select> back down mid-open before the browser can show its dropdown.
  if (el.tagName === "SELECT") return;
  const fn = actions[action];
  if (fn) fn(el.dataset, e);
});

document.addEventListener("contextmenu", (e) => {
  const noteEl = e.target.closest("[data-context-note]");
  if (noteEl) {
    e.preventDefault();
    setState({ noteContextMenu: { x: e.clientX, y: e.clientY, noteId: noteEl.dataset.contextNote } });
    return;
  }
  const el = e.target.closest("[data-context-repo]");
  if (!el) return;
  e.preventDefault();
  setState({ contextMenu: { x: e.clientX, y: e.clientY, repoId: el.dataset.contextRepo } });
});

document.addEventListener("input", (e) => {
  if (e.target.dataset && "musicSeek" in e.target.dataset) {
    if (musicAudio.duration) musicAudio.currentTime = (e.target.value / 1000) * musicAudio.duration;
    e.target.style.setProperty("--lp-progress", `${e.target.value / 10}%`);
    return;
  }
  const bind = e.target.dataset && e.target.dataset.bind;
  if (bind) {
    state[bind] = e.target.value;
    // Deliberately not a setState() — this is exactly what keeps typing
    // from re-rendering (and losing cursor position/focus) on every
    // keystroke. But that means the Save button's disabled state, which
    // depends on noteEditTitle/noteEditContent, would otherwise only catch
    // up whenever some unrelated event happens to trigger a full render —
    // patch just that one button imperatively instead.
    if (bind === "noteEditTitle" || bind === "noteEditContent") patchNoteSaveButton();
    // Same reasoning as the note fields above — a full setState() here would
    // tear down and recreate this very input on every keystroke (render()
    // replaces the whole app innerHTML), which drops focus mid-typing.
    // Patching just the results container leaves the input alone.
    else if (bind === "marketplaceQuery") patchMarketplaceResults();
    else if (bind === "contactsQuery") patchContactsResults();
    else if (bind === "contactEditFirstName" || bind === "contactEditLastName" || bind === "contactEditNumber") patchContactSaveButton();
  }
});

// Scoped to <select> specifically — the shared click listener above already
// handles every button/div with data-action, and a <select> needs "change"
// instead since choosing an option isn't a click on the element itself.
document.addEventListener("change", (e) => {
  const el = e.target.closest("select[data-action]");
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) fn({ ...el.dataset, value: el.value });
});

document.addEventListener("keydown", (e) => {
  const musicField = e.target.dataset && e.target.dataset.musicField;
  if (musicField) {
    if (e.key === "Enter") musicField === "rename" ? actions.musicSubmitRename() : actions.musicSubmitNewFolder();
    else if (e.key === "Escape") actions.musicCancelEdit();
    return;
  }
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.bind) {
    if (e.target.dataset.bind === "addRepoUrl") actions.submitAddRepo();
    else if (e.target.dataset.bind === "addPodcastUrl") actions.submitAddPodcast();
    else if (e.target.dataset.bind === "podcastSearchQuery") actions.searchPodcasts();
    else if (e.target.dataset.bind === "lightEmail" || e.target.dataset.bind === "lightPassword") actions.submitLightLogin();
    // The note title is a single-line <input> — Enter saves the note
    // (same as clicking Save) rather than doing nothing, which is all a
    // plain text input does with Enter by default. The content <textarea>
    // is deliberately not handled here — Enter there needs to insert a
    // newline like normal, not trigger a save.
    else if (e.target.dataset.noteField === "title") actions.saveNote();
    // Every contact field is a single-line <input> (no textarea to worry
    // about, unlike the note content field above) — Enter saves from any of
    // the three the same as clicking Save.
    else if (e.target.dataset.contactField) actions.saveContact();
  }
  if (state.lightbox) {
    if (e.key === "Escape") actions.closeLightbox();
    else if (e.key.toLowerCase() === "i" && !e.ctrlKey && !e.metaKey && !e.altKey && state.lightbox.items[state.lightbox.index]?.mediaKey) actions.toggleLightboxInfo();
    // Left/right are also the native seek shortcuts for a focused <video>'s
    // controls — don't fight them for videos; the on-screen ‹ › buttons
    // still work to move between clips.
    else if (state.lightbox.items[state.lightbox.index]?.kind !== "video") {
      if (e.key === "ArrowLeft") actions.lightboxPrev();
      else if (e.key === "ArrowRight") actions.lightboxNext();
    }
  }
  if (state.confirmDialog && e.key === "Escape") {
    actions.cancelConfirm();
  }
});


/* ---------- IPC subscriptions ---------- */

// boot() below fetches an initial device snapshot via deviceGet() in
// parallel with several much slower calls (repo list, media folder
// listings, lightStatus() shelling out to a Python CLI) inside one
// Promise.all, then applies all of them together once every one of them
// resolves. The main process, meanwhile, starts polling and pushes its
// first device:update immediately on launch — usually well before that
// Promise.all finishes. Without this flag, boot()'s stale deviceGet()
// snapshot (captured back when it was first called, often still "none")
// would overwrite the live "connected" this listener already applied,
// which is exactly what showed up as the phone connecting and then
// immediately disconnecting again on every launch. Once a live update has
// landed, it's always newer than whatever boot() is holding, so boot()
// defers to it instead of clobbering it.
let receivedLiveDeviceUpdate = false;

window.api.onDeviceUpdate((device) => {
  receivedLiveDeviceUpdate = true;
  const justConnected = device.status === "connected" && state.device.status !== "connected";
  setState({ device });
  if (justConnected && state.section === "ringtones") refreshRingtones();
  if (justConnected && state.section === "music") refreshMusic();
  else if (justConnected) {
    window.api
      .musicList("")
      .then((r) => setState({ musicTotal: r.totalAudio }))
      .catch(() => {});
  }
  if (justConnected && state.section === "settings") refreshLaunchers();
});
window.api.onOsSettingsUpdate((osSettings) => applyOsSettings(osSettings));
window.api.onReposChanged((repos) => setState({ repos }));
window.api.onInstallLog(({ repoId, line }) => {
  const existing = state.logs[repoId] || [];
  setState({ logs: { ...state.logs, [repoId]: [...existing, line] } });
});
window.api.onAppLogsLine(({ repoId, line }) => {
  if (!state.appLogs || state.appLogs.repoId !== repoId) return;
  setState({ appLogs: { ...state.appLogs, lines: [...state.appLogs.lines, line], loading: false } });
});
window.api.onToast(({ message }) => showToast(message));
// An lpm:// link (see processDeepLink in main.js) just finished adding/
// installing a repo or following a podcast — jump to where it landed so
// that's visible right away instead of wherever the app happened to be
// sitting when the OS brought it to the front. state.repos itself is kept
// current by the ordinary onReposChanged broadcast, not this — this only
// ever changes what's showing.
window.api.onDeepLinkNavigate((nav) => {
  if (nav.section === "podcasts") actions.openPodcasts();
  else if (nav.section === "marketplace") {
    // install-repo links land here when the repo matched a Marketplace
    // listing (see findMarketplaceSlugForRepo in main.js) — open straight to
    // that listing's detail page rather than just the Marketplace tab.
    // refreshMarketplace() is a no-op once already loaded, so this works
    // whether or not the tab's been visited yet this session.
    refreshMarketplace();
    setState({ section: "marketplace", selectedMarketplaceSlug: nav.slug });
  } else setState({ section: nav.section, nav: nav.nav || state.nav, category: "all", selectedId: nav.repoId || state.selectedId });
});
window.api.onWindowMaximizedChange((maximized) => setState({ windowMaximized: maximized }));
window.api.onMediaChanged(({ key, items }) => {
  // A re-backup can replace a file under the same name — drop its cached details.
  for (const k of mediaInfoCache.keys()) if (k.startsWith(`${key}/`)) mediaInfoCache.delete(k);
  // While the lightbox is open, don't re-render underneath it: a full render
  // would restart a playing video, and this fires every couple of seconds
  // during a backup. The lightbox works from its own snapshot of items;
  // closing it re-renders with the latest list.
  if (state.lightbox) state.media = { ...state.media, [key]: items };
  else setState({ media: { ...state.media, [key]: items } });
});

// Copy progress arrives per file; patch the status line in place.
window.api.onMusicCloudProgress(onMusicCloudEvent);

window.api.onMusicProgress((progress) => {
  const startedOrEnded = !state.musicProgress !== !progress;
  state.musicProgress = progress;
  if (startedOrEnded) render();
  else {
    const el = document.querySelector("[data-music-progress]");
    if (el) el.innerHTML = musicProgressHtml();
  }
});

window.api.onMirrorState(({ running }) => {
  if (running === state.mirrorRunning) return;
  // Same reasoning as onMediaChanged: don't re-render under an open lightbox.
  if (state.lightbox) state.mirrorRunning = running;
  else setState({ mirrorRunning: running });
});

// Backup progress arrives several times a second, so it patches the header
// text in place instead of re-rendering everything. A full render only
// happens when a backup starts or ends (button state, empty-gallery text).
window.api.onMediaBackupProgress((progress) => {
  const startedOrEnded = !state.backupProgress !== !progress;
  state.backupProgress = progress;
  if (startedOrEnded && !state.lightbox) render();
  else patchBackupProgress();
});
// Covers both the silent startup check (see updater.js's
// checkOnStartupIfEnabled) and actions.checkForUpdates' manual one — there's
// exactly one place updater.js's progress ever lands, regardless of
// which kicked it off. `wasManual` only affects whether a quiet "nothing to
// do" result gets a toast — a background startup check finding nothing
// shouldn't interrupt anyone, but a click on "Check for Updates" that comes
// back empty-handed should say so.
window.api.onUpdateStatus((status) => {
  const wasManual = state.updateManualCheckBusy;
  const stillChecking = status.state === "checking" || status.state === "downloading";
  // "available" pops the confirmation dialog (startup check or manual
  // click alike); it then stays up through downloading/installing.
  setState({
    updateStatus: status,
    ...(stillChecking ? {} : { updateManualCheckBusy: false }),
    // ...unless that exact version was skipped — then only an explicit
    // "Check for Updates" click (wasManual) brings the dialog back. A newer
    // release has a different version, so it prompts normally.
    ...(status.state === "available" && (wasManual || !status.skipped) ? { updateModalOpen: true } : {}),
  });
  // The dialog already shows errors once it's open; a toast covers the rest
  // (a failed check, e.g. offline or rate-limited).
  if (status.state === "error" && !state.updateModalOpen) showToast(status.message || "Update check failed");
  else if (status.state === "up-to-date" && wasManual) showToast("You're up to date");
});

document.addEventListener("dblclick", (e) => {
  if (e.target.closest("[data-titlebar]")) actions.winMaximize();
});

/* ---------- boot ---------- */

// Ask about onboarding first, on its own, so the very first thing drawn is
// either the onboarding or the app — not the app and then a switch.
window.api.onboardingGet().then((onboardingDone) => {
  if (state.onboardingDone === null) setState({ onboardingDone });
});

(async function boot() {
  const mediaKeys = ["photos", "screenshots", "zero", "videos"];
  const [device, repos, windowMaximized, mediaSettings, osSettings, light, podcastSearchAvailable, updateSettings, musicDefault, onboardingDone, ...mediaLists] = await Promise.all([
    window.api.deviceGet(),
    window.api.reposList(),
    window.api.windowIsMaximized(),
    window.api.mediaGetSettings(),
    window.api.osSettingsGet(),
    window.api.lightStatus(),
    window.api.podcastsSearchAvailable(),
    window.api.updateGetSettings(),
    window.api.musicGetDefault(),
    window.api.onboardingGet(),
    ...mediaKeys.map((k) => window.api.mediaList(k)),
  ]);
  const media = {};
  mediaKeys.forEach((k, i) => (media[k] = mediaLists[i]));
  setState({
    // Only apply this — see the comment by receivedLiveDeviceUpdate above —
    // if a live device:update hasn't already superseded it.
    ...(receivedLiveDeviceUpdate ? {} : { device }),
    repos,
    windowMaximized,
    mediaBackupDir: mediaSettings.backupDir,
    mediaTypes: mediaSettings.types,
    media,
    light,
    onboardingDone,
    musicDefault,
    musicSource: musicDefault || "local",
    podcastSearchAvailable,
    currentVersion: updateSettings.currentVersion,
    autoUpdateEnabled: updateSettings.enabled,
  });
  applyOsSettings(osSettings);

  // Podcasts/notes/contacts/Light OS tools only ever got fetched when their
  // own sidebar item was clicked, which left the sidebar's counts next to
  // them reading 0 (their initial state values) until that first visit. Load
  // all of them silently in the background right away instead, same as the
  // repo refresh below, so the counts are right from the moment the app
  // opens.
  refreshPodcasts({ silent: true });
  refreshNotes({ silent: true });
  refreshContacts({ silent: true });
  refreshLightOsTools({ silent: true });

  // repos:list only returns whatever releases were cached from the last
  // add/refresh — it never hits GitHub itself. Kick off a silent
  // background refresh per tracked repo on boot so "update available"
  // reflects reality without the user having to remove/re-add the repo.
  refreshAllRepoReleases();
})();
