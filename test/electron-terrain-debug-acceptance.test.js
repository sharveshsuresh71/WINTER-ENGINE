// Terrain (seeded, editable, persistent), debugging panel (timings, problems, memory, crash reports,
// heap trend), and the backend acceptance run. The acceptance run writes its evidence to
// evidence/electron-acceptance-node.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const project = require("../desktop-electron/backend/project.cjs");
const terrain = require("../desktop-electron/backend/terrain.cjs");
const { createDebugPanel, heapTrend } = require("../desktop-electron/backend/debug-panel.cjs");
const { createDiagnostics, createResourceTracker } = require("../desktop-electron/backend/diagnostics.cjs");
const { runAcceptance } = require("../desktop-electron/backend/acceptance.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-tda-${tag}-`));
const def = { size: [20, 20], resolution: 16, height: 4, seed: 3 };

// ---- Task 12: terrain ----

test("the same seed gives the same terrain, and a different seed gives a different one", () => {
  const a = terrain.buildTerrain(def);
  const b = terrain.buildTerrain(def);
  assert.deepEqual(Array.from(a.heights), Array.from(b.heights));
  const c = terrain.buildTerrain({ ...def, seed: 4 });
  assert.notDeepEqual(Array.from(a.heights), Array.from(c.heights));
  assert.ok(a.heights.every((h) => h >= 0 && h <= def.height));
});

test("a raise edit changes heights near the brush and nowhere else", () => {
  const base = terrain.buildTerrain(def);
  const edited = terrain.buildTerrain({ ...def, edits: [{ type: "raise", x: 10, z: 10, radius: 3, amount: 1.5 }] });
  let changed = 0, far = 0;
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
    const k = j * 16 + i;
    const d = Math.hypot(i / 15 * 20 - 10, j / 15 * 20 - 10);
    if (edited.heights[k] !== base.heights[k]) changed++;
    if (d > 3 && edited.heights[k] !== base.heights[k]) far++;
  }
  assert.ok(changed > 0);
  assert.equal(far, 0, "nothing outside the brush changes");
});

test("paint sets the material inside the brush", () => {
  const t = terrain.buildTerrain({ ...def, edits: [{ type: "paint", x: 10, z: 10, radius: 4, material: 2 }] });
  assert.ok(t.materials.some((m) => m === 2));
  assert.ok(t.materials.every((m) => m === 0 || m === 2));
});

test("edits are kept in the scene and give the same terrain after save and load", () => {
  const root = join(tempDir("terrain"), "game");
  project.createProject(root, "Terrain Game");
  let scene = terrain.addTerrain({ formatVersion: 1, name: "S", nextId: 1, entities: [] }, "Hill", def);
  scene = terrain.addEdit(scene, 1, { type: "smooth", x: 5, z: 5, radius: 4 });
  scene = terrain.addEdit(scene, 1, { type: "flatten", x: 15, z: 15, radius: 3, amount: 1 });
  project.saveScene(root, "scenes/t.scene.json", scene);
  const back = project.loadScene(root, "scenes/t.scene.json");
  assert.equal(back.entities[0].terrain.edits.length, 2);
  assert.deepEqual(Array.from(terrain.buildTerrain(back.entities[0].terrain).heights), Array.from(terrain.buildTerrain(scene.entities[0].terrain).heights));
});

test("bad terrain values are refused with the reason", () => {
  assert.throws(() => terrain.checkDef({ ...def, resolution: 1 }), /resolution/);
  assert.throws(() => terrain.checkDef({ ...def, size: [0, 5] }), /size/);
  let scene = terrain.addTerrain({ formatVersion: 1, name: "S", nextId: 1, entities: [] }, "Hill", def);
  assert.throws(() => terrain.addEdit(scene, 1, { type: "dig", x: 1, z: 1, radius: 1 }), /edit type/);
  assert.throws(() => terrain.addEdit(scene, 1, { type: "raise", x: 99, z: 1, radius: 1, amount: 1 }), /inside the terrain/);
  assert.throws(() => terrain.addEdit(scene, 1, { type: "paint", x: 1, z: 1, radius: 1, material: 9 }), /material/);
  assert.throws(() => terrain.addEdit(scene, 1, { type: "raise", x: 1, z: 1, radius: 1, amount: 100 }), /amount/);
  assert.throws(() => terrain.addEdit(scene, 42, { type: "raise", x: 1, z: 1, radius: 1, amount: 1 }), /not terrain/);
});

