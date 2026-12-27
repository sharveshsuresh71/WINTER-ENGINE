// Terrain: a heightfield generated from a seed, then changed by stored edits. The edits are kept in
// the scene (entity.terrain.edits) and replayed in order, so the terrain is the same after every save
// and load. Heights are in metres; x and z are metres from the terrain's corner.
"use strict";

const MAX_EDITS = 2000;
const MAX_RESOLUTION = 256;
const MATERIALS = 4;
const EDIT_TYPES = ["raise", "smooth", "flatten", "paint"];

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const fail = (msg) => { throw new Error(msg); };

// Integer hash to [0, 1). Same inputs always give the same value.
function hash(seed, x, z) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise in [0, 1].
function noise(seed, x, z) {
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const tx = x - x0, tz = z - z0;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hash(seed, x0, z0), b = hash(seed, x0 + 1, z0);
  const c = hash(seed, x0, z0 + 1), d = hash(seed, x0 + 1, z0 + 1);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz;
}

// Checks a terrain definition: size in metres, resolution 2 to 256, a maximum height, and a seed.
function checkDef(def) {
  if (!def || typeof def !== "object") fail("terrain must be an object");
  if (!Array.isArray(def.size) || def.size.length !== 2 || !def.size.every((v) => isNum(v) && v > 0 && v <= 2000)) fail("terrain size must be two numbers between 0 and 2000 metres");
  if (!Number.isInteger(def.resolution) || def.resolution < 2 || def.resolution > MAX_RESOLUTION) fail(`terrain resolution must be a whole number from 2 to ${MAX_RESOLUTION}`);
  if (!isNum(def.height) || def.height < 0 || def.height > 500) fail("terrain height must be between 0 and 500 metres");
  if (def.seed !== undefined && (!Number.isInteger(def.seed) || def.seed < 0)) fail("terrain seed must be a whole number, zero or more");
  return def;
}

// Heights (metres) and material ids for the grid, with every stored edit applied in order.
function buildTerrain(def) {
  checkDef(def);
  const n = def.resolution;
  const seed = def.seed ?? 0;
  const heights = new Float32Array(n * n);
  const materials = new Uint8Array(n * n);
  const scale = 3 / (n - 1);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    heights[j * n + i] = def.height * (0.6 * noise(seed, i * scale, j * scale) + 0.4 * noise(seed + 7, i * scale * 2.1, j * scale * 2.1));
  }
  const cell = (i) => (i / (n - 1)) * def.size[0];
  const cellZ = (j) => (j / (n - 1)) * def.size[1];
  for (const edit of def.edits ?? []) {
    const { type, x, z, radius, amount = 0, material = 0 } = edit;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const dx = cell(i) - x, dz = cellZ(j) - z;
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const w = 1 - d / radius;
      const k = j * n + i;
      if (type === "raise") heights[k] = Math.min(def.height, Math.max(0, heights[k] + amount * w));
      else if (type === "flatten") heights[k] = heights[k] + (amount - heights[k]) * w;
      else if (type === "smooth") {
        let sum = 0, cnt = 0;
        for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) {
          const ii = i + oi, jj = j + oj;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
          sum += heights[jj * n + ii]; cnt++;
        }
        heights[k] = heights[k] + (sum / cnt - heights[k]) * w;
      } else if (type === "paint") {
        if (w > 0.5) materials[k] = material;
      }
    }
  }
  return { resolution: n, heights, materials };
}

// Checks one edit against the terrain it applies to.
function checkEdit(def, edit) {
  if (!edit || typeof edit !== "object") fail("an edit must be an object");
  if (!EDIT_TYPES.includes(edit.type)) fail(`edit type must be one of ${EDIT_TYPES.join(", ")}`);
  const [sx, sz] = def.size;
  if (!isNum(edit.x) || edit.x < 0 || edit.x > sx) fail("edit x must be inside the terrain");
  if (!isNum(edit.z) || edit.z < 0 || edit.z > sz) fail("edit z must be inside the terrain");
  const maxRadius = Math.max(sx, sz) / 2;
  if (!isNum(edit.radius) || edit.radius <= 0 || edit.radius > maxRadius) fail(`edit radius must be above 0 and at most ${maxRadius} metres`);
  if (edit.type === "raise" || edit.type === "flatten") {
    if (!isNum(edit.amount) || Math.abs(edit.amount) > def.height) fail("edit amount must be within the terrain height");
  }
  if (edit.type === "paint") {
    if (!Number.isInteger(edit.material) || edit.material < 0 || edit.material >= MATERIALS) fail(`material must be a whole number from 0 to ${MATERIALS - 1}`);
  }
  return edit;
}

// Returns a copy of the scene with one edit appended to the entity's terrain. The edit is checked first.
function addEdit(scene, entityId, edit) {
  const next = structuredClone(scene);
  const e = next.entities.find((x) => x.id === entityId);
  if (!e || !e.terrain) fail(`entity ${entityId} is not terrain`);
  const def = checkDef(e.terrain);
  const edits = def.edits ?? [];
  if (edits.length >= MAX_EDITS) fail(`a terrain holds at most ${MAX_EDITS} edits`);
  def.edits = [...edits, checkEdit(def, edit)];
  return next;
}

// Creates a terrain entity from a definition.
function addTerrain(scene, name, def) {
  const next = structuredClone(scene);
  checkDef(def);
  const id = next.nextId;
  next.entities.push({
    id, name, parent: null,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    terrain: { size: [...def.size], resolution: def.resolution, height: def.height, seed: def.seed ?? 0, edits: [] },
  });
  next.nextId = id + 1;
  return next;
}

module.exports = { buildTerrain, addEdit, addTerrain, checkDef, checkEdit, hash, noise, MAX_EDITS, MATERIALS, EDIT_TYPES };
