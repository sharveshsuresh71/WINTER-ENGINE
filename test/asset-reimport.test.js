// Asset reimport and change propagation, end to end on the backend with real files: the hash
// recorded at import time detects a changed, new or deleted source file, a reimport never destroys
// the previously working asset, the change is propagated into every scene that references the
// asset, and an already-exported game's copy is refreshed from the export's own hash manifest.
// No mocks: real temp projects, real bytes on disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const project = require("../desktop-electron/backend/project.cjs");
const workflow = require("../desktop-electron/backend/asset-workflow.cjs");
const exporter = require("../desktop-electron/backend/export-game.cjs");
const { createInvoker, PATH_ARGS } = require("../desktop-electron/backend/commands.cjs");

const SCENE = "scenes/main.scene.json";
const LEVEL = "scenes/level.scene.json";
const QUIET = "scenes/quiet.scene.json";
const PLAYER_DIR = resolve(here, "..", "desktop-electron", "player");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-reimport-${tag}-`));

// A valid GLB whose body carries `tag`: the header declares the real length, so the import checks
// pass while two versions of the file have different content hashes.
const glb = (tag = "") => {
  const body = Buffer.from(tag, "ascii");
  const b = Buffer.alloc(12 + body.length);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(b.length, 8);
  body.copy(b, 12);
  return b;
};
// A real PNG signature plus a tag: the header check passes, the hash changes with the tag.
const png = (tag = "") => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag, "ascii")]);

const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
const heroScene = (mesh = "assets/hero.glb") => ({
  formatVersion: 1, name: "Main", nextId: 2,
  entities: [{ id: 1, name: "Hero", parent: null, transform, mesh }],
});

// A fake engine folder with the files the export requires (same fixture the export tests use).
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
  return dir;
}

function newProject(tag) {
  const root = join(tempDir(tag), "game");
  project.createProject(root, "Reimport Game");
  return root;
}

// Imports `bytes` as `name` and returns the source file path, the file a user would edit.
function importSource(root, name, bytes) {
  const src = join(tempDir("src"), name);
  writeFileSync(src, bytes);
  project.importAsset(root, src);
  return src;
}

test("an import records the source hash in the project manifest, and an untouched file scans as unchanged", () => {
  const root = newProject("record");
  const src = importSource(root, "hero.glb", glb("v1"));

  const record = project.assetRecords(root)["assets/hero.glb"];
  assert.equal(record.sha256, sha(glb("v1")));
  assert.equal(record.bytes, glb("v1").length);
  assert.equal(record.source, resolve(src));
  assert.equal(record.version, 1);

  const scan = workflow.scanAssets(root);
  assert.deepEqual(scan.changed, []);
  assert.deepEqual(scan.new, []);
  assert.deepEqual(scan.missing, []);
  assert.deepEqual(scan.unchanged, ["assets/hero.glb"]);
});

test("a changed source file is detected and reimported, and the project copy carries the new bytes", () => {
  const root = newProject("changed");
  const src = importSource(root, "hero.glb", glb("v1"));
  writeFileSync(src, glb("v2"));

  const scan = workflow.scanAssets(root);
  assert.equal(scan.changed.length, 1);
  assert.equal(scan.changed[0].path, "assets/hero.glb");
  assert.equal(scan.changed[0].sourceSha256, sha(glb("v2")));
  assert.equal(scan.changed[0].importedSha256, sha(glb("v1")));

  const res = workflow.reimportAssets(root);
  assert.deepEqual(res.failed, []);
  assert.equal(res.reimported.length, 1);
  assert.equal(res.reimported[0].sha256, sha(glb("v2")));
  assert.deepEqual(project.readAsset(root, "assets/hero.glb"), glb("v2"));
  const record = project.assetRecords(root)["assets/hero.glb"];
  assert.equal(record.sha256, sha(glb("v2")));
  assert.equal(record.version, 2, "the content version bumps on reimport");

  // The second scan is quiet: the recorded hash now matches the file on disk.
  assert.deepEqual(workflow.scanAssets(root).changed, []);
});

test("a file that appears in assets/ without a record is reported as new and adopted", () => {
  const root = newProject("new");
  mkdirSync(join(root, "assets", "textures"), { recursive: true });
  writeFileSync(join(root, "assets", "textures", "dot.png"), png("hand"));

  const scan = workflow.scanAssets(root);
  assert.deepEqual(scan.new.map((n) => n.path), ["assets/textures/dot.png"]);

  const res = workflow.reimportAssets(root);
  assert.deepEqual(res.failed, []);
  assert.equal(res.adopted.length, 1);
  assert.equal(project.assetRecords(root)["assets/textures/dot.png"].sha256, sha(png("hand")));
  assert.deepEqual(workflow.scanAssets(root).new, [], "adopted assets are no longer new");
});

test("a deleted source file is reported, and the working asset is left alone", () => {
  const root = newProject("deleted");
  const src = importSource(root, "hero.glb", glb("v1"));
  rmSync(src);

  const scan = workflow.scanAssets(root);
  assert.deepEqual(
    scan.missing.map((m) => ({ path: m.path, reason: m.reason })),
    [{ path: "assets/hero.glb", reason: "source-missing" }]
  );
  assert.deepEqual(scan.unchanged, ["assets/hero.glb"], "the project copy is still the working one");

  const res = workflow.reimportAssets(root);
  assert.equal(res.reimported.length, 0);
  assert.equal(res.failed.length, 1);
  assert.match(res.failed[0].error, /does not exist/);
  assert.deepEqual(project.readAsset(root, "assets/hero.glb"), glb("v1"));
});

test("a failed reimport leaves the previously working asset intact and reports a readable error", () => {
  const root = newProject("failed");
  const src = importSource(root, "hero.glb", glb("v1"));
  writeFileSync(src, "this is not a model at all");

  const res = workflow.reimportAssets(root, "assets/hero.glb");
  assert.equal(res.reimported.length, 0);
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].path, "assets/hero.glb");
  assert.match(res.failed[0].error, /bad magic/);
  assert.doesNotMatch(res.failed[0].error, /ENOENT/);

  // The old bytes, the old recorded hash and the old version are all still there.
  assert.deepEqual(project.readAsset(root, "assets/hero.glb"), glb("v1"));
  const record = project.assetRecords(root)["assets/hero.glb"];
  assert.equal(record.sha256, sha(glb("v1")));
  assert.equal(record.version, 1);
  // The change is still detected, so nothing is lost by the failure.
  assert.equal(workflow.scanAssets(root).changed.length, 1);

  // A source whose file name does not match the asset is refused the same way.
  const wrong = join(tempDir("wrong"), "other.glb");
  writeFileSync(wrong, glb("v1"));
  const res2 = workflow.reimportAssets(root, "assets/hero.glb", wrong);
  assert.equal(res2.failed.length, 1);
  assert.match(res2.failed[0].error, /does not match asset/);
  assert.deepEqual(project.readAsset(root, "assets/hero.glb"), glb("v1"));
});

test("a reimport propagates to every scene that references the asset, and to no other scene", () => {
  const root = newProject("propagate");
  const src = importSource(root, "hero.glb", glb("v1"));
  project.saveScene(root, SCENE, heroScene());
  project.saveScene(root, LEVEL, heroScene());
  project.saveScene(root, QUIET, { formatVersion: 1, name: "Quiet", nextId: 1, entities: [] });
  const quietBefore = readFileSync(join(root, QUIET));

  writeFileSync(src, glb("v2"));
  const res = workflow.reimportAssets(root);
  assert.deepEqual(res.failed, []);
  assert.deepEqual(res.sceneErrors, []);
  assert.deepEqual(res.scenes, [SCENE, LEVEL].sort());

  for (const scenePath of [SCENE, LEVEL]) {
    const scene = project.loadScene(root, scenePath);
    project.validateScene(scene);
    assert.equal(scene.assetVersions["assets/hero.glb"], sha(glb("v2")), `${scenePath} is bound to the new content`);
  }
  assert.deepEqual(readFileSync(join(root, QUIET)), quietBefore, "a scene that does not reference the asset is not rewritten");

  // A second reimport of the same content rewrites nothing: the scenes are already bound.
  const again = workflow.reimportAssets(root, "assets/hero.glb");
  assert.deepEqual(again.failed, []);
  assert.deepEqual(again.scenes, []);
});

test("an exported game's copy of a changed asset is refreshed, and nothing is touched when nothing changed", () => {
  const root = newProject("refresh");
  const src = importSource(root, "hero.glb", glb("v1"));
  project.saveScene(root, SCENE, heroScene());
  const out = join(tempDir("out"), "game-build");
  exporter.exportGame({ projectRoot: root, dest: out, engineDir: fakeEngine(), playerDir: PLAYER_DIR });
  assert.deepEqual(readFileSync(join(out, "assets/hero.glb")), glb("v1"));

  // Nothing changed: the refresh copies nothing and does not even rewrite the export manifest.
  const manifestBefore = readFileSync(join(out, "export-manifest.json"), "utf8");
  const idle = exporter.refreshExport({ projectRoot: root, dest: out });
  assert.equal(idle.changed, false);
  assert.deepEqual(idle.copied, []);
  assert.equal(readFileSync(join(out, "export-manifest.json"), "utf8"), manifestBefore);

  // Change the source, reimport (which also rebinds the scene), then refresh the export.
  writeFileSync(src, glb("v2"));
  const res = workflow.reimportAssets(root);
  assert.deepEqual(res.failed, []);
  const fresh = exporter.refreshExport({ projectRoot: root, dest: out });
  assert.equal(fresh.changed, true);
  assert.deepEqual(fresh.copied, ["assets/hero.glb", "scenes/main.scene.json"]);
  assert.deepEqual(readFileSync(join(out, "assets/hero.glb")), glb("v2"));
  const exportedScene = JSON.parse(readFileSync(join(out, "scenes/main.scene.json"), "utf8"));
  assert.equal(exportedScene.assetVersions["assets/hero.glb"], sha(glb("v2")), "the exported scene carries the new binding");
  assert.equal(fresh.verified, true, fresh.problems.join("\n"));
  assert.equal(exporter.verifyExport(out).ok, true);

  // The export manifest now records the refreshed hashes.
  const manifest = JSON.parse(readFileSync(join(out, "export-manifest.json"), "utf8"));
  const entry = manifest.files.find((f) => f.path === "assets/hero.glb");
  assert.equal(entry.sha256, sha(glb("v2")));
  assert.equal(entry.bytes, glb("v2").length);

  // A project file that disappears is reported without deleting the copy the export runs from.
  rmSync(join(root, "assets", "hero.glb"));
  const gone = exporter.refreshExport({ projectRoot: root, dest: out });
  assert.equal(gone.changed, false);
  assert.deepEqual(gone.missing, ["assets/hero.glb"]);
  assert.deepEqual(readFileSync(join(out, "assets/hero.glb")), glb("v2"));

  // A folder that was never exported says so, instead of failing on a missing manifest.
  assert.throws(
    () => exporter.refreshExport({ projectRoot: root, dest: join(tempDir("noexport"), "x") }),
    /not an exported game/
  );
});

test("the scan, reimport and refresh commands are registered in the command table", () => {
  for (const cmd of ["asset_scan", "asset_reimport", "export_refresh"]) {
    assert.ok(PATH_ARGS[cmd], `${cmd} must declare its path arguments in PATH_ARGS`);
  }
  const invoke = createInvoker({
    settingsPath: join(tempDir("cmd"), "s.json"),
    secrets: { save() {}, load: () => null, has: () => false },
  });
  const root = newProject("cmd");
  const src = importSource(root, "hero.glb", glb("v1"));
  project.saveScene(root, SCENE, heroScene());
  const out = join(tempDir("cmd-out"), "game-build");
  exporter.exportGame({ projectRoot: root, dest: out, engineDir: fakeEngine(), playerDir: PLAYER_DIR });

  assert.throws(() => invoke("asset_scan", {}), /path must be a path/);
  assert.deepEqual(invoke("asset_scan", { path: root }).changed, []);

  writeFileSync(src, glb("v2"));
  assert.equal(invoke("asset_scan", { path: root }).changed.length, 1);

  const res = invoke("asset_reimport", { path: root });
  assert.deepEqual(res.failed, []);
  assert.equal(res.reimported.length, 1);
  assert.throws(() => invoke("asset_reimport", { path: root, source: src }), /pass asset as well/);

  const refreshed = invoke("export_refresh", { path: root, dest: out });
  assert.equal(refreshed.changed, true);
  assert.deepEqual(readFileSync(join(out, "assets/hero.glb")), glb("v2"));
  assert.throws(() => invoke("export_refresh", { path: root }), /dest must be a path/);
  assert.throws(() => invoke("nope", {}), /unknown command nope/);
});
