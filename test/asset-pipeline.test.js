// Asset browser and asset pipeline, end to end on the backend with real files:
// import, nested folders, listing with checksums, usage tracking, place, save, reopen, missing-asset
// detection and export. No mocks: the GLB is the repository fixture and the export copies real bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const project = require("../desktop-electron/backend/project.cjs");
const workflow = require("../desktop-electron/backend/asset-workflow.cjs");
const exporter = require("../desktop-electron/backend/export-game.cjs");

const SCENE = "scenes/main.scene.json";
const GLB_FIXTURE = resolve(here, "fixtures", "two-tris.glb");
// A 1x1 PNG. Its signature and IHDR are real, which is what the import checks.
const PNG_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-assets-${tag}-`));

// A fake engine with the files the export requires (same layout as the export tests use).
function fakeEngine() {
  const dir = join(tempDir("engine"), "engine");
  const put = (f, text) => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  };
  for (const f of exporter.REQUIRED_ENGINE_FILES) put(f, `export const placeholder = "${f}";`);
  put("render/gltf.js", `export const placeholder = "render/gltf.js";`);
  put("render/shadow.js", `export class DirectionalShadowMap {}\n`);
  put("render/demo.js", `export function lightViewProjection() { return null; }\n`);
  put("physics/world3d.js", `import Jolt from "jolt-physics";\nexport async function createWorld3D() { return Jolt; }\n`);
  put("game/runtime/play-session.js", `import { profiler } from "../../engine/profiler.js";\nexport const MAX_STEP_SECONDS = 0.05;\nexport class PlaySession { static async start() { return profiler; } }\n`);
  put("engine/profiler.js", `export const profiler = {};\n`);
  put("profiler.js", `export const profiler = {};\n`);
  put("core/input.js", `export const input = {};\n`);
  put("core/input-browser.js", `export const inputBrowser = {};\n`);
  put("render/quality.js", `export const PRESETS = {};\n`);
  put("render/quality-apply.js", `export function applyQuality() { return {}; }\n`);
  put("vendor/jolt/jolt-physics.js", `export default async function Jolt() { return {}; }\n`);
  put("vendor/jolt/jolt-physics.wasm", "wasm");
  put("vendor/gl-matrix/index.js", "export {};");
  // The WASM runtimes the export requires from the compiled engine (see export-game.cjs).
  put("wasm/ozz.wasm", "wasm");
  put("wasm/recast.wasm", "wasm");
  // The Basis Universal transcoder the KTX2 loader needs in the exported player.
  put("wasm/basis/basis_transcoder.js", "wasm");
  put("wasm/basis/basis_transcoder.wasm", "wasm");
  // Ozz runtime modules imported by player.js for skinned animation in the exported player.
  put("game/ozz/index.js", `export const OzzRuntime = {}; export const PlayAnimation = {};\n`);
  put("game/ozz/animator.js", `export class OzzAnimator {};\n`);
  put("game/ozz/crossfade.js", `export class Crossfade {};\n`);
  put("game/ozz/joint-map.js", `export const jointMap = {};\n`);
  put("game/ozz/ozz.js", `export const ozz = {};\n`);
  put("game/ozz/play-animation.js", `export class PlayAnimation {};\n`);
  put("game/ozz/playback.js", `export class Playback {};\n`);
  put("game/ozz/retarget.js", `export function buildRetargetMap() {};\n`);
  put("game/ozz/skeleton-archive.js", `export function skeletonArchive() {};\n`);
  // Particle runtime module imported by player.js
  put("game/runtime/particles.js", `export interface Particle { position:[number,number,number]; velocity:[number,number,number]; age:number; lifetime:number; size:number; }\nexport interface ParticleEmitterOptions { rate:number; lifetime:[number,number]; speed:[number,number]; gravity?:[number,number,number]; maxParticles?:number; seed?:number; }\nexport class ParticleEmitter { constructor(opts) {} burst() {} update() {} clear() {} get particles() { return []; } }\n`);
  // Gameplay modules imported by character-animator.js
  put("game/gameplay/locomotion-states.js", `export class LocomotionMachine {};\n`);
  put("game/gameplay/character-controller.js", `export class CharacterController {};\n`);
  return dir;
}

function newProject() {
  const root = join(tempDir("project"), "Asset Game");
  project.createProject(root, "Asset Game");
  return root;
}

test("the browser lists real assets with folders, kinds, sizes and checksums", () => {
  const root = newProject();
  const imported = project.importAsset(root, GLB_FIXTURE);
  assert.equal(imported, "assets/two-tris.glb");

  // Nested folders are how a user organises assets on disk; the browser must see them.
  mkdirSync(join(root, "assets", "textures"));
  writeFileSync(join(root, "assets", "textures", "dot.png"), PNG_BYTES);

  const tree = workflow.listAssetTree(root);
  const byPath = Object.fromEntries(tree.map((a) => [a.path, a]));
  assert.deepEqual(Object.keys(byPath).sort(), ["assets/textures/dot.png", "assets/two-tris.glb"]);
  assert.equal(byPath["assets/two-tris.glb"].kind, "mesh");
  assert.equal(byPath["assets/two-tris.glb"].folder, "");
  assert.equal(byPath["assets/textures/dot.png"].kind, "texture");
  assert.equal(byPath["assets/textures/dot.png"].folder, "textures");
  assert.equal(byPath["assets/textures/dot.png"].bytes, PNG_BYTES.length);
  assert.equal(byPath["assets/textures/dot.png"].sha256, sha(PNG_BYTES));
  assert.equal(byPath["assets/two-tris.glb"].sha256, sha(readFileSync(GLB_FIXTURE)));
});

test("symlinks and hidden files under assets/ are not listed", () => {
  const root = newProject();
  project.importAsset(root, GLB_FIXTURE);
  writeFileSync(join(root, "assets", ".hidden.glb"), "x");
  try {
    symlinkSync(join(root, "assets", "two-tris.glb"), join(root, "assets", "link.glb"));
  } catch {
    // Creating symlinks needs a privilege on some Windows setups; the rest of the check still runs.
  }
  const paths = workflow.listAssetTree(root).map((a) => a.path);
  assert.ok(!paths.includes("assets/.hidden.glb"));
  assert.ok(!paths.includes("assets/link.glb"));
  assert.ok(paths.includes("assets/two-tris.glb"));
});

test("usage tracking says which scene files use each asset, and reports unused assets", () => {
  const root = newProject();
  project.importAsset(root, GLB_FIXTURE);
  mkdirSync(join(root, "assets", "textures"));
  writeFileSync(join(root, "assets", "textures", "dot.png"), PNG_BYTES);
  let scene = project.loadScene(root, SCENE);
  scene = workflow.placeAsset(scene, "assets/two-tris.glb", [1, 0, 2]);
  project.saveScene(root, SCENE, scene);

  const usage = workflow.assetUsage(root);
  assert.deepEqual(usage["assets/two-tris.glb"], [SCENE]);
  assert.deepEqual(usage["assets/textures/dot.png"], []);
});

test("place, save, reopen and export round trip keeps the scene and copies the real bytes", () => {
  const root = newProject();
  project.importAsset(root, GLB_FIXTURE);
  const placed = workflow.placeAsset(project.loadScene(root, SCENE), "assets/two-tris.glb", [2, 0, -3]);
  project.saveScene(root, SCENE, placed);

  // Reopen from disk, the way a restarted editor does.
  const manifest = project.openProject(root);
  assert.equal(manifest.defaultScene, SCENE);
  const reopened = project.loadScene(root, manifest.defaultScene);
  assert.deepEqual(reopened, placed);
  assert.deepEqual(project.missingAssets(root, reopened), []);

  const out = join(tempDir("export"), "game");
  const res = exporter.exportGame({ projectRoot: root, dest: out, engineDir: fakeEngine(), playerDir: resolve(here, "..", "desktop-electron", "player") });
  assert.ok(res.files.includes("assets/two-tris.glb"), "the placed mesh is exported");
  assert.equal(sha(readFileSync(join(out, "assets", "two-tris.glb"))), sha(readFileSync(GLB_FIXTURE)), "exported bytes match the source");
  assert.ok(existsSync(join(out, "scenes", "main.scene.json")));
  const exported = JSON.parse(readFileSync(join(out, "scenes", "main.scene.json"), "utf8"));
  assert.equal(exported.entities[exported.entities.length - 1].mesh, "assets/two-tris.glb", "the placed entity still references the mesh");
});

test("a referenced asset that is deleted is reported as missing and blocks export with its name", () => {
  const root = newProject();
  project.importAsset(root, GLB_FIXTURE);
  project.saveScene(root, SCENE, workflow.placeAsset(project.loadScene(root, SCENE), "assets/two-tris.glb"));
  rmSync(join(root, "assets", "two-tris.glb"));

  const scene = project.loadScene(root, SCENE);
  assert.deepEqual(project.missingAssets(root, scene), ["assets/two-tris.glb"]);
  assert.throws(
    () => exporter.exportGame({ projectRoot: root, dest: join(tempDir("missing"), "game"), engineDir: fakeEngine(), playerDir: resolve(here, "..", "desktop-electron", "player") }),
    /assets are missing: assets\/two-tris\.glb/
  );
});

test("placing an asset that cannot be placed is refused with a clear message", () => {
  const scene = project.parseScene(JSON.stringify({ formatVersion: 1, nextId: 1, entities: [] }));
  assert.throws(() => workflow.placeAsset(scene, "assets/clip.ozz"), /cannot be placed/);
  assert.throws(() => workflow.placeAsset(scene, "assets/readme.txt"), /cannot be placed/);
});
