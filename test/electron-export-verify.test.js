// Standalone game export verification: checksums, the import graph, the scene's assets, the physics
// runtime and the import map. Each failure case must be caught before the export is accepted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const electronDir = resolve(here, "..", "desktop-electron");
const project = require("../desktop-electron/backend/project.cjs");
const exporter = require("../desktop-electron/backend/export-game.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-verify-${tag}-`));
const glb = () => {
  const b = Buffer.alloc(12);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(12, 8);
  return b;
};

// Same layout as the compiled engine: physics and runtime files, profiler under engine/, Jolt in vendor/jolt.
function fakeEngine(overrides = {}) {
  const dir = join(tempDir("engine"), "engine");
  const files = {
    "render/renderer.js": "export const a = 1;\n",
    "render/camera.js": "export const a = 1;\n",
    "render/gl.js": "export const a = 1;\n",
    "render/ktx2.js": "export const a = 1;\n",
    "render/gltf.js": "export const a = 1;\n",
    "render/model.js": "export const a = 1;\n",
    "render/math.js": "export const a = 1;\n",
    "render/shadow.js": "export class DirectionalShadowMap {}\n",
    "render/demo.js": "export function lightViewProjection() { return null; }\n",
    "physics/world3d.js": 'import Jolt from "jolt-physics";\nexport async function createWorld3D() { return Jolt; }\n',
    "game/runtime/play-session.js": 'import { profiler } from "../../engine/profiler.js";\nexport const MAX_STEP_SECONDS = 0.05;\nexport class PlaySession {}\n',
    "engine/profiler.js": 'import { performance } from "node:perf_hooks";\nexport const profiler = { now: () => performance.now() };\n',
    "vendor/jolt/jolt-physics.js": "export default async function Jolt() { return {}; }\n",
    "vendor/jolt/jolt-physics.wasm": "wasm",
    // The WASM runtimes the export requires from the compiled engine (see export-game.cjs).
    "wasm/ozz.wasm": "wasm",
    "wasm/recast.wasm": "wasm",
    // The Basis Universal transcoder the KTX2 loader needs in the exported player.
    "wasm/basis/basis_transcoder.js": "wasm",
    "wasm/basis/basis_transcoder.wasm": "wasm",
    // Files the exporter follows from the player's imports (added to the engine after this fixture was written).
    "profiler.js": "export const profiler = {};\n",
    "core/input.js": "export const input = {};\n",
    "core/input-browser.js": "export const inputBrowser = {};\n",
    "render/quality.js": "export const PRESETS = {};\n",
    "render/quality-apply.js": "export function applyQuality() { return {}; }\n",
    // Ozz runtime modules imported by player.js for skinned animation in the exported player.
    "game/ozz/index.js": "export const OzzRuntime = {}; export const PlayAnimation = {};\n",
    "game/ozz/animation.js": "export class AnimationClip {} export class AnimationMixer {} export function sampleClip() {} export function blendPoses() {} export function buildSkinPalette() {};\n",
    "game/ozz/character-animator.js": "export class CharacterAnimator {};\n",
    "game/ozz/script-runtime.js": "export const scriptRuntime = {};\n",
    "game/ozz/animation-state-machine.js": "export class AnimationStateMachine {};\n",
    "game/ozz/ik.js": "export function solveTwoBoneIK() {};\n",
    "game/ozz/script-sandbox-protocol.js": "export const scriptSandboxProtocol = {};\n",
    "game/ozz/joint-map.js": "export const jointMap = {};\n",
    "game/ozz/ozz.js": "export const ozz = {};\n",
    "game/ozz/play-animation.js": "export class PlayAnimation {};\n",
    "game/ozz/playback.js": "export class Playback {};\n",
    "game/ozz/retarget.js": "export function buildRetargetMap() {};\n",
    "game/ozz/skeleton-archive.js": "export function skeletonArchive() {};\n",
    // Particle runtime module imported by player.js
    "game/runtime/particles.js": "export interface Particle { position:[number,number,number]; velocity:[number,number,number]; age:number; lifetime:number; size:number; }\nexport interface ParticleEmitterOptions { rate:number; lifetime:[number,number]; speed:[number,number]; gravity?:[number,number,number]; maxParticles?:number; seed?:number; }\nexport class ParticleEmitter { constructor(opts) {} burst() {} update() {} clear() {} get particles() { return []; } }\n",
    // Gameplay modules imported by character-animator.js
    "game/gameplay/locomotion-states.js": "export class LocomotionMachine {};\n",
    "game/gameplay/character-controller.js": "export class CharacterController {};\n",
    // Core modules required by the export (world memory manager and origin rebasing)
    "core/world-memory-manager.js": "export const worldMemory = { registerResource() {}, releaseRef() {}, createScene() {}, loadScene() {}, unloadScene() {}, registerStandalone() {}, addRef() {}, releaseRef() {}, diagnostics() {}, checkLeaks() {}, disposeAll() {} };\n",
    "core/origin-rebasing.js": "export class OriginRebaser { constructor() { this.origin = [0, 0, 0]; this._rebaseCount = 0; } getOrigin() { return [...this.origin]; } setOrigin(origin) { this.origin = [...origin]; } rebase(newOrigin) { this.origin = [...newOrigin]; this._rebaseCount++; for (const listener of this.listeners) { listener(this.origin); } } onRebaseEvent(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); } worldToLocal(world) { return [world[0] - this.origin[0], world[1] - this.origin[1], world[2] - this.origin[2]]; } localToWorld(local) { return [local[0] + this.origin[0], local[1] + this.origin[1], local[2] + this.origin[2]]; } rebasePosition(worldPos) { return this.worldToLocal(worldPos); } get rebaseCount() { return this._rebaseCount; } serialize() { return { origin: [...this.origin], rebaseCount: this._rebaseCount }; } deserialize(data) { this.origin = [...data.origin]; if (data.rebaseCount !== undefined) { this._rebaseCount = data.rebaseCount; } } }\nexport const originRebaser = new OriginRebaser();\n",
    ...overrides,
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

function gameProject() {
  const root = join(tempDir("game"), "game");
  project.createProject(root, "Verify Game");
  const src = tempDir("src");
  writeFileSync(join(src, "hero.glb"), glb());
  project.importAsset(root, join(src, "hero.glb"));
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  project.saveScene(root, "scenes/main.scene.json", {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Hero", parent: null, transform, mesh: "assets/hero.glb" }],
  });
  return root;
}

const playerDir = join(electronDir, "player");
const exportTo = (root, engineDir, tag = "out") => {
  const out = join(tempDir(tag), "build");
  return { out, result: exporter.exportGame({ projectRoot: root, dest: out, engineDir, playerDir }) };
};

test("a clean export verifies, with the physics runtime and the Jolt WASM build inside", () => {
  const { out, result } = exportTo(gameProject(), fakeEngine());
  const check = exporter.verifyExport(out);
  assert.deepEqual(check.problems, []);
  assert.equal(check.ok, true);
  assert.equal(result.verified, check.files);
  assert.ok(existsSync(join(out, "engine/vendor/jolt/jolt-physics.wasm")), "the WASM file must be copied");
  assert.ok(existsSync(join(out, "engine/engine/profiler.js")), "play-session reaches profiler through ../../engine");
});

test("the browser build has no Node-only imports and maps jolt-physics in the page", () => {
  const { out } = exportTo(gameProject(), fakeEngine());
  const profiler = readFileSync(join(out, "engine/engine/profiler.js"), "utf8");
  assert.doesNotMatch(profiler, /node:/);
  const html = readFileSync(join(out, "index.html"), "utf8");
  assert.match(html, /<script type="importmap">/);
  assert.match(html, /"jolt-physics":"\.\/engine\/vendor\/jolt\/jolt-physics\.js"/);
});

test("verification catches a changed file by its checksum", () => {
  const { out } = exportTo(gameProject(), fakeEngine());
  writeFileSync(join(out, "player.js"), "// tampered\n");
  const check = exporter.verifyExport(out);
  assert.equal(check.ok, false);
  assert.ok(check.problems.some((p) => /player\.js does not match its checksum/.test(p)));
});

test("verification catches an extra file that is not in the manifest", () => {
  const { out } = exportTo(gameProject(), fakeEngine());
  writeFileSync(join(out, "stray.txt"), "x");
  const check = exporter.verifyExport(out);
  assert.ok(check.problems.some((p) => /stray\.txt is in the folder but not in the manifest/.test(p)));
});

test("verification catches a scene asset that is gone from the folder", () => {
  const { out } = exportTo(gameProject(), fakeEngine());
  rmSync(join(out, "assets", "hero.glb"));
  const check = exporter.verifyExport(out);
  assert.ok(check.problems.some((p) => /hero\.glb/.test(p)));
});

test("an engine file that imports something missing is refused before any folder is written", () => {
  const engine = fakeEngine({ "physics/world3d.js": 'import { x } from "./not-there.js";\nexport {};\n' });
  const out = join(tempDir("bad-import"), "build");
  assert.throws(
    () => exporter.exportGame({ projectRoot: gameProject(), dest: out, engineDir: engine, playerDir }),
    /not-there\.js/
  );
  assert.equal(existsSync(out), false);
});

test("a bare import the export cannot map is refused", () => {
  const engine = fakeEngine({ "physics/world3d.js": 'import x from "some-unknown-package";\nexport {};\n' });
  const out = join(tempDir("bare"), "build");
  assert.throws(
    () => exporter.exportGame({ projectRoot: gameProject(), dest: out, engineDir: engine, playerDir }),
    /some-unknown-package/
  );
  assert.equal(existsSync(out), false);
});

test("export needs the Jolt build, and says how to get it", () => {
  const engine = fakeEngine();
  rmSync(join(engine, "vendor", "jolt", "jolt-physics.js"));
  const out = join(tempDir("nojolt"), "build");
  assert.throws(
    () => exporter.exportGame({ projectRoot: gameProject(), dest: out, engineDir: engine, playerDir }),
    /jolt-physics\.js is missing[\s\S]*npm run desktop:ui/
  );
  assert.equal(existsSync(out), false);
});

test("export needs the WASM runtimes, and says how to get them", () => {
  const engine = fakeEngine();
  rmSync(join(engine, "wasm", "ozz.wasm"));
  const out = join(tempDir("nowasm"), "build");
  assert.throws(
    () => exporter.exportGame({ projectRoot: gameProject(), dest: out, engineDir: engine, playerDir }),
    /ozz\.wasm missing[\s\S]*npm run desktop:ui/
  );
  assert.equal(existsSync(out), false);
});

test("a player page that already has an import map is refused rather than doubled", () => {
  const badPlayer = tempDir("player");
  writeFileSync(join(badPlayer, "index.html"), '<script type="importmap">{}</script><script type="module" src="player.js"></script>');
  writeFileSync(join(badPlayer, "player.js"), "export {};\n");
  writeFileSync(join(badPlayer, "controls.js"), "export {};\n");
  writeFileSync(join(badPlayer, "runtime.js"), "export {};\n");
  writeFileSync(join(badPlayer, "terrain.js"), "export {};\n");
  writeFileSync(join(badPlayer, "gameplay-state.js"), "export {};\n");
  writeFileSync(join(badPlayer, "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const out = join(tempDir("twomaps"), "build");
  assert.throws(
    () => exporter.exportGame({ projectRoot: gameProject(), dest: out, engineDir: fakeEngine(), playerDir: badPlayer }),
    /already has an import map/
  );
  assert.equal(existsSync(out), false);
});

test("the engine closure lists every file reached and nothing else", () => {
  const closure = exporter.engineClosure(fakeEngine(), [...exporter.REQUIRED_ENGINE_FILES, "vendor/jolt/jolt-physics.js"]);
  assert.deepEqual(closure.problems, []);
  assert.ok(closure.files.has("engine/profiler.js"));
  assert.ok(!closure.files.has("vendor/gl-matrix/index.js"));
});

test("manifest paths always use forward slashes, so the same folder verifies on Windows and elsewhere", () => {
  const { out } = exportTo(gameProject(), fakeEngine());
  const manifest = JSON.parse(readFileSync(join(out, exporter.MANIFEST_FILE), "utf8"));
  assert.ok(manifest.files.length > 5);
  for (const f of manifest.files) {
    assert.doesNotMatch(f.path, /\\/, `${f.path} has a backslash`);
    assert.equal(existsSync(join(out, ...f.path.split("/"))), true, `${f.path} resolves on this platform`);
  }
});

test("the checksum message says which hash differs and how big the file is", () => {
  const { out } = exportTo(gameProject(), fakeEngine());
  writeFileSync(join(out, "player.js"), "// changed\n");
  const check = exporter.verifyExport(out);
  const msg = check.problems.find((p) => /player\.js does not match/.test(p));
  assert.ok(msg, "the mismatch is reported");
  assert.match(msg, /manifest [0-9a-f]{12}…, file [0-9a-f]{12}…, \d+ bytes/);
});

test("a file that is both imported and copied (the Jolt entry) appears once in the manifest", () => {
  const { out, result } = exportTo(gameProject(), fakeEngine());
  // The Jolt entry is in both the import closure and the Jolt copy; it must appear exactly once in the manifest.
  const manifest = JSON.parse(readFileSync(join(out, exporter.MANIFEST_FILE), "utf8"));
  const jolt = manifest.files.filter((f) => f.path === "engine/vendor/jolt/jolt-physics.js");
  assert.equal(jolt.length, 1);
  assert.deepEqual(result.verified, exporter.verifyExport(out).files);
});
