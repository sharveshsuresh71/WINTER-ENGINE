// Maps the command names the editor UI calls onto the backend. Build one invoker per app run.
"use strict";
const project = require("./project.cjs");
const { createAiCommands } = require("./ai.cjs");
const preview = require("./preview.cjs");

function createInvoker({ settingsPath, secrets, fetchImpl, diagnostics }) {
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
