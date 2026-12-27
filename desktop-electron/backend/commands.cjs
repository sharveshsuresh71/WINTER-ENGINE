// Maps the command names the editor UI already uses onto the project backend.
// AI commands and the Three.js launch are not ported yet and return a clear error.
"use strict";
const project = require("./project.cjs");

const NOT_PORTED = (cmd) => {
  throw new Error(`${cmd} is not available in the Electron build yet`);
};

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
  project_threejs_launch: () => NOT_PORTED("project_threejs_launch"),
};

function invoke(cmd, args = {}) {
  if (cmd.startsWith("ai_")) return NOT_PORTED(cmd);
  const h = handlers[cmd];
  if (!h) throw new Error(`unknown command ${cmd}`);
  return h(args);
}

module.exports = { invoke, commands: Object.keys(handlers) };
