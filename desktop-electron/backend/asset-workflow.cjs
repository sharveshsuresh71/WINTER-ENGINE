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

module.exports = { assetKind, listAssetDetails, placeAsset };
