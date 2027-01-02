// Electron main process: opens the editor UI and answers its commands.
//
// The editor is served from a privileged winter:// scheme, not file://. Chromium blocks ES module
// imports and fetch() from file:// origins, so a file:// load cannot run the editor's modules, the
// Jolt WASM physics or the Ozz WASM animation runtime. The scheme is registered as standard and
// secure, which also gives the page a real origin for CORS and lets a Content-Security-Policy be set.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const { spawn } = require("child_process");
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, protocol, session } = require("electron");
const { createDiagnostics } = require("./backend/diagnostics.cjs");
const { createAppState } = require("./backend/app-state.cjs");
const preview = require("./backend/preview.cjs");
const { createInvoker } = require("./backend/commands.cjs");
const { sanitizeInvokeArgs, sanitizeDialogOptions } = require("./backend/sanitize.cjs");
const { createUiResolver } = require("./backend/static-server.cjs");

// ---------------------------------------------------------------------------
// AI Generation Worker lifecycle management
// Spawns and supervises the Python AI generation service (services/ai-generation/worker.py).
// In packaged apps, the worker is copied to resources/services/ai-generation/.
// In development, it uses the source path.
// ---------------------------------------------------------------------------
let aiGenWorker = null;
let aiGenWorkerRestarts = 0;
const AI_GEN_MAX_RESTARTS = 5;
const AI_GEN_PORT = 8765;

function getAiGenWorkerPath() {
  // In packaged app, the worker is copied to resources/services/ai-generation/
  // In development, it's at the repository root
  // Use app.isPackaged (Electron's official way to detect packaged apps)
  const isPackaged = app?.isPackaged ?? (process.resourcesPath && !process.resourcesPath.includes("node_modules"));
  if (isPackaged) {
    return path.join(process.resourcesPath, "services", "ai-generation", "worker.py");
  }
  return path.join(__dirname, "..", "services", "ai-generation", "worker.py");
}

const AI_GEN_WORKER_PATH = getAiGenWorkerPath();

function isAiGenWorkerHealthy() {
  return aiGenWorker && !aiGenWorker.killed && aiGenWorker.exitCode === null;
}

function startAiGenWorker() {
  if (aiGenWorker && !aiGenWorker.killed) return aiGenWorker;

  let pythonCmd = process.env.PYTHON || "python3";
  try {
    require("child_process").execSync("python3 --version", { stdio: "pipe" });
  } catch (e) {
    pythonCmd = "python";
  }

  const workerArgs = [getAiGenWorkerPath(), "--port", String(AI_GEN_PORT)];
  const env = { ...process.env, HUNYUAN3D_ROOT: process.env.HUNYUAN3D_ROOT || "" };

  aiGenWorker = spawn(pythonCmd, workerArgs, { env, stdio: ["pipe", "pipe", "pipe"] });

  aiGenWorker.stdout.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) console.log(`[ai-gen-worker] ${msg}`);
  });
  aiGenWorker.stderr.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) console.error(`[ai-gen-worker] ${msg}`);
  });

  aiGenWorker.on("exit", (code, signal) => {
    console.log(`[ai-gen-worker] exited with code ${code}, signal ${signal}`);
    aiGenWorker = null;
    if (aiGenWorkerRestarts < AI_GEN_MAX_RESTARTS && !app.isQuitting) {
      aiGenWorkerRestarts++;
      console.log(`[ai-gen-worker] restarting (attempt ${aiGenWorkerRestarts}/${AI_GEN_MAX_RESTARTS})...`);
      setTimeout(startAiGenWorker, 3000);
    } else {
      console.log("[ai-gen-worker] max restarts reached, not restarting");
    }
  });

  aiGenWorker.on("error", (err) => {
    console.error(`[ai-gen-worker] spawn error: ${err.message}`);
  });

  return aiGenWorker;
}

function stopAiGenWorker() {
  app.isQuitting = true;
  if (aiGenWorker && !aiGenWorker.killed) {
    try { aiGenWorker.kill("SIGTERM"); } catch (e) { /* ignore */ }
    aiGenWorker = null;
  }
}

