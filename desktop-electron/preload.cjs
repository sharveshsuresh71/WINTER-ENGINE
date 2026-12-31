// The editor's bridge to the Electron shell, exposed as window.winter. Every project and asset
// operation goes through core.invoke(); the renderer never touches the file system or the network
// directly. The UI (desktop/ui/bridge.js) prefers window.winter and falls back to the Tauri bridge
// only when it runs inside the Tauri shell, so the Electron path carries no Tauri dependency.
"use strict";
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("winter", {
  core: {
    invoke: (cmd, args) => ipcRenderer.invoke("winter:invoke", cmd, args),
  },
  dialog: {
    // Only the options the main process whitelists are honoured; see backend/sanitize.cjs.
    showOpenDialog: (options) => ipcRenderer.invoke("winter:dialog-open", options),
  },
  menu: {
    // Native menu actions from main.cjs. One subscription per call; the editor subscribes once.
    onAction: (callback) => {
      ipcRenderer.on("winter:menu", (_event, message) => callback(message));
    },
  },
  shell: {
    // Restricted by the main process to local preview URLs.
    openExternal: (url) => ipcRenderer.invoke("winter:open-external", url),
  },
  files: {
    // Replaces the removed File.path property: the OS path of a dropped file, or "" when unknown.
    getPathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file) || "";
      } catch {
        return "";
      }
    },
  },
  debug: {
    // Debugger events from the main process
    onPaused: (callback) => {
      ipcRenderer.on("winter:debug:paused", (_event, info) => callback(info));
      return () => ipcRenderer.removeListener("winter:debug:paused", callback);
    },
    onResumed: (callback) => {
      ipcRenderer.on("winter:debug:resumed", (_event) => callback());
      return () => ipcRenderer.removeListener("winter:debug:resumed", callback);
    },
    onBreakpointHit: (callback) => {
      ipcRenderer.on("winter:debug:breakpoint-hit", (_event, info) => callback(info));
      return () => ipcRenderer.removeListener("winter:debug:breakpoint-hit", callback);
    },
    onOutput: (callback) => {
      ipcRenderer.on("winter:debug:output", (_event, info) => callback(info));
      return () => ipcRenderer.removeListener("winter:debug:output", callback);
    },
  },
});