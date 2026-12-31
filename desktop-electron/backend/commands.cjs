// Maps the command names the editor UI calls onto the backend. Build one invoker per app run.
"use strict";
const project = require("./project.cjs");
const { exportGame, refreshExport } = require("./export-game.cjs");
const { createAiCommands } = require("./ai.cjs");
const preview = require("./preview.cjs");
const backup = require("./backup.cjs");
const archive = require("./archive.cjs");
const recovery = require("./recovery.cjs");
const environment = require("./environment.cjs");
const assetWorkflow = require("./asset-workflow.cjs");
const gameplayState = require("./gameplay-state.cjs");
const scriptSandbox = require("./script-sandbox.cjs");
const terrain = require("./terrain.cjs");
const navmesh = require("./navmesh.cjs");
const scriptDebugger = require("./script-debugger.cjs");
const debugPanel = require("./debug-panel.cjs");
const { requirePath } = require("./sanitize.cjs");

const text = (v, name, max = 1000) => {
  if (typeof v !== "string" || v.length === 0 || v.length > max) throw new Error(`${name} must be text of 1 to ${max} characters`);
  return v;
};

// Path-like arguments of every command that takes one, checked before the handler runs. A wrong
// type or an empty string fails here with a clear message instead of a filesystem TypeError deep
// inside a backend module. Project-internal safety (traversal, symlinks) is project.cjs's job.
const PATH_ARGS = {
  project_create: ["path"],
  project_open: ["path"],
  scene_load: ["path"],
  scene_save: ["path"],
  scene_missing_assets: ["path"],
  asset_list: ["path"],
  asset_read: ["path"],
  asset_import: ["path", "source"],
  editor_doc_save: ["path"],
  editor_doc_load: ["path"],
  editor_doc_list: ["path"],
  project_threejs_launch: ["path"],
  project_save_as: ["path", "dest"],
  project_rename: ["path"],
  project_export_game: ["path", "dest"],
  project_backup: ["path", "dest"],
  project_restore: ["zip", "dest"],
  project_archive_export: ["path", "dest"],
  project_archive_open: ["zip", "dest"],
  asset_details: ["path"],
  asset_tree: ["path"],
  asset_usage: ["path"],
  asset_scan: ["path"],
  asset_reimport: ["path"], // `source` is optional, so it is checked inside the handler
  export_refresh: ["path", "dest"],
  scene_place_asset: ["path"],
  scene_set_environment: ["path"],
  scene_set_material: ["path"],
  gameplay_save_write: ["path"],
  gameplay_save_read: ["path"],
  gameplay_save_list: ["path"],
  terrain_add: ["path"],
  terrain_edit: ["path"],
  terrain_build: ["path"],
  navmesh_bake: ["path"],
  session_begin: ["path"],
  session_touch: ["path"],
  session_end: ["path"],
  recovery_write: ["path"],
  recovery_check: ["path"],
  recovery_discard: ["path"],
};

