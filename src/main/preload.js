"use strict";

const { contextBridge, ipcRenderer, webUtils } = require("electron");

function on(channel, callback) {
  const listener = (_evt, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("api", {
  reposList: () => ipcRenderer.invoke("repos:list"),
  reposAdd: (url) => ipcRenderer.invoke("repos:add", url),
  reposRemove: (id) => ipcRenderer.invoke("repos:remove", id),
  reposRefresh: (id) => ipcRenderer.invoke("repos:refresh", id),

  deviceGet: () => ipcRenderer.invoke("device:get"),
  deviceRefresh: () => ipcRenderer.invoke("device:refresh"),
  deviceReboot: () => ipcRenderer.invoke("device:reboot"),
  mirrorGetState: () => ipcRenderer.invoke("mirror:getState"),
  mirrorStart: () => ipcRenderer.invoke("mirror:start"),
  mirrorStop: () => ipcRenderer.invoke("mirror:stop"),
  onMirrorState: (cb) => on("mirror:state", cb),

  launchersList:() => ipcRenderer.invoke("launchers:list"),
  launchersSet: (component) => ipcRenderer.invoke("launchers:set", component),
  osSettingsGet:() => ipcRenderer.invoke("os-settings:get"),
  osSettingsRefresh: () => ipcRenderer.invoke("os-settings:refresh"),
  osSettingsSetAnimations: (on) => ipcRenderer.invoke("os-settings:setAnimations", on),
  osSettingsSetShowExternalTools: (on) => ipcRenderer.invoke("os-settings:setShowExternalTools", on),
  osSettingsSetChromiumHidden: (hidden) => ipcRenderer.invoke("os-settings:setChromiumHidden", hidden),

  installStart: (repoId, version) => ipcRenderer.invoke("install:start", { repoId, version }),
  installLatest: (repoId) => ipcRenderer.invoke("install:latest", repoId),
  installUpdateAll: () => ipcRenderer.invoke("install:updateAll"),
  uninstallStart: (repoId) => ipcRenderer.invoke("uninstall:start", repoId),
  appLaunch: (repoId) => ipcRenderer.invoke("app:launch", repoId),
  appLogsStart: (repoId) => ipcRenderer.invoke("applogs:start", repoId),
  appLogsStop: () => ipcRenderer.invoke("applogs:stop"),

  apkPickFile: () => ipcRenderer.invoke("apk:pickFile"),
  apkInspect: (filePath) => ipcRenderer.invoke("apk:inspect", filePath),
  apkInstallDropped: (filePath, parsed, matchId, newId) =>
    ipcRenderer.invoke("apk:installDropped", { filePath, parsed, matchId, newId }),

  openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),

  getPathForFile: (file) => webUtils.getPathForFile(file),

  mediaGetSettings: () => ipcRenderer.invoke("media:getSettings"),
  mediaChooseBackupDir: () => ipcRenderer.invoke("media:chooseBackupDir"),
  mediaList: (key) => ipcRenderer.invoke("media:list", key),
  mediaBackupNow: () => ipcRenderer.invoke("media:backupNow"),
  mediaOpenFolder: (key) => ipcRenderer.invoke("media:openFolder", key),
  mediaInfo: (key, name) => ipcRenderer.invoke("media:info", key, name),
  mediaShowInFolder: (key, name) => ipcRenderer.invoke("media:showInFolder", key, name),

  onboardingGet: () => ipcRenderer.invoke("onboarding:get"),
  onboardingComplete: () => ipcRenderer.invoke("onboarding:complete"),
  musicGetDefault: () => ipcRenderer.invoke("music:getDefault"),
  musicSetDefault: (value) => ipcRenderer.invoke("music:setDefault", value),
  musicCloudList: () => ipcRenderer.invoke("musicCloud:list"),
  musicCloudUpload: (paths) => ipcRenderer.invoke("musicCloud:upload", paths),
  musicCloudStatus: () => ipcRenderer.invoke("musicCloud:status"),
  musicCloudDelete: (ids) => ipcRenderer.invoke("musicCloud:delete", ids),
  musicList: (rel) => ipcRenderer.invoke("music:list", rel),
  musicPickFiles: (folders) => ipcRenderer.invoke("music:pickFiles", { folders }),
  musicUpload: (rel, paths) => ipcRenderer.invoke("music:upload", { rel, paths }),
  musicCreateFolder: (rel, name) => ipcRenderer.invoke("music:createFolder", { rel, name }),
  musicRename: (rel, from, to) => ipcRenderer.invoke("music:rename", { rel, from, to }),
  musicDelete: (rel, names) => ipcRenderer.invoke("music:delete", { rel, names }),
  musicDownload: (rel, names) => ipcRenderer.invoke("music:download", { rel, names }),
  musicOpenFolder: (dest) => ipcRenderer.invoke("music:openFolder", dest),
  musicInfo: (rel, name) => ipcRenderer.invoke("music:info", { rel, name }),
  ringtonesList: () => ipcRenderer.invoke("ringtones:list"),
  ringtonesUpload: (remoteFilename, backupFilename) => ipcRenderer.invoke("ringtones:pickAndUpload", { remoteFilename, backupFilename }),
  ringtonesRestore: (remoteFilename, backupFilename) => ipcRenderer.invoke("ringtones:restore", { remoteFilename, backupFilename }),
  ringtonesGetPlayUrl: (remoteFilename) => ipcRenderer.invoke("ringtones:getPlayUrl", { remoteFilename }),

  lightStatus: () => ipcRenderer.invoke("light:status"),
  lightLogin: (email, password) => ipcRenderer.invoke("light:login", { email, password }),
  lightSelectDevice: (deviceId) => ipcRenderer.invoke("light:selectDevice", deviceId),
  lightLogout: () => ipcRenderer.invoke("light:logout"),

  podcastsList: () => ipcRenderer.invoke("podcasts:list"),
  podcastsAdd: (rssUrl) => ipcRenderer.invoke("podcasts:add", rssUrl),
  podcastsRemove: (title) => ipcRenderer.invoke("podcasts:remove", title),
  podcastsSearchAvailable: () => ipcRenderer.invoke("podcasts:searchAvailable"),
  podcastsSearch: (term) => ipcRenderer.invoke("podcasts:search", term),

  notesList: () => ipcRenderer.invoke("notes:list"),
  notesListPreviews: () => ipcRenderer.invoke("notes:listPreviews"),
  notesGet: (noteId) => ipcRenderer.invoke("notes:get", noteId),
  notesCreate: (title, content) => ipcRenderer.invoke("notes:create", { title, content }),
  notesUpdate: (noteId, { title, content }) => ipcRenderer.invoke("notes:update", { noteId, title, content }),
  notesRemove: (noteId) => ipcRenderer.invoke("notes:remove", noteId),

  contactsList: () => ipcRenderer.invoke("contacts:list"),
  contactsAdd: (firstName, lastName, number) => ipcRenderer.invoke("contacts:add", { firstName, lastName, number }),
  contactsUpdate: (contactId, { firstName, lastName, number }) => ipcRenderer.invoke("contacts:update", { contactId, firstName, lastName, number }),
  contactsRemove: (contactId) => ipcRenderer.invoke("contacts:remove", contactId),
  contactsImport: () => ipcRenderer.invoke("contacts:import"),
  contactsExport: () => ipcRenderer.invoke("contacts:export"),

  lightOsList: () => ipcRenderer.invoke("lightos:list"),
  lightOsInstall: (id) => ipcRenderer.invoke("lightos:install", id),
  lightOsUninstall: (id) => ipcRenderer.invoke("lightos:uninstall", id),

  marketplaceList: () => ipcRenderer.invoke("marketplace:list"),
  marketplaceLiveRelease: (repoUrl) => ipcRenderer.invoke("marketplace:liveRelease", repoUrl),

  updateGetSettings: () => ipcRenderer.invoke("update:getSettings"),
  updateSetEnabled: (enabled) => ipcRenderer.invoke("update:setEnabled", enabled),
  updateCheck: () => ipcRenderer.invoke("update:check"),
  updateInstall: () => ipcRenderer.invoke("update:install"),
  updateSkip: (version) => ipcRenderer.invoke("update:skip", version),

  windowMinimize: () => ipcRenderer.invoke("window:minimize"),
  windowToggleMaximize: () => ipcRenderer.invoke("window:toggleMaximize"),
  windowClose: () => ipcRenderer.invoke("window:close"),
  windowIsMaximized: () => ipcRenderer.invoke("window:isMaximized"),

  onDeviceUpdate: (cb) => on("device:update", cb),
  onOsSettingsUpdate: (cb) => on("os-settings:update", cb),
  onReposChanged: (cb) => on("repos:changed", cb),
  onInstallLog: (cb) => on("install:log", cb),
  onAppLogsLine: (cb) => on("applogs:line", cb),
  onToast: (cb) => on("toast", cb),
  onWindowMaximizedChange: (cb) => on("window:maximized", cb),
  onMediaChanged: (cb) => on("media:changed", cb),
  onMediaBackupProgress: (cb) => on("media:backupProgress", cb),
  onMusicCloudProgress: (cb) => on("music:cloudProgress", cb),
  onMusicProgress: (cb) => on("music:progress", cb),
  onDeepLinkNavigate: (cb) => on("deeplink:navigate", cb),
  onUpdateStatus: (cb) => on("update:status", cb),
});