test("a terrain is built through the command table", () => {
  const root = join(tempDir("tcmd"), "game");
  project.createProject(root, "Terrain Cmd");
  project.saveScene(root, "scenes/main.scene.json", { formatVersion: 1, name: "M", nextId: 1, entities: [] });
  const invoke = createInvoker({ settingsPath: join(tempDir("ts"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  invoke("terrain_add", { path: root, scene: "scenes/main.scene.json", name: "Hill", definition: def });
  const built = invoke("terrain_build", { path: root, scene: "scenes/main.scene.json", entity: 1 });
  assert.equal(built.resolution, 16);
  assert.equal(built.heights.length, 256);
});

// ---- Task 13: debugging panel ----

test("the debugging panel reports errors, warnings, timings, memory and open resources", () => {
  const logDir = join(tempDir("dbg"), "logs");
  const diag = createDiagnostics({ logDir });
  const tracker = createResourceTracker();
  const panel = createDebugPanel({ diagnostics: diag, tracker, logDir });
  diag.warn("texture is large");
  diag.crash(new Error("boom"), "render");
  panel.record("load scene", 12);
  panel.record("load scene", 30);
  const release = tracker.open("play-session");
  const snap = panel.snapshot();
  assert.equal(snap.errors, 1);
  assert.equal(snap.warnings, 1);
  assert.equal(snap.timings[0].label, "load scene");
  assert.equal(snap.timings[0].maxMs, 30);
  assert.equal(snap.timings[0].meanMs, 21);
  assert.equal(snap.openResources["play-session"], 1);
  assert.ok(snap.memory.heapUsedMB > 0);
  release();
});

test("an operation is measured for sync and async functions", async () => {
  const panel = createDebugPanel({ diagnostics: createDiagnostics({ logDir: join(tempDir("m"), "l") }) });
  assert.equal(panel.measure("sync", () => 7), 7);
  assert.equal(await panel.measure("async", async () => { await new Promise((r) => setTimeout(r, 5)); return 9; }), 9);
  const labels = panel.snapshot().timings.map((t) => t.label).sort();
  assert.deepEqual(labels, ["async", "sync"]);
});

test("a crash report is written with the error, its stack and the snapshot at that time", () => {
  const logDir = join(tempDir("crash"), "logs");
  const panel = createDebugPanel({ diagnostics: createDiagnostics({ logDir }), logDir });
  const file = panel.writeCrashReport(new Error("render lost"), "renderer");
  const report = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(report.message, "render lost");
  assert.equal(report.context, "renderer");
  assert.match(report.stack, /render lost/);
  assert.ok(report.snapshot.generatedAt);
});

test("a steady heap rise is flagged, and a flat heap is not", () => {
  const rising = [1e6, 1.2e6, 1.4e6, 1.6e6, 1.8e6, 2.0e6];
  const flat = [1e6, 1.0e6, 1.01e6, 0.99e6, 1.0e6, 1.0e6];
  assert.equal(heapTrend(rising).suspect, true);
  assert.equal(heapTrend(flat).suspect, false);
  assert.throws(() => heapTrend([1, 2]), /at least 5/);
});

test("the debugging panel is reachable through the command table", () => {
  const logDir = join(tempDir("cmd-dbg"), "logs");
  const diagnostics = createDiagnostics({ logDir });
  const invoke = createInvoker({ settingsPath: join(tempDir("cd"), "s.json"), secrets: { save() {}, load: () => null, has: () => false }, diagnostics, logDir });
  invoke("diagnostics_timing", { label: "frame", ms: 16 });
  assert.equal(invoke("diagnostics_snapshot").timings[0].label, "frame");
  assert.ok(existsSync(invoke("crash_report_write", { message: "test crash", context: "ui" })));
});

// ---- Task 14: acceptance run ----

test("the backend acceptance run passes every automated step and records the evidence", () => {
  const work = tempDir("accept");
  const engine = join(tempDir("accept-engine"), "engine");
  // The engine folder layout the export needs (see electron-export-verify.test.js).
  const files = {
    "render/renderer.js": "export const a = 1;\n", "render/camera.js": "export const a = 1;\n", "render/gl.js": "export const a = 1;\n",
    "render/gltf.js": "export const a = 1;\n", "render/model.js": "export const a = 1;\n", "render/math.js": "export const a = 1;\n",
    "render/shadow.js": "export class DirectionalShadowMap {}\n", "render/demo.js": "export function lightViewProjection() { return null; }\n",
    "render/ktx2.js": "export const a = 1;\n",
    "physics/world3d.js": 'import Jolt from "jolt-physics";\nexport async function createWorld3D() { return Jolt; }\n',
    "game/runtime/play-session.js": 'import { profiler } from "../../engine/profiler.js";\nexport const MAX_STEP_SECONDS = 0.05;\nexport class PlaySession {}\n',
    "engine/profiler.js": "export const profiler = {};\n",
    "profiler.js": "export const profiler = {};\n",
    "core/input.js": "export const input = {};\n",
    "core/input-browser.js": "export const inputBrowser = {};\n",
    "render/quality.js": "export const PRESETS = {};\n",
    "render/quality-apply.js": "export function applyQuality() { return {}; }\n",
    "vendor/jolt/jolt-physics.js": "export default async function Jolt() { return {}; }\n",
    "vendor/jolt/jolt-physics.wasm": "wasm",
    // The WASM runtimes the export requires from the compiled engine (see export-game.cjs).
    "wasm/ozz.wasm": "wasm",
    "wasm/recast.wasm": "wasm",
    // The Basis Universal transcoder the KTX2 loader needs in the exported player.
    "wasm/basis/basis_transcoder.js": "wasm",
    "wasm/basis/basis_transcoder.wasm": "wasm",
    // Ozz runtime modules imported by player.js (added for skinned animation support in export)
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
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(engine, f)), { recursive: true });
    writeFileSync(join(engine, f), text);
  }
  const player = resolve(repo, "desktop-electron", "player");
  const report = runAcceptance({ workDir: work, engineDir: engine, playerDir: player });
  const failed = report.steps.filter((s) => !s.ok);
  assert.deepEqual(failed, [], `failed steps: ${JSON.stringify(failed)}`);
  assert.equal(report.automatedPassed, true);
  assert.equal(report.complete, false, "the run does not claim the browser or Windows steps");
  assert.equal(report.notRun.length, 3);
  const evidenceDir = join(repo, "evidence");
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, "electron-acceptance-node.json"), JSON.stringify(report, null, 2));
});
