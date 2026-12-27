// Electron main process: opens the existing editor UI and answers its commands.
"use strict";
const path = require("path");
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const { invoke } = require("./backend/commands.cjs");

ipcMain.handle("winter:invoke", (_event, cmd, args) => invoke(cmd, args || {}));
ipcMain.handle("winter:dialog-open", (event, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return dialog.showOpenDialog(win, options);
});
ipcMain.handle("winter:open-external", (_event, url) => {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(String(url))) throw new Error("only local URLs may be opened");
  return shell.openExternal(url);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: "WINTER ENGINE",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // The editor lives in the shared desktop/ui folder, so both shells use the same UI.
  win.loadFile(path.join(__dirname, "..", "desktop", "ui", "index.html"));
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
