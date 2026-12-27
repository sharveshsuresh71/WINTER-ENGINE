import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { buildTerrainMeshData } from "../desktop-electron/player/terrain.js";
import {
  emptyState,
  setCheckpoint,
  addItem,
  removeItem,
  respawnPoint,
  saveToStorage,
  loadFromStorage,
} from "../desktop-electron/player/gameplay-state.js";

const require = createRequire(import.meta.url);
const backendTerrain = require("../desktop-electron/backend/terrain.cjs");

test("terrain mesh builder matches backend heightfield and produces valid geometry", () => {
  const def = {
    size: [32, 32],
    resolution: 17,
    height: 12,
    seed: 42,
    edits: [
      { type: "raise", x: 16, z: 16, radius: 6, amount: 4 },
      { type: "paint", x: 16, z: 16, radius: 5, material: 2 },
    ],
  };
  const backend = backendTerrain.buildTerrain(def);
  const mesh = buildTerrainMeshData(def);

  assert.equal(mesh.resolution, backend.resolution);
  assert.equal(mesh.heights.length, backend.heights.length);
  for (let i = 0; i < backend.heights.length; i++) {
    assert.ok(Math.abs(mesh.heights[i] - backend.heights[i]) < 1e-5);
    assert.equal(mesh.materials[i], backend.materials[i]);
  }
  assert.equal(mesh.positions.length, 17 * 17 * 3);
  assert.equal(mesh.normals.length, 17 * 17 * 3);
  assert.equal(mesh.uvs.length, 17 * 17 * 2);
  assert.equal(mesh.indices.length, 16 * 16 * 6);
});

test("player gameplay state persists checkpoints and inventory and recovers from missing or corrupted saves", () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };

  // Missing save
  const missing = loadFromStorage(storage, "winter-save:demo");
  assert.equal(missing.status, "missing");
  assert.deepEqual(missing.state, emptyState());

  // Save checkpoint + inventory and reload
  let state = setCheckpoint(missing.state, "camp_1", [10, 2, -5]);
  state = addItem(state, "potion", 3);
  state = removeItem(state, "potion", 1);
  saveToStorage(storage, "winter-save:demo", state);

  const reloaded = loadFromStorage(storage, "winter-save:demo");
  assert.equal(reloaded.status, "ok");
  assert.deepEqual(respawnPoint(reloaded.state), [10, 2, -5]);
  assert.equal(reloaded.state.inventory.potion, 2);

  // Corrupted save
  storage.setItem("winter-save:demo", "{not-valid-json");
  const corrupted = loadFromStorage(storage, "winter-save:demo");
  assert.equal(corrupted.status, "corrupted");
  assert.ok(corrupted.error.length > 0);
  assert.deepEqual(corrupted.state, emptyState());
});
