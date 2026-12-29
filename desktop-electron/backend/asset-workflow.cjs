// Asset workflow: the project's asset list with types and checksums, and placing an asset into a
// scene as a new entity (what dragging an asset into the viewport does). Placing returns a new scene;
// it does not write the file. The result is validated before it is returned. It also scans for
// source files that changed since they were imported, reimports them safely and propagates the
// change into every scene that references the asset.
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

// --- Reimport and change propagation -------------------------------------------------------------
// Change detection compares the sha256 recorded at import time (project manifest, see
// project.cjs) with the source file and the project copy on disk right now. The scan never writes.

const sourceExists = (source) => {
  if (typeof source !== "string" || source === "") return false;
  try {
    return fs.lstatSync(source).isFile();
  } catch {
    return false;
  }
};

function scanAssets(root) {
  const records = project.assetRecords(root);
  const report = { changed: [], missing: [], new: [], unchanged: [] };
  // The recursive tree, so nested assets are scanned too; it already carries each file's hash.
  const present = new Map(listAssetTree(root).map((a) => [a.path, a]));
  for (const [rel, info] of present) {
    const record = records[rel];
    if (!record) {
      report.new.push({ path: rel, sha256: info.sha256, bytes: info.bytes });
      continue;
    }
    const source = record.source ?? null;
    const hasSource = sourceExists(source);
    const sourceSha = hasSource ? sha256(fs.readFileSync(source)) : null;
    const sourceChanged = hasSource && sourceSha !== record.sha256;
    const copyChanged = info.sha256 !== record.sha256;
    if (sourceChanged || copyChanged) {
      report.changed.push({ path: rel, source: hasSource ? source : null, importedSha256: record.sha256, sourceSha256: sourceSha, assetSha256: info.sha256 });
    } else {
      report.unchanged.push(rel);
    }
    if (!hasSource) report.missing.push({ path: rel, source, reason: "source-missing" });
  }
  for (const rel of Object.keys(records).sort()) {
    if (present.has(rel)) continue;
    report.missing.push({ path: rel, source: records[rel].source ?? null, reason: "asset-missing" });
  }
  return report;
}

// Rewrites every scene that references `rel` so its assetVersions entry carries the new content
// hash: this is how a reimport reaches its consumers. Scenes that do not reference the asset are
// not opened for writing at all. Returns the scene files that were rewritten.
function propagateAssetChange(root, rel, hash) {
  const usage = assetUsage(root);
  const updated = [];
  for (const scenePath of usage[rel] || []) {
    const scene = project.loadScene(root, scenePath);
    const versions = { ...(scene.assetVersions || {}) };
    if (versions[rel] === hash) continue; // already bound to this content
    versions[rel] = hash;
    project.saveScene(root, scenePath, { ...scene, assetVersions: versions });
    updated.push(scenePath);
  }
  return updated;
}

// Reimports one asset (when `asset` is given) or every asset the scan reports as changed, new or
// missing. Each asset is handled on its own: a bad source file is reported in `failed` with a
// readable message, never thrown as a filesystem error, never stops the other assets, and never
// touches the previously working asset. On success the change is propagated to every referencing
// scene, and to any exported game later through export-game's refreshExport.
function reimportAssets(root, asset = null, sourceOverride = null) {
  if (sourceOverride && !asset) throw new Error("a source file applies to one asset: pass asset as well");
  const report = scanAssets(root);
  const result = { reimported: [], adopted: [], failed: [], scenes: [], sceneErrors: [] };

  let targets;
  if (asset) {
    const known =
      report.unchanged.includes(asset) ||
      report.changed.some((c) => c.path === asset) ||
      report.new.some((n) => n.path === asset) ||
      report.missing.some((m) => m.path === asset);
    if (!known && !sourceOverride) {
      result.failed.push({ path: asset, error: `${asset} is not an asset of this project` });
      return result;
    }
    targets = [asset];
  } else {
    targets = [...report.changed.map((c) => c.path), ...report.new.map((n) => n.path), ...report.missing.map((m) => m.path)];
  }

  for (const rel of [...new Set(targets)]) {
    const record = project.assetRecords(root)[rel] ?? null;
    const source = sourceOverride ?? record?.source ?? null;
    try {
      if (source) {
        const done = project.reimportAsset(root, rel, source);
        result.reimported.push({ path: rel, sha256: done.sha256, version: done.version });
      } else if (!record) {
        // A file that is in the project but was never imported through importAsset: adopt the
        // content it has now as what later scans compare against.
        const data = fs.readFileSync(project.resolveInProject(root, rel));
        const done = project.recordAsset(root, rel, { sha256: sha256(data), bytes: data.length, source: null });
        result.adopted.push({ path: rel, sha256: done.sha256 });
      } else {
        throw new Error(`the source file ${record.source ?? "(never recorded)"} is gone; pass source to reimport ${rel}`);
      }
    } catch (e) {
      result.failed.push({ path: rel, error: e && e.message ? e.message : String(e) });
      continue;
    }
    const current = project.assetRecords(root)[rel];
    if (!current) continue;
    try {
      for (const scenePath of propagateAssetChange(root, rel, current.sha256)) result.scenes.push(scenePath);
    } catch (e) {
      // The asset itself was reimported; a scene that cannot be rewritten is reported, not hidden.
      result.sceneErrors.push({ path: rel, error: e && e.message ? e.message : String(e) });
    }
  }
  result.scenes = [...new Set(result.scenes)].sort();
  return result;
}

module.exports = {
  assetKind,
  listAssetDetails,
  listAssetTree,
  assetUsage,
  placeAsset,
  sceneReferences,
  scanAssets,
  reimportAssets,
  propagateAssetChange,
};
