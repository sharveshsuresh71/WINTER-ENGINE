// Electron main process: opens the editor UI and answers its commands.
"use strict";
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require("electron");
const { createDiagnostics } = require("./backend/diagnostics.cjs");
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
let diag = null;

// Anything that escapes the main process is written to the log before the app is closed.
process.on("uncaughtException", (err) => {
  if (diag) diag.crash(err, "main process");
  else process.stderr.write(`${err && err.stack}\n`);
});
process.on("unhandledRejection", (err) => {
  if (diag) diag.crash(err, "unhandled promise");
  else process.stderr.write(`${err && err.stack}\n`);
});

// Packaged builds carry a copy of the editor in ./ui. Development runs use the shared desktop/ui folder.
function uiDir() {
  const packaged = path.join(__dirname, "ui");
  return fs.existsSync(path.join(packaged, "index.html")) ? packaged : path.join(__dirname, "..", "desktop", "ui");
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: "WINTER ENGINE",
    icon: path.join(__dirname, process.platform === "win32" ? "icon.ico" : "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // The editor lives in the shared desktop/ui folder, so both shells use the same UI.
  win.loadFile(path.join(uiDir(), "index.html"));
}

app.whenReady().then(() => {
  diag = createDiagnostics({ logDir: path.join(app.getPath("userData"), "logs") });
  diag.info(`WINTER ENGINE ${app.getVersion()} started`);
  invoke = createInvoker({
    settingsPath: path.join(app.getPath("userData"), "ai-settings.json"),
    secrets,
    diagnostics: diag,
  });
  ipcMain.handle("winter:invoke", async (_event, cmd, args) => {
    try {
      return await invoke(cmd, args);
    } catch (err) {
      // Expected errors (bad input, refused save) are warnings. The UI shows them; they are not crashes.
      diag.warn(`${cmd} failed: ${err.message}`);
      throw err;
    }
  });
  app.on("render-process-gone", (_event, _contents, details) => {
    diag.crash(new Error(`editor window stopped: ${details.reason} (exit ${details.exitCode})`), "renderer");
  });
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
