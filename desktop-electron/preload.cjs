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
      const wrapper = (_event, info) => callback(info);
      ipcRenderer.on("winter:debug:paused", wrapper);
      return () => ipcRenderer.removeListener("winter:debug:paused", wrapper);
    },
    onResumed: (callback) => {
      const wrapper = (_event) => callback();
      ipcRenderer.on("winter:debug:resumed", wrapper);
      return () => ipcRenderer.removeListener("winter:debug:resumed", wrapper);
    },
    onBreakpointHit: (callback) => {
      const wrapper = (_event, info) => callback(info);
      ipcRenderer.on("winter:debug:breakpoint-hit", wrapper);
      return () => ipcRenderer.removeListener("winter:debug:breakpoint-hit", wrapper);
    },
    onOutput: (callback) => {
      const wrapper = (_event, info) => callback(info);
      ipcRenderer.on("winter:debug:output", wrapper);
      return () => ipcRenderer.removeListener("winter:debug:output", wrapper);
    },
  },
});