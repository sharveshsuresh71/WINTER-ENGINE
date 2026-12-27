// Maps the command names the editor UI calls onto the backend. Build one invoker per app run.
"use strict";
const project = require("./project.cjs");
const { exportGame } = require("./export-game.cjs");
const { createAiCommands } = require("./ai.cjs");
const preview = require("./preview.cjs");
const backup = require("./backup.cjs");

const text = (v, name, max = 1000) => {
  if (typeof v !== "string" || v.length === 0 || v.length > max) throw new Error(`${name} must be text of 1 to ${max} characters`);
  return v;
};

function createInvoker({ settingsPath, secrets, fetchImpl, diagnostics, appState, gameExport }) {
  const ai = createAiCommands({ settingsPath, secrets, fetchImpl });
  const handlers = {
    project_create: ({ path: root, name }) => project.createProject(root, name),
    project_open: ({ path: root }) => project.openProject(root),
    scene_load: ({ path: root, scene }) => project.loadScene(root, scene),
    scene_save: ({ path: root, scene, data }) => project.saveScene(root, scene, data),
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
    diagnostics_recent: ({ limit }) => (diagnostics ? diagnostics.recent(Math.min(Number(limit) || 200, 1000)) : []),
    ...ai,
  };
  return function invoke(cmd, args = {}) {
    const h = handlers[cmd];
    if (!h) throw new Error(`unknown command ${cmd}`);
    return h(args || {});
  };
}

module.exports = { createInvoker };
