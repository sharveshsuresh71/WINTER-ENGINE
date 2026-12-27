// Visual settings (environment, materials) and the asset workflow (asset list, placing assets).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const env = require("../desktop-electron/backend/environment.cjs");
const assets = require("../desktop-electron/backend/asset-workflow.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-vis-${tag}-`));

function gameProject() {
  const root = join(tempDir("game"), "game");
  project.createProject(root, "Visual Game");
  const src = tempDir("src");
  const glb = Buffer.alloc(12);
  glb.write("glTF", 0, "ascii");
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(12, 8);
  writeFileSync(join(src, "rock.glb"), glb);
  writeFileSync(join(src, "logo.png"), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]));
  project.importAsset(root, join(src, "rock.glb"));
  project.importAsset(root, join(src, "logo.png"));
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  project.saveScene(root, "scenes/main.scene.json", {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Ground", parent: null, transform, mesh: "assets/rock.glb" }],
  });
  return root;
}

// ---- Task 8: visual editor ----

test("a scene without visual settings gets the defaults", () => {
  const e = env.normalizeEnvironment({});
  assert.deepEqual(e, env.DEFAULT_ENVIRONMENT);
  assert.equal(e.shadows.enabled, false);
});

test("lighting, shadows and post-processing are checked and stored", () => {
  const e = env.normalizeEnvironment({
    light: { direction: [0, -1, 0], color: [1, 0.9, 0.8], intensity: 2.5, ambient: [0.2, 0.2, 0.3] },
    shadows: { enabled: true, quality: "high" },
    postProcess: { bloom: 0.4, exposure: 1.2, tonemap: "aces" },
  });
  assert.equal(e.light.intensity, 2.5);
  assert.equal(e.shadows.quality, "high");
  assert.equal(e.postProcess.tonemap, "aces");
});

test("out-of-range or wrong visual settings are refused with the reason", () => {
  assert.throws(() => env.normalizeEnvironment({ light: { intensity: 50 } }), /intensity must be between/);
  assert.throws(() => env.normalizeEnvironment({ light: { direction: [0, 0, 0] } }), /cannot be zero/);
  assert.throws(() => env.normalizeEnvironment({ shadows: { enabled: "yes" } }), /true or false/);
  assert.throws(() => env.normalizeEnvironment({ shadows: { quality: "ultra" } }), /shadow quality/);
  assert.throws(() => env.normalizeEnvironment({ postProcess: { tonemap: "sepia" } }), /tone mapping/);
  assert.throws(() => env.normalizeEnvironment({ postProcess: { exposure: 0 } }), /exposure/);
  assert.throws(() => env.normalizeEnvironment("bright"), /must be an object/);
});

test("a material is checked, defaulted, and applied to one entity", () => {
  const root = gameProject();
  const scene = project.loadScene(root, "scenes/main.scene.json");
  const next = env.setMaterial(scene, 1, { color: [1, 0, 0], metallic: 0.5 });
  assert.deepEqual(next.entities[0].material, { color: [1, 0, 0], metallic: 0.5, roughness: 1, emissive: [0, 0, 0] });
  assert.equal(scene.entities[0].material, undefined, "the input scene is not changed");
  assert.throws(() => env.setMaterial(scene, 99, {}), /no entity with id 99/);
  assert.throws(() => env.setMaterial(scene, 1, { roughness: 2 }), /roughness/);
});

test("visual settings saved through the command table are read back", () => {
  const root = gameProject();
  const invoke = createInvoker({ settingsPath: join(tempDir("cmd"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  invoke("scene_set_environment", { path: root, scene: "scenes/main.scene.json", environment: { light: { intensity: 3 }, shadows: { enabled: true } } });
  const back = project.loadScene(root, "scenes/main.scene.json");
  assert.equal(back.environment.light.intensity, 3);
  assert.equal(back.environment.shadows.enabled, true);
  invoke("scene_set_material", { path: root, scene: "scenes/main.scene.json", entity: 1, material: { metallic: 1 } });
  assert.equal(project.loadScene(root, "scenes/main.scene.json").entities[0].material.metallic, 1);
});

// ---- Task 9: asset workflow ----

test("the asset list gives each asset its kind, size and checksum", () => {
  const root = gameProject();
  const list = assets.listAssetDetails(root);
  const rock = list.find((a) => a.path === "assets/rock.glb");
  assert.equal(rock.kind, "mesh");
  assert.equal(list.find((a) => a.path === "assets/logo.png").kind, "texture");
  assert.equal(rock.sha256.length, 64);
  assert.equal(rock.bytes, 12);
});

test("placing a mesh adds an entity at the drop point, with a fresh id, and keeps the scene valid", () => {
  const root = gameProject();
  const scene = project.loadScene(root, "scenes/main.scene.json");
  const next = assets.placeAsset(scene, "assets/rock.glb", [2, 0, -3]);
  assert.equal(next.entities.length, 2);
  const placed = next.entities[1];
  assert.equal(placed.id, 2);
  assert.equal(placed.mesh, "assets/rock.glb");
  assert.deepEqual(placed.transform.position, [2, 0, -3]);
  assert.equal(next.nextId, 3);
  assert.equal(scene.entities.length, 1, "the input scene is not changed");
});

test("placing audio or a texture uses the right component", () => {
  const scene = { formatVersion: 1, name: "S", nextId: 5, entities: [] };
  assert.deepEqual(assets.placeAsset(scene, "assets/hum.ogg").entities[0].audio, { asset: "assets/hum.ogg", volume: 1, looped: false });
  assert.equal(assets.placeAsset(scene, "assets/logo.png").entities[0].texture, "assets/logo.png");
});

test("assets that cannot be placed are refused", () => {
  const scene = { formatVersion: 1, name: "S", nextId: 1, entities: [] };
  assert.throws(() => assets.placeAsset(scene, "assets/notes.txt"), /cannot be placed/);
  assert.throws(() => assets.placeAsset(scene, "assets/walk.ozz"), /cannot be placed/);
});

test("placing through the command table saves the scene with the new entity", () => {
  const root = gameProject();
  const invoke = createInvoker({ settingsPath: join(tempDir("place"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  invoke("scene_place_asset", { path: root, scene: "scenes/main.scene.json", asset: "assets/rock.glb", position: [1, 2, 3] });
  const saved = JSON.parse(readFileSync(join(root, "scenes/main.scene.json"), "utf8"));
  assert.equal(saved.entities.length, 2);
  assert.deepEqual(saved.entities[1].transform.position, [1, 2, 3]);
});