function checkAiGenHealth() {
  return isAiGenWorkerHealthy();
}

// Register app-level lifecycle
app.on("before-quit", () => {
  app.isQuitting = true;
  stopAiGenWorker();
});

app.on("will-quit", () => {
  stopAiGenWorker();
});

// Start the AI generation worker when the app is ready (after window creation)
let aiGenWorkerStarted = false;
const originalAppReady = app.on.bind(app);

// One stable application name, so development runs and the packaged app share one data folder
// (%APPDATA%/WINTER ENGINE on Windows) instead of splitting settings between two names.
app.setName("WINTER ENGINE");

// Must run before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "winter",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

// Local content only. WASM and the Babylon vendor bundles need eval-shaped compilation; remote
// content is blocked by script-src 'self' and by the navigation guards below.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

// The editor page carries one inline script: the import map that maps "jolt-physics" to the copied
// vendor build. A CSP without 'unsafe-inline' blocks it, which stops every engine module from
// loading (the 3D physics module imports "jolt-physics"). Each inline script is allowed by the
// SHA-256 of its exact text instead, so an injected inline script still cannot run. The hashes are
// read from the page at startup, so editing index.html cannot silently drift out of the policy.
function inlineScriptHashes(dir) {
  let html;
  try {
    html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  } catch {
    return [];
  }
  const hashes = new Set();
  const re = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (let match; (match = re.exec(html)); ) {
    const body = match[1];
    if (!body || body.trim() === "") continue;
    hashes.add(`'sha256-${crypto.createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return [...hashes];
}

function cspFor(dir) {
  const hashes = inlineScriptHashes(dir);
  return hashes.length ? CSP.replace("script-src 'self' 'unsafe-eval'", `script-src 'self' 'unsafe-eval' ${hashes.join(" ")}`) : CSP;
}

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
const smokeMode = process.env.WINTER_SMOKE || ""; // "", "1" (basic), "editor" (deep), "restart"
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
    // Smoke runs must not be throttled: a hidden or background window stops requestAnimationFrame,
    // which would freeze Play mode and make the launch check time out.
    backgroundThrottling: !smokeMode,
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

  // The editor never opens a second window and never navigates away from itself.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("winter://ui/")) event.preventDefault();
  });

  win.loadURL("winter://ui/index.html");
  if (smokeMode) smokeCheck(win);
}

// ---- launch checks (WINTER_SMOKE) ------------------------------------------------------------------
// "1": the window loads, the bridge answers, the editor scripts ran and the Tools panel exists.
// "editor": also drives the real UI end to end: create a project, add physics, save, three
//   Play/Stop cycles with a falling crate and a WASM heap comparison, then leave an unsaved edit.
// "restart": reopens the project from the previous run through the native menu path, checks the
//   recent list and the crash-recovery banner, restores the unsaved work and verifies it landed.
// The result is written to WINTER_SMOKE_OUT; exit 0 pass, 1 fail, 2 timeout. Used by
// scripts/smoke-launch.sh (Linux) and scripts/verify-editor.cjs (Windows). Never active normally.
function smokeCheck(win) {
  const out = process.env.WINTER_SMOKE_OUT || path.join(app.getPath("userData"), "smoke.json");
  const finish = (ok, detail, extra) => {
    const payload = { ok, detail, at: new Date().toISOString(), version: app.getVersion(), mode: smokeMode, ...(extra || {}) };
    try {
      fs.writeFileSync(out, JSON.stringify(payload, null, 2));
    } catch {
      // The result file is best effort; the exit status is the contract.
    }
    app.exit(ok ? 0 : 1);
  };
  const limit = smokeMode === "1" ? 60000 : 240000;
  const timer = setTimeout(() => finish(false, "timed out"), limit);
  win.webContents.once("did-fail-load", (_e, code, desc) => { clearTimeout(timer); finish(false, `load failed: ${desc} (${code})`); });
  win.webContents.once("did-finish-load", async () => {
    try {
      if (smokeMode === "restart") {
        const result = await restartCheck(win);
        clearTimeout(timer);
        finish(result.ok, result.detail, { deep: result.steps, onDisk: result.onDisk });
      } else {
        await basicCheck(win, smokeMode === "editor" ? await editorCheck(win) : null, finish);
      }
    } catch (err) {
      clearTimeout(timer);
      finish(false, String(err && err.message ? err.message : err));
    }
  });
}

// Runs a script in the page and returns its value. The page scripts below are plain async IIFEs.
const runInPage = (win, script) => win.webContents.executeJavaScript(script, true);

const PAGE_HELPERS = `
  const wait = (fn, timeout, what) => new Promise((res, rej) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      let ok = false;
      try { ok = fn(); } catch (e) { ok = false; }
      if (ok) { clearInterval(iv); res(); }
      else if (Date.now() - t0 > timeout) {
        clearInterval(iv);
        const panel = document.getElementById("console");
        const tail = panel ? panel.textContent.slice(-600) : "";
        rej(new Error("timeout waiting for " + what + (tail ? " | console: " + tail : "")));
      }
    }, 100);
  });
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const winterInvoke = (cmd, args) => window.winter.core.invoke(cmd, args);
`;

// `finish` belongs to smokeCheck(); it is passed in because this helper runs outside that scope.
async function basicCheck(win, deep, finish) {
  let result;
  try {
    result = await runInPage(win, `(async () => { ${PAGE_HELPERS}
      await wait(() => window.winter && window.winterEditor && window.winterProjectRoot, 60000, "editor scripts");
      const info = await winterInvoke("app_settings_get", {});
      const panel = !!document.getElementById("toolsPanel");
      return { ok: panel, detail: "bridge answered: " + typeof info + "; tools panel " + (panel ? "present" : "missing"), title: document.title };
    })()`);
  } catch (err) {
    return finish(false, `editor did not start: ${err && err.message ? err.message : err}`, deep ? { deep: deep.steps } : null);
  }
  if (!result.ok) return finish(false, result.detail, deep ? { deep: deep.steps } : null);
  if (deep) return finish(deep.ok, deep.detail, { deep: deep.steps });
  return finish(true, result.detail, null);
}

// Deep editor verification. Drives the real toolbar and inspector: no internal API is called that a
// user could not reach. Returns { ok, detail, steps }; a failed step is recorded, not thrown, so the
// report always lists every step that ran.
async function editorCheck(win) {
  const dir = process.env.WINTER_VERIFY_DIR;
  if (!dir) throw new Error("WINTER_SMOKE=editor needs WINTER_VERIFY_DIR");
  return runInPage(win, `(async () => { ${PAGE_HELPERS}
    const dir = ${JSON.stringify(dir)};
    const steps = [];
    const step = (name, ok, detail) => { steps.push({ name, ok: !!ok, detail: detail || "" }); };
    const must = async (what, timeout, fn) => { await wait(fn, timeout, what); };
    try {
      await must("editor scripts", 60000, () => window.winterEditor && window.winterProjectRoot);
      step("editor scripts loaded", !!document.getElementById("toolsPanel"), "Tools panel present");
      if (!document.getElementById("toolsPanel")) throw new Error("Tools panel missing: features.js did not run");

      // New project through the real UI path: New project button -> project_create -> openRoot.
      setVal("projPath", dir);
      setVal("projName", "Smoke");
      document.getElementById("btnNew").click();
      await must("project to open", 30000, () => window.winterProjectRoot() === dir);
      step("project created and opened", true, dir);

      // A static floor and a dynamic crate at height six, through the inspector fields.
      document.getElementById("btnAdd").click();
      setVal("bMotion", "static");
      document.getElementById("btnAdd").click();
      setVal("bMotion", "dynamic");
      setVal("py", "6");
      document.getElementById("btnSave").click();
      await must("save", 15000, () => document.getElementById("sDirty").textContent === "Saved");
      step("scene edited and saved", true, "floor + crate");

      // Three Play/Stop cycles. The crate must fall onto the floor and come to rest; the WASM heap
      // at the end must not have grown past the first cycle (a leak shows up here).
      const heaps = [];
      for (let cycle = 0; cycle < 3; cycle++) {
        document.getElementById("btnPlay").click();
        await must("play mode (cycle " + (cycle + 1) + ")", 30000, () => window.winterEditor.mode() === "play");
        await must("physics world", 15000, () => window.winterEditor.bodies() >= 2);
        heaps.push(window.winterEditor.wasmHeapBytes());
        await must("crate to fall", 20000, () => {
          const p = window.winterEditor.playState().bodies["Entity 2"];
          return p && p[1] < 2.0;
        });
        await must("crate to rest on the floor", 20000, () => {
          const p = window.winterEditor.playState().bodies["Entity 2"];
          return p && Math.abs(p[1] - 1.0) < 0.35;
        });
        document.getElementById("btnStop").click();
        await must("stop", 15000, () => window.winterEditor.mode() === "edit");
        await must("scene restored", 10000, () => window.winterEditor.scene().entities.length === 2);
      }
      step("three Play/Stop cycles", true, "crate fell and rested each cycle");
      const growth = heaps[heaps.length - 1] - heaps[0];
      step("WASM heap stable across cycles", growth < Math.max(1048576, heaps[0] * 0.25),
        "first " + heaps[0] + " bytes, last " + heaps[heaps.length - 1] + " bytes, growth " + growth);
      step("scene restored after Stop", window.winterEditor.scene().entities.length === 2, "");

      // The recent list must contain the project (fire-and-forget recent_add on open).
      const recents = await winterInvoke("recent_list", {});
      const norm = (p) => String(p).replace(/\\\\/g, "/").toLowerCase();
      step("recent projects updated", recents.some((r) => norm(r.path) === norm(dir)), JSON.stringify(recents.map((r) => r.path)));

      // Leave an unsaved edit so the next run can check crash recovery. features.js snapshots it
      // two seconds after the edit; do not save.
      document.getElementById("btnAdd").click();
      await must("dirty flag", 10000, () => document.getElementById("sDirty").textContent === "Unsaved changes");
      await new Promise((r) => setTimeout(r, 3000));
      step("unsaved edit left for recovery check", true, "");
      return { ok: true, detail: "editor verified end to end", steps };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      step("aborted", false, message);
      return { ok: false, detail: message, steps };
    }
  })()`);
}

// Restart verification: the native menu path reopens the project, the recovery banner offers the
// unsaved work from the previous run, and restoring it lands the extra entity on disk.
async function restartCheck(win) {
  const dir = process.env.WINTER_VERIFY_DIR;
  if (!dir) throw new Error("WINTER_SMOKE=restart needs WINTER_VERIFY_DIR");
  // The menu subscription exists once app.js has run; did-finish-load guarantees that. Give the
  // page a moment, then send the same action the File > Recent Projects menu sends.
  await new Promise((r) => setTimeout(r, 1500));
  sendToEditor("open-path", { path: dir });
  const result = await runInPage(win, `(async () => { ${PAGE_HELPERS}
    const dir = ${JSON.stringify(dir)};
    const steps = [];
    const step = (name, ok, detail) => { steps.push({ name, ok: !!ok, detail: detail || "" }); };
    try {
    await wait(() => window.winterEditor && window.winterProjectRoot, 60000, "editor scripts");
    await wait(() => window.winterProjectRoot() === dir, 30000, "project reopened from the menu path");
    step("project reopened after restart", true, dir);

    const recents = await winterInvoke("recent_list", {});
    const norm = (p) => String(p).replace(/\\\\/g, "/").toLowerCase();
    step("recent projects persisted", recents.some((r) => norm(r.path) === norm(dir)), JSON.stringify(recents.map((r) => r.path)));

    await wait(() => {
      const box = document.getElementById("toolsRecovery");
      return box && box.style.display === "block";
    }, 20000, "crash-recovery banner");
    step("recovery banner offered", true, "unsaved work from the previous run");

    // Restore: saves the snapshot over the scene and reloads the project.
    const restore = [...document.getElementById("toolsRecovery").querySelectorAll("button")].find((b) => /restore/i.test(b.textContent));
    if (!restore) throw new Error("restore button missing from the recovery banner");
    restore.click();
    await wait(() => window.winterEditor.scene().entities.length === 3, 30000, "restored scene");
    step("unsaved work restored", window.winterEditor.scene().entities.length === 3, "");
    return { ok: true, detail: "restart and recovery verified", steps };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      step("aborted", false, message);
      return { ok: false, detail: message, steps };
    }
  })()`);

  // Main-process side: the restored scene really is on disk.
  result.onDisk = {};
  try {
    const sceneFile = path.join(dir, "scenes", "main.scene.json");
    const scene = JSON.parse(fs.readFileSync(sceneFile, "utf8"));
    result.onDisk = { entities: scene.entities.length };
    if (scene.entities.length !== 3) {
      result.ok = false;
      result.detail += `; restored scene has ${scene.entities.length} entities on disk, expected 3`;
    }
  } catch (err) {
    result.ok = false;
    result.detail += `; could not read the scene from disk: ${err && err.message}`;
  }
  return result;
}

// Smoke runs need the sandbox off when the runner is root (a container). Normal runs never set this.
if (smokeMode) app.commandLine.appendSwitch("no-sandbox");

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
    mainWindow,
  });

  // The editor UI, served from the winter:// scheme. Resolution is pure and tested; only the
  // streaming and headers live here.
  const uiRoot = uiDir();
  const pageCsp = cspFor(uiRoot);
  const resolveUi = createUiResolver({ rootDir: uiRoot });
  protocol.handle("winter", (request) => {
    const resolved = resolveUi(request.url);
    if (!resolved) return new Response("not found", { status: 404, headers: { "content-security-policy": pageCsp } });
    const headers = {
      "content-type": resolved.type,
      "content-length": String(resolved.size),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": pageCsp,
    };
    try {
      return new Response(Readable.toWeb(fs.createReadStream(resolved.file)), { status: 200, headers });
    } catch (err) {
      diag.warn(`static serve failed for ${request.url}: ${err && err.message}`);
      return new Response("not found", { status: 404, headers });
    }
  });

  // No web permission is ever granted: the editor needs no camera, microphone, geolocation, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  ipcMain.handle("winter:invoke", async (_event, cmd, args) => {
    let safeArgs;
    try {
      safeArgs = sanitizeInvokeArgs(cmd, args);
    } catch (err) {
      diag.warn(`invoke rejected: ${err.message}`);
      throw err;
    }
    try {
      return await invoke(cmd, safeArgs);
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
    return dialog.showOpenDialog(win, sanitizeDialogOptions(options));
  });
  ipcMain.handle("winter:open-external", (_event, url) => {
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(String(url))) throw new Error("only local URLs may be opened");
    return shell.openExternal(url);
  });
  ipcMain.handle("winter:ai-gen-health", async () => {
    const healthy = isAiGenWorkerHealthy();
    let httpHealthy = false;
    let healthDetails = null;
    if (healthy) {
      try {
        const http = require("http");
        const res = await new Promise((resolve, reject) => {
          const req = http.get(`http://127.0.0.1:${AI_GEN_PORT}/health`, (res) => {
            let data = "";
            res.on("data", (c) => data += c);
            res.on("end", () => resolve(data));
          });
          req.on("error", reject);
          req.setTimeout(3000, () => { req.destroy(); reject(new Error("timeout")); });
        });
        healthDetails = JSON.parse(res);
        httpHealthy = healthDetails.ok === true;
      } catch (e) {
        // Health check failed - worker may be starting up
      }
    }
    return { processHealthy: healthy, httpHealthy, port: AI_GEN_PORT, details: healthDetails };
  });
  buildMenu();
  createWindow();

  // Start the AI generation worker after the editor window is created.
  // The worker is supervised: it restarts on crash up to AI_GEN_MAX_RESTARTS times.
  if (!aiGenWorkerStarted) {
    aiGenWorkerStarted = true;
    startAiGenWorker();
    diag.info("AI generation worker started");
  }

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