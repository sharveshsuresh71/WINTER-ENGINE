// Asset workflow: the project's asset list with types and checksums, and placing an asset into a
// scene as a new entity (what dragging an asset into the viewport does). Placing returns a new scene;
// it does not write the file. The result is validated before it is returned.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");
const { sha256 } = require("./backup.cjs");

const KIND_BY_EXT = {
  ".glb": "mesh",
  ".wav": "audio", ".ogg": "audio", ".mp3": "audio",
  ".png": "texture", ".jpg": "texture", ".jpeg": "texture", ".webp": "texture",
  ".ozz": "animation",
};

function assetKind(rel) {
  return KIND_BY_EXT[path.extname(rel).toLowerCase()] ?? "other";
}

// Every asset under assets/ with its kind, size and checksum. Sorted by path.
function listAssetDetails(root) {
  return project.listAssets(root).map((rel) => {
    const data = fs.readFileSync(project.resolveInProject(root, rel));
    return { path: rel, kind: assetKind(rel), bytes: data.length, sha256: sha256(data) };
  });
}

// Adds an entity that uses `rel` at `position`. Meshes and textures get their component; audio gets a
// looping-off sound at volume 1. Returns the new scene; the input scene is not changed.
function placeAsset(scene, rel, position = [0, 0, 0]) {
  const kind = assetKind(rel);
  if (kind === "other" || kind === "animation") throw new Error(`${rel} cannot be placed: place a mesh, texture or audio asset`);
  const next = structuredClone(scene);
  const id = next.nextId;
  const name = path.basename(rel, path.extname(rel));
  const entity = {
    id,
    name,
    parent: null,
    transform: { position: [...position], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  };
  if (kind === "mesh") entity.mesh = rel;
  else if (kind === "texture") entity.texture = rel;
  else entity.audio = { asset: rel, volume: 1, looped: false };
  next.entities.push(entity);
  next.nextId = id + 1;
  project.validateScene(next);
  return next;
}

// Recursive asset browser listing under assets/. Symlinks and dot-files are skipped; only supported
// types are listed. Each entry has its folder (relative to assets/), kind, size and checksum.
const BROWSABLE = new Set([".glb", ".gltf", ".ozz", ".wav", ".ogg", ".mp3", ".png", ".jpg", ".jpeg", ".webp", ".ktx2"]);
function listAssetTree(root) {
  const base = path.join(root, "assets");
  if (!fs.existsSync(base)) return [];
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const full = path.join(dir, name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { walk(full); continue; }
      if (!st.isFile() || !BROWSABLE.has(path.extname(name).toLowerCase())) continue;
      const rel = path.relative(root, full).split(path.sep).join("/");
      const data = fs.readFileSync(full);
      const folder = path.posix.dirname(rel).replace(/^assets\/?/, "");
      out.push({ path: rel, name, folder, kind: assetKind(rel), bytes: data.length, sha256: sha256(data) });
    }
  };
  walk(base);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// Which scene files reference each asset. Scans the default scene and every scenes/*.scene.json.
// Returns { "assets/x.glb": ["scenes/main.scene.json", ...] }. Assets nothing uses map to [].
function assetUsage(root) {
  const manifest = project.openProject(root);
  const sceneFiles = new Set([manifest.defaultScene]);
  const dir = path.join(root, "scenes");
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith(".scene.json")) sceneFiles.add(`scenes/${name}`);
    }
  }
  const usage = {};
  for (const asset of listAssetTree(root)) usage[asset.path] = [];
  for (const rel of [...sceneFiles].sort()) {
    const scene = project.loadScene(root, rel);
    for (const ref of sceneReferences(scene)) {
      if (!usage[ref]) usage[ref] = [];
      if (!usage[ref].includes(rel)) usage[ref].push(rel);
    }
  }
  return usage;
}

function sceneReferences(scene) {
  const refs = [];
  for (const e of scene.entities) {
    if (e.mesh) refs.push(e.mesh);
    if (e.texture) refs.push(e.texture);
    if (e.audio) refs.push(e.audio.asset);
    if (e.animation) refs.push(e.animation.skeleton, e.animation.clip);
  }
  return refs;
}

module.exports = { assetKind, listAssetDetails, listAssetTree, assetUsage, placeAsset };