function createInvoker({ settingsPath, secrets, fetchImpl, diagnostics, appState, gameExport, tracker, logDir, mainWindow }) {
  const ai = createAiCommands({ settingsPath, secrets, fetchImpl });
  let panel = null;
  let debugSession = null; // persistent interactive debug session
  let mainWindowRef = mainWindow;
  const debugTimings = () => {
    if (!panel) panel = debugPanel.createDebugPanel({ diagnostics, tracker: tracker ?? null, logDir: logDir ?? (diagnostics ? require("path").dirname(diagnostics.file) : ".") });
    return panel;
  };
  const debugSnapshot = () => debugTimings().snapshot();
  const handlers = {
    project_create: ({ path: root, name }) => project.createProject(root, name),
    project_open: ({ path: root }) => project.openProject(root),
    scene_load: ({ path: root, scene }) => project.loadScene(root, scene),
    scene_save: ({ path: root, scene, data }) => {
      project.saveScene(root, scene, data);
      recovery.clearSnapshot(root, scene); // a saved scene has nothing left to recover
    },
    scene_missing_assets: ({ path: root, scene }) => project.missingAssets(root, project.loadScene(root, scene)),
    asset_list: ({ path: root }) => project.listAssets(root),
    asset_read: ({ path: root, asset }) => project.readAsset(root, asset),
    asset_import: ({ path: root, source }) => project.importAsset(root, source),
    editor_doc_save: ({ path: root, kind, name, data }) => project.saveDoc(root, kind, name, data),
    editor_doc_load: ({ path: root, kind, name }) => project.loadDoc(root, kind, name),
    editor_doc_list: ({ path: root, kind }) => project.listDocs(root, kind),
    project_threejs_launch: ({ path: root }) => preview.startPreview(root),
    app_settings_get: () => (appState ? appState.settings() : {}),
    app_settings_set: ({ patch }) => (appState ? appState.setSettings(patch) : {}),
    recent_list: () => (appState ? appState.recentProjects() : []),
    recent_add: ({ path: p, name }) => (appState ? appState.addRecent(text(p, "path"), name) : []),
    recent_remove: ({ path: p }) => (appState ? appState.removeRecent(text(p, "path")) : []),
    project_save_as: ({ path: root, dest }) => project.copyProjectTo(text(root, "path"), text(dest, "destination")),
    project_rename: ({ path: root, name }) => project.renameProject(text(root, "path"), text(name, "name", 120)),
    project_export_game: ({ path: root, dest }) => {
      if (!gameExport) throw new Error("game export is not configured");
      return exportGame({ projectRoot: text(root, "path"), dest: text(dest, "destination"), engineDir: gameExport.engineDir, playerDir: gameExport.playerDir });
    },
    project_backup: ({ path: root, dest }) => backup.createBackup({ projectRoot: text(root, "path"), dest: text(dest, "destination") }),
    project_restore: ({ zip, dest }) => backup.restoreBackup({ zipPath: text(zip, "backup file", 4000), dest: text(dest, "destination") }),
    project_archive_export: ({ path: root, dest }) => archive.exportProjectArchive({ projectRoot: text(root, "path"), dest: text(dest, "destination") }),
    project_archive_open: ({ zip, dest }) => archive.openProjectArchive({ zipPath: text(zip, "archive file", 4000), dest: text(dest, "destination") }),
    asset_details: ({ path: root }) => assetWorkflow.listAssetDetails(text(root, "path")),
    asset_tree: ({ path: root }) => assetWorkflow.listAssetTree(text(root, "path")),
    asset_usage: ({ path: root }) => assetWorkflow.assetUsage(text(root, "path")),
    // Reimport: a read-only report of which source assets changed since they were imported.
    asset_scan: ({ path: root }) => assetWorkflow.scanAssets(text(root, "path")),
    // Reimports one asset (asset, optionally overriding the recorded source) or every changed,
    // new or missing asset when `asset` is omitted. Failures come back as report entries.
    asset_reimport: ({ path: root, asset, source }) => {
      if (source !== undefined && source !== null) requirePath(source, "source");
      return assetWorkflow.reimportAssets(
        text(root, "path"),
        asset === undefined || asset === null ? null : text(asset, "asset", 500),
        source ?? null
      );
    },
    // Refreshes an already-exported game's copy of the project's changed files.
    export_refresh: ({ path: root, dest }) => refreshExport({ projectRoot: text(root, "path"), dest: text(dest, "destination") }),
    scene_place_asset: ({ path: root, scene, asset, position }) => {
      const next = assetWorkflow.placeAsset(project.loadScene(text(root, "path"), text(scene, "scene", 300)), text(asset, "asset", 500), position);
      project.saveScene(root, scene, next);
      return next;
    },
    scene_set_environment: ({ path: root, scene, environment: env }) => {
      const next = environment.setEnvironment(project.loadScene(text(root, "path"), text(scene, "scene", 300)), env);
      project.saveScene(root, scene, next);
      return next.environment;
    },
    scene_set_material: ({ path: root, scene, entity, material }) => {
      const next = environment.setMaterial(project.loadScene(text(root, "path"), text(scene, "scene", 300)), entity, material);
      project.saveScene(root, scene, next);
      return next.entities.find((e) => e.id === entity).material;
    },
    gameplay_save_write: ({ path: root, slot, state }) => gameplayState.writeSave(text(root, "path"), text(slot, "slot", 64), state),
    gameplay_save_read: ({ path: root, slot }) => gameplayState.readSave(text(root, "path"), text(slot, "slot", 64)),
    gameplay_save_list: ({ path: root }) => gameplayState.listSaves(text(root, "path")),
    script_run: ({ source, state, timeoutMs }) => scriptSandbox.runScript({ source: text(source, "script", 20000), state, timeoutMs }),
    terrain_add: ({ path: root, scene, name, definition }) => {
      const next = terrain.addTerrain(project.loadScene(text(root, "path"), text(scene, "scene", 300)), text(name, "name", 120), definition);
      project.saveScene(root, scene, next);
      return next;
    },
    terrain_edit: ({ path: root, scene, entity, edit }) => {
      const next = terrain.addEdit(project.loadScene(text(root, "path"), text(scene, "scene", 300)), entity, edit);
      project.saveScene(root, scene, next);
      return next.entities.find((e) => e.id === entity).terrain.edits.length;
    },
    terrain_build: ({ path: root, scene, entity }) => {
      const e = project.loadScene(text(root, "path"), text(scene, "scene", 300)).entities.find((x) => x.id === entity);
      if (!e || !e.terrain) throw new Error(`entity ${entity} is not terrain`);
      const built = terrain.buildTerrain(e.terrain);
      return { resolution: built.resolution, heights: Array.from(built.heights), materials: Array.from(built.materials) };
    },
    navmesh_bake: async ({ path: root, scene: scenePath, entity: entityId, sources, params }) => {
      if (!entityId) throw new Error("navmesh_bake requires an entity id");
      if (!params) throw new Error("navmesh_bake requires bake parameters");
      // The bake loads recast.wasm and the compiled engine modules; hand over the engine folder the
      // export already uses so a freshly created project (which has no wasm of its own) can bake.
      const result = await navmesh.bakeNavmesh({
        path: root,
        scene: scenePath,
        entity: entityId,
        sources,
        params,
        engineDir: gameExport ? gameExport.engineDir : undefined,
      });
      return result;
    },
    script_debug_run: ({ source, state, breakpoints, watchExpressions, pauseOnAllExceptions, timeoutMs }) => {
      // One-shot real debug run on the V8 inspector: breakpoints at user source lines, watch
      // expressions evaluated at every pause, auto-resume so the script always completes and the
      // full report (pauses, frames, evaluations, result) comes back to the caller.
      if (typeof source !== "string") throw new Error("script_debug_run requires the script source text");
      return scriptDebugger.runDebugSession({
        source,
        state: state ?? null,
        breakpoints: Array.isArray(breakpoints) ? breakpoints.map(Number) : [],
        watchExpressions: Array.isArray(watchExpressions) ? watchExpressions.map(String) : [],
        pauseOnAllExceptions: pauseOnAllExceptions === true,
        timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 5000,
      });
    },

    // Interactive debugger session management
    script_debug_start: ({ source, state, breakpoints = [], watchExpressions = [], pauseOnAllExceptions = false, timeoutMs = 5000 }) => {
      if (typeof source !== "string") throw new Error("script_debug_start requires the script source text");
      if (debugSession) {
        debugSession.stop();
        debugSession = null;
      }
      const { ScriptDebugSession } = require("./script-debugger.cjs");
      debugSession = new scriptDebugger.ScriptDebugSession({
        source,
        state: state ?? null,
        timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 5000,
        pauseOnAllExceptions: pauseOnAllExceptions === true,
        onPaused: (info) => {
          // Emit paused event to renderer
          if (mainWindowRef && !mainWindowRef.isDestroyed()) {
            mainWindowRef.webContents.send("winter:debug:paused", info);
          }
          // Debug session pauses here - client must issue script_debug_control to continue
          // Watch expressions can be evaluated via script_debug_evaluate when paused
        },
      });
      debugSession.watchExpressions = Array.isArray(watchExpressions) ? watchExpressions.map(String) : [];
      for (const line of Array.isArray(breakpoints) ? breakpoints : []) {
        debugSession.setBreakpoint(Number(line));
      }
      return { ok: true, message: "Debug session started" };
    },

    script_debug_stop: () => {
      if (debugSession) {
        debugSession.stop();
        debugSession = null;
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
          mainWindowRef.webContents.send("winter:debug:resumed", { reason: "stopped" });
        }
        return { ok: true };
      }
      return { ok: false, error: "No active debug session" };
    },

    script_debug_set_breakpoint: ({ line }) => {
      if (!debugSession) throw new Error("No active debug session. Call script_debug_start first.");
      const lineNum = Number(line);
      if (!Number.isInteger(lineNum) || lineNum < 1) throw new RangeError("breakpoint lines are 1-based user source lines");
      const entry = debugSession.setBreakpoint(lineNum);
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        mainWindowRef.webContents.send("winter:debug:breakpoint-hit", { line: lineNum, action: "set" });
      }
      return { ok: true, breakpoint: entry };
    },

    script_debug_remove_breakpoint: ({ line }) => {
      if (!debugSession) throw new Error("No active debug session.");
      const lineNum = Number(line);
      if (!Number.isInteger(lineNum) || lineNum < 1) throw new RangeError("breakpoint lines are 1-based user source lines");
      const result = debugSession.removeBreakpoint(lineNum);
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        mainWindowRef.webContents.send("winter:debug:breakpoint-hit", { line: lineNum, action: "remove" });
      }
      return result;
    },

    script_debug_control: ({ command }) => {
      if (!debugSession) throw new Error("No active debug session.");
      const validCommands = ["pause", "resume", "stepOver", "stepInto", "stepOut"];
      if (!validCommands.includes(command)) throw new Error(`Invalid debug command: ${command}`);
      debugSession.setDecision(command);
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        mainWindowRef.webContents.send("winter:debug:output", { command, action: "control" });
      }
      return { ok: true };
    },

    script_debug_evaluate: ({ expression, frameIndex = 0 }) => {
      if (!debugSession) throw new Error("No active debug session.");
      if (!debugSession.pauseLog.length) throw new Error("Script not paused - cannot evaluate");
      const result = debugSession.evaluate(String(expression), Number(frameIndex) || 0);
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        mainWindowRef.webContents.send("winter:debug:output", { expression, result });
      }
      return result;
    },

    script_debug_get_session: () => {
      if (!debugSession) return { active: false };
      return {
        active: true,
        pauses: debugSession.pauseLog.length,
        breakpoints: debugSession.breakpointRequests.length,
        evaluations: debugSession.evaluationLog.length,
        finished: debugSession.finished,
        result: debugSession.result,
        error: debugSession.error,
      };
    },

    diagnostics_snapshot: () => { if (!diagnostics) throw new Error("diagnostics are not configured"); return debugSnapshot(); },
    diagnostics_timing: ({ label, ms }) => { debugTimings().record(text(label, "label", 120), Number(ms)); return true; },
    crash_report_write: ({ context, message }) => {
      const err = new Error(text(message, "message", 2000));
      return debugTimings().writeCrashReport(err, typeof context === "string" ? context.slice(0, 200) : "");
    },
    session_begin: ({ path: root }) => recovery.beginSession(text(root, "path")),
    session_touch: ({ path: root }) => recovery.touchSession(text(root, "path")),
    session_end: ({ path: root }) => recovery.endSession(text(root, "path")),
    recovery_write: ({ path: root, scene, data }) => recovery.writeSnapshot(text(root, "path"), text(scene, "scene", 300), text(data, "scene data", 50_000_000)),
    recovery_check: ({ path: root, scene }) => recovery.checkRecovery(text(root, "path"), text(scene, "scene", 300)),
    recovery_discard: ({ path: root, scene }) => recovery.clearSnapshot(text(root, "path"), text(scene, "scene", 300)),
    diagnostics_recent: ({ limit }) => (diagnostics ? diagnostics.recent(Math.min(Number(limit) || 200, 1000)) : []),
    ...ai,
  };
  return function invoke(cmd, args = {}) {
    const h = handlers[cmd];
    if (!h) throw new Error(`unknown command ${cmd}`);
    const a = args || {};
    for (const key of PATH_ARGS[cmd] || []) requirePath(a[key], key);
    return h(a);
  };
}

module.exports = { createInvoker, PATH_ARGS };
