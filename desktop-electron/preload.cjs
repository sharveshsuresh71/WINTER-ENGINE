// Gives the editor the same window.__TAURI__ API it already uses, backed by Electron IPC.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("__TAURI__", {
  core: {
    invoke: (cmd, args) => ipcRenderer.invoke("winter:invoke", cmd, args),
  },
  dialog: {
    showOpenDialog: (options) => ipcRenderer.invoke("winter:dialog-open", options),
  },
  winterMenu: {
    onAction: (callback) => {
      ipcRenderer.on("winter:menu", (_event, message) => callback(message));
    },
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke("winter:open-external", url),
  },
});
