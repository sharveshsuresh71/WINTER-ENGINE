// Standalone game export: every referenced file is copied, the exported scene validates, and every
// import in the player resolves inside the exported folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const electronDir = resolve(here, "..", "desktop-electron");
const project = require("../desktop-electron/backend/project.cjs");
const exporter = require("../desktop-electron/backend/export-game.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-export-${tag}-`));
const glb = () => {
  const b = Buffer.alloc(12);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(12, 8);
  return b;
};
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]);

// A fake engine folder with the files the export requires. Tests check copying, not rendering.
// The physics files import each other the way the compiled engine does (see scripts/build-desktop-ui.mjs).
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
  // Files the exporter follows from the player's imports (added to the engine after this fixture was written).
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
  return dir;
}

function gameProject() {
  const root = join(tempDir("game"), "game");
  project.createProject(root, "Bear Game");
  const src = tempDir("src");
  writeFileSync(join(src, "hero.glb"), glb());
  writeFileSync(join(src, "logo.png"), png());
  project.importAsset(root, join(src, "hero.glb"));
  project.importAsset(root, join(src, "logo.png"));
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  project.saveScene(root, "scenes/main.scene.json", {
    formatVersion: 1, name: "Main", nextId: 3,
    entities: [
      { id: 1, name: "Hero", parent: null, transform, mesh: "assets/hero.glb" },
      { id: 2, name: "Logo", parent: null, transform, texture: "assets/logo.png" },
    ],
  });
  return root;
}

test("export copies the scene, every referenced asset, the engine and the player into one folder", () => {
  const root = gameProject();
  const out = join(tempDir("out"), "game-build");
  const result = exporter.exportGame({ projectRoot: root, dest: out, engineDir: fakeEngine(), playerDir: join(electronDir, "player") });
  for (const f of ["game.json", "index.html", "player.js", "export-manifest.json", "scenes/main.scene.json", "assets/hero.glb", "assets/logo.png", "engine/render/renderer.js", "engine/physics/world3d.js", "engine/game/runtime/play-session.js", "engine/engine/profiler.js", "engine/vendor/jolt/jolt-physics.wasm", "engine/assets/wasm/ozz.wasm", "engine/assets/wasm/recast.wasm", "engine/assets/wasm/basis/basis_transcoder.js", "engine/assets/wasm/basis/basis_transcoder.wasm"]) {
    assert.ok(result.files.includes(f), `missing from export list: ${f}`);
    assert.ok(existsSync(join(out, f)), `missing on disk: ${f}`);
  }
  assert.equal(JSON.parse(readFileSync(join(out, "game.json"), "utf8")).name, "Bear Game");
});

test("every import the player makes resolves inside the exported folder", () => {
  const root = gameProject();
  const out = join(tempDir("imports"), "game-build");
  exporter.exportGame({ projectRoot: root, dest: out, engineDir: fakeEngine(), playerDir: join(electronDir, "player") });
  for (const file of ["player.js"]) {
    const imports = exporter.importsOf(join(out, file));
    assert.ok(imports.length >= 5, "the player should import the engine");
    for (const rel of imports) {
      assert.ok(existsSync(join(out, rel)), `${file} imports ${rel}, which is not in the export`);
    }
  }
});

test("the exported scene is valid and points only at files that were copied", () => {
  const root = gameProject();
  const out = join(tempDir("scene"), "game-build");
  exporter.exportGame({ projectRoot: root, dest: out, engineDir: fakeEngine(), playerDir: join(electronDir, "player") });
  const scene = project.parseScene(readFileSync(join(out, "scenes/main.scene.json"), "utf8"));
  assert.deepEqual(project.missingAssets(out, scene), []);
  assert.deepEqual(exporter.referencedAssets(scene), ["assets/hero.glb", "assets/logo.png"]);
});

test("export refuses a project with missing assets, and says which", () => {
  const root = gameProject();
  rmSyncSafe(join(root, "assets", "hero.glb"));
  assert.throws(
    () => exporter.exportGame({ projectRoot: root, dest: join(tempDir("miss"), "x"), engineDir: fakeEngine(), playerDir: join(electronDir, "player") }),
    /assets are missing: assets\/hero.glb/
  );
});

test("export refuses when the engine has not been built, and never writes a half-finished folder", () => {
  const root = gameProject();
  const empty = join(tempDir("noengine"), "engine");
  mkdirSync(empty, { recursive: true });
  const out = join(tempDir("half"), "game-build");
  assert.throws(
    () => exporter.exportGame({ projectRoot: root, dest: out, engineDir: empty, playerDir: join(electronDir, "player") }),
    /npm run desktop:ui/
  );
  assert.equal(existsSync(out), false);
});

test("export refuses a non-empty destination", () => {
  const root = gameProject();
  const busy = tempDir("busy");
  writeFileSync(join(busy, "keep.txt"), "x");
  assert.throws(
    () => exporter.exportGame({ projectRoot: root, dest: busy, engineDir: fakeEngine(), playerDir: join(electronDir, "player") }),
    /not empty/
  );
});

test("the export command runs through the editor's command table", () => {
  const root = gameProject();
  const invoke = createInvoker({
    settingsPath: join(tempDir("cmd"), "s.json"),
    secrets: { save() {}, load: () => null, has: () => false },
    gameExport: { engineDir: fakeEngine(), playerDir: join(electronDir, "player") },
  });
  const out = join(tempDir("cmd-out"), "build");
  const res = invoke("project_export_game", { path: root, dest: out });
  assert.equal(res.dest, out);
  assert.ok(existsSync(join(out, "index.html")));
});

function rmSyncSafe(p) {
  require("node:fs").rmSync(p, { force: true });
}
