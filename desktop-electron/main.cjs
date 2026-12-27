// Electron main process: opens the editor UI and answers its commands.
"use strict";
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require("electron");
const { createInvoker } = require("./backend/commands.cjs");

function keyFile(provider) {
  return path.join(app.getPath("userData"), "keys", `${provider}.bin`);
}

// API keys are encrypted with the OS keychain (safeStorage) and never written in plain text.
const secrets = {
  save(provider, key) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("secure storage is not available on this system");
    fs.mkdirSync(path.dirname(keyFile(provider)), { recursive: true });
    fs.writeFileSync(keyFile(provider), safeStorage.encryptString(key));
  },
  load(provider) {
    if (!fs.existsSync(keyFile(provider))) return null;
    return safeStorage.decryptString(fs.readFileSync(keyFile(provider)));
  },
  has(provider) {
    return fs.existsSync(keyFile(provider));
  },
};

let invoke;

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
  invoke = createInvoker({
    settingsPath: path.join(app.getPath("userData"), "ai-settings.json"),
    secrets,
  });
  ipcMain.handle("winter:invoke", (_event, cmd, args) => invoke(cmd, args));
  ipcMain.handle("winter:dialog-open", (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return dialog.showOpenDialog(win, options);
  });
  ipcMain.handle("winter:open-external", (_event, url) => {
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(String(url))) throw new Error("only local URLs may be opened");
    return shell.openExternal(url);
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
