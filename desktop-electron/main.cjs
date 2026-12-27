// Electron main process: opens the editor UI and answers its commands.
"use strict";
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require("electron");
const { createDiagnostics } = require("./backend/diagnostics.cjs");
const { createAppState } = require("./backend/app-state.cjs");
const preview = require("./backend/preview.cjs");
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
let appState = null;
let mainWindow = null;
const isDev = process.env.WINTER_DEV === "1";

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
  mainWindow = win;
  win.on("closed", () => {
    mainWindow = null;
  });
  win.loadFile(path.join(uiDir(), "index.html"));
  if (process.env.WINTER_SMOKE === "1") smokeCheck(win);
}

// Launch check (WINTER_SMOKE=1). Loads the real editor window, confirms the bridge answers a command,
// writes the result to WINTER_SMOKE_OUT and exits with 0 on success, 1 on failure, 2 on timeout.
// Used by scripts/smoke-launch.sh under a virtual display. Never active in a normal run.
function smokeCheck(win) {
  const out = process.env.WINTER_SMOKE_OUT || path.join(app.getPath("userData"), "smoke.json");
  const finish = (ok, detail) => {
    fs.writeFileSync(out, JSON.stringify({ ok, detail, at: new Date().toISOString(), version: app.getVersion() }, null, 2));
    app.exit(ok ? 0 : 1);
  };
  const timer = setTimeout(() => { fs.writeFileSync(out, JSON.stringify({ ok: false, detail: "timed out" })); app.exit(2); }, 60000);
  win.webContents.once("did-fail-load", (_e, code, desc) => { clearTimeout(timer); finish(false, `load failed: ${desc} (${code})`); });
  win.webContents.once("did-finish-load", async () => {
    try {
      const result = await win.webContents.executeJavaScript(
        `(async () => {
          const bridge = window.__TAURI__;
          if (!bridge || !bridge.core) return { ok: false, detail: "no bridge" };
          const info = await bridge.core.invoke("app_settings_get", {});
          const panel = !!document.getElementById("toolsPanel");
          return { ok: panel, detail: "bridge answered: " + typeof info + "; tools panel " + (panel ? "present" : "missing"), title: document.title };
        })()`
      );
      clearTimeout(timer);
      finish(result.ok, result.detail);
    } catch (err) {
      clearTimeout(timer);
      finish(false, String(err && err.message ? err.message : err));
    }
  });
}

// Smoke runs need the sandbox off when the runner is root (a container). Normal runs never set this.
if (process.env.WINTER_SMOKE === "1") app.commandLine.appendSwitch("no-sandbox");

app.whenReady().then(() => {
  const userData = app.getPath("userData");
  diag = createDiagnostics({ logDir: path.join(userData, "logs") });
  // A marker file exists while the app runs. Finding it at startup means the last run did not exit cleanly.
  const marker = path.join(userData, "running.marker");
  if (fs.existsSync(marker)) diag.warn("previous session did not exit cleanly");
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(marker, String(process.pid));
  diag.info(`WINTER ENGINE ${app.getVersion()} started`);
  appState = createAppState({ dir: userData, onError: (m) => diag.warn(m) });
  invoke = createInvoker({
    settingsPath: path.join(app.getPath("userData"), "ai-settings.json"),
    secrets,
    diagnostics: diag,
    appState,
    gameExport: { engineDir: path.join(uiDir(), "engine"), playerDir: path.join(__dirname, "player") },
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
  buildMenu();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Clean shutdown: stop the preview server, then remove the marker so the next start is not reported as a crash.
app.on("will-quit", () => {
  preview.stopPreview();
  try {
    fs.rmSync(path.join(app.getPath("userData"), "running.marker"), { force: true });
  } catch {
    // Nothing to clean up.
  }
});

// ---- menus, shortcuts and dialogs -----------------------------------------------------------------

function sendToEditor(action, payload = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("winter:menu", { action, ...payload });
}

async function pickFolder(title, createDirectory) {
  const last = appState ? appState.settings().lastDirectory : "";
  const res = await dialog.showOpenDialog(mainWindow, {
    title,
    defaultPath: last || undefined,
    properties: createDirectory ? ["openDirectory", "createDirectory"] : ["openDirectory"],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  if (appState) appState.setSettings({ lastDirectory: res.filePaths[0] });
  return res.filePaths[0];
}

function recentItems() {
  if (!appState) return [];
  const items = appState.recentProjects().map((r) => ({
    label: r.name || path.basename(r.path),
    sublabel: r.path,
    click: () => sendToEditor("open-path", { path: r.path }),
  }));
  return items.length ? items : [{ label: "No recent projects", enabled: false }];
}

function buildMenu() {
  const { Menu } = require("electron");
  const edit = (action) => () => sendToEditor(action);
  const template = [
    {
      label: "File",
      submenu: [
        { label: "New Project", accelerator: "CmdOrCtrl+N", click: edit("new") },
        {
          label: "Open Project...",
          accelerator: "CmdOrCtrl+O",
          click: async () => {
            const folder = await pickFolder("Open a WINTER project folder", false);
            if (folder) sendToEditor("open-path", { path: folder });
          },
        },
        { label: "Recent Projects", submenu: recentItems() },
        { type: "separator" },
        { label: "Save Scene", accelerator: "CmdOrCtrl+S", click: edit("save") },
        {
          label: "Save Project As...",
          accelerator: "CmdOrCtrl+Shift+S",
          click: async () => {
            const dest = await pickFolder("Choose an empty folder for the copy", true);
            if (dest) sendToEditor("save-as", { dest });
          },
        },
        { type: "separator" },
        { label: "Exit", accelerator: "CmdOrCtrl+Q", role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { label: "Undo", accelerator: "CmdOrCtrl+Z", click: edit("undo") },
        { label: "Redo", accelerator: "CmdOrCtrl+Y", click: edit("redo") },
        { type: "separator" },
        { label: "Add Entity", accelerator: "CmdOrCtrl+Shift+N", click: edit("add") },
        { label: "Add Child Entity", accelerator: "CmdOrCtrl+Alt+N", click: edit("addChild") },
        { label: "Delete Entity", accelerator: "Delete", click: edit("delete") },
      ],
    },
    {
      label: "Run",
      submenu: [
        { label: "Play", accelerator: "F5", click: edit("play") },
        { label: "Stop", accelerator: "Shift+F5", click: edit("stop") },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Editors", accelerator: "CmdOrCtrl+E", click: edit("editors") },
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => mainWindow && mainWindow.reload() },
        ...(isDev ? [{ label: "Developer Tools", accelerator: "CmdOrCtrl+Shift+I", click: () => mainWindow && mainWindow.webContents.toggleDevTools() }] : []),
      ],
    },
    {
      label: "Help",
      submenu: [
        { label: "Open Log Folder", click: () => shell.openPath(path.join(app.getPath("userData"), "logs")) },
        { label: "About WINTER ENGINE", click: () => dialog.showMessageBox(mainWindow, { message: `WINTER ENGINE ${app.getVersion()}` }) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
