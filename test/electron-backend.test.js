// Tests for the Electron desktop backend (desktop-electron/backend). Plain Node, no Electron needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const { invoke } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-electron-${tag}-`));
const entity = (id, parent = null, extra = {}) => ({
  id,
  name: `e${id}`,
  parent,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  ...extra,
});
const scene = (entities, nextId = 100) => ({ formatVersion: 1, name: "s", nextId, entities });
const fresh = (tag) => {
  const root = join(tempDir(tag), "game");
  project.createProject(root, "Demo");
  return root;
};

test("create then open reads the same manifest, and the default scene loads", () => {
  const root = fresh("create");
  const m = project.openProject(root);
  assert.equal(m.name, "Demo");
  assert.equal(m.defaultScene, "scenes/main.scene.json");
  assert.deepEqual(project.loadScene(root, m.defaultScene).entities, []);
});

test("create refuses a folder that is not empty and an existing project", () => {
  const root = join(tempDir("nonempty"), "game");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "x.txt"), "x");
  assert.throws(() => project.createProject(root, "Demo"), /not empty/);
  const other = fresh("exists");
  assert.throws(() => project.createProject(other, "Again"), /already exists/);
});

test("scene save then load round-trips the entities", () => {
  const root = fresh("roundtrip");
  const s = scene([entity(1), entity(2, 1)], 3);
  project.saveScene(root, "scenes/main.scene.json", s);
  assert.deepEqual(project.loadScene(root, "scenes/main.scene.json"), s);
});

test("a bad scene is refused and the file on disk is left as it was", () => {
  const root = fresh("refuse");
  const before = readFileSync(join(root, "scenes/main.scene.json"), "utf8");
  const bad = scene([entity(1, null, { body: { motion: "static", shape: "box", halfExtents: [1, 1, 1] } }), entity(2, 1, { body: { motion: "static", shape: "box", halfExtents: [1, 1, 1] } })], 3);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", bad), /root of the hierarchy/);
  assert.equal(readFileSync(join(root, "scenes/main.scene.json"), "utf8"), before);
});

test("validation rules match the Rust checks: duplicates, cycles, missing parents, bad ranges", () => {
  assert.throws(() => project.validateScene(scene([entity(1), entity(1)])), /duplicate entity id/);
  assert.throws(() => project.validateScene(scene([entity(1, 2), entity(2, 1)], 3)), /parent cycle/);
  assert.throws(() => project.validateScene(scene([entity(1, 9)], 3)), /missing parent/);
  const enemy = { speed: 2, detectRange: 5, loseRange: 4, attackRange: 1, attackCooldown: 1, damage: 1, patrolRadius: 3 };
  assert.throws(() => project.validateScene(scene([entity(1, null, { enemy })], 3)), /attackRange < detectRange < loseRange/);
  assert.throws(() => project.validateScene({ formatVersion: 2, name: "s", nextId: 1, entities: [] }), /not supported/);
});

test("physics rules: body shape sizes, character speeds, body and character cannot share an entity", () => {
  assert.throws(() => project.validateScene(scene([entity(1, null, { body: { motion: "static", shape: "sphere", radius: 0 } })], 3)), /positive radius/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 0, jumpSpeed: 6 } })], 3)), /moveSpeed/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { body: { motion: "static", shape: "sphere", radius: 1 }, character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 } })], 3)), /both a body and a character/);
  project.validateScene(scene([entity(1, null, { character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 } })], 3));
});

test("unsafe paths are refused: absolute, parent traversal, empty; names like ..notes are allowed", () => {
  assert.throws(() => project.safeRelative("/etc/passwd"), { kind: "unsafePath" });
  assert.throws(() => project.safeRelative("C:/x.glb"), { kind: "unsafePath" });
  assert.throws(() => project.safeRelative("a/../b"), { kind: "unsafePath" });
  assert.throws(() => project.safeRelative(""), { kind: "unsafePath" });
  assert.equal(project.safeRelative("..notes/readme.md"), "..notes/readme.md");
});

test("symlink escape on write is refused", (t) => {
  const root = fresh("symlink");
  const outside = tempDir("outside");
  try {
    symlinkSync(outside, join(root, "link"), "dir");
  } catch (e) {
    if (e.code === "EPERM" || e.code === "EACCES") return t.skip("symlinks need Developer Mode or admin rights on this Windows install");
    throw e;
  }
  assert.throws(() => project.resolveInProject(root, "link/evil.txt"), /symlink/);
  assert.equal(existsSync(join(outside, "evil.txt")), false);
});

// A minimal valid GLB header: "glTF", version 2, total length.
const glb = () => {
  const b = Buffer.alloc(12);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(12, 8);
  return b;
};

test("asset import checks the file header, lists it, and reads back identical bytes", () => {
  const root = fresh("assets");
  const src = join(tempDir("src"), "hero.glb");
  writeFileSync(src, glb());
  assert.equal(project.importAsset(root, src), "assets/hero.glb");
  assert.deepEqual(project.listAssets(root), ["assets/hero.glb"]);
  assert.deepEqual(project.readAsset(root, "assets/hero.glb"), glb());
});

test("asset import rejects a fake GLB and a file that already exists", () => {
  const root = fresh("fake");
  const fake = join(tempDir("fake-src"), "fake.glb");
  writeFileSync(fake, "not a model at all");
  assert.throws(() => project.importAsset(root, fake), /bad magic/);
  const good = join(tempDir("good-src"), "hero.glb");
  writeFileSync(good, glb());
  project.importAsset(root, good);
  assert.throws(() => project.importAsset(root, good), /already exists/);
});

test("missing assets are reported for every reference in the scene", () => {
  const root = fresh("missing");
  const s = scene([entity(1, null, { mesh: "assets/gone.glb" })], 2);
  assert.deepEqual(project.missingAssets(root, s), ["assets/gone.glb"]);
});

test("editor documents save, list and load, and unknown kinds are refused", () => {
  const root = fresh("docs");
  const rel = project.saveDoc(root, "geometry", "Rock shape", { nodes: [1, 2] });
  assert.equal(rel, "editors/geometry/rock-shape.json");
  assert.deepEqual(project.listDocs(root, "geometry"), ["rock-shape"]);
  assert.deepEqual(JSON.parse(project.loadDoc(root, "geometry", "ROCK SHAPE")), { nodes: [1, 2] });
  assert.throws(() => project.saveDoc(root, "shaders", "x", {}), /unknown editor kind/);
  assert.throws(() => project.saveDoc(root, "geometry", "../escape", {}), /document name/);
});

test("commands map to the backend and unknown or AI commands fail with a clear message", () => {
  const root = fresh("commands");
  const m = invoke("project_open", { path: root });
  assert.equal(m.name, "Demo");
  assert.throws(() => invoke("nope", {}), /unknown command/);
  assert.throws(() => invoke("ai_chat", {}), /not available in the Electron build yet/);
});

test("terrain rules: size, resolution and height ranges match the Rust checks", () => {
  const terrain = (over) => ({ size: [100, 100], resolution: 64, height: 10, seed: 1, ...over });
  project.validateScene(scene([entity(1, null, { terrain: terrain({}) })], 3));
  assert.throws(() => project.validateScene(scene([entity(1, null, { terrain: terrain({ size: [0, 100] }) })], 3)), /size must be/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { terrain: terrain({ size: [10001, 10] }) })], 3)), /size must be/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { terrain: terrain({ resolution: 1 }) })], 3)), /resolution/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { terrain: terrain({ resolution: 257 }) })], 3)), /resolution/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { terrain: terrain({ height: 0 }) })], 3)), /height/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { terrain: terrain({ height: 1001 }) })], 3)), /height/);
});

test("animation rules: needs a mesh, and both files must be .ozz under assets/", () => {
  const anim = { skeleton: "assets/rig.ozz", clip: "assets/walk.ozz" };
  project.validateScene(scene([entity(1, null, { mesh: "assets/hero.glb", animation: anim })], 3));
  assert.throws(() => project.validateScene(scene([entity(1, null, { animation: anim })], 3)), /needs a mesh/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { mesh: "assets/hero.glb", animation: { skeleton: "rig.ozz", clip: "assets/walk.ozz" } })], 3)), /under assets/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { mesh: "assets/hero.glb", animation: { skeleton: "assets/rig.glb", clip: "assets/walk.ozz" } })], 3)), /\.ozz/);
  assert.throws(() => project.validateScene(scene([entity(1, null, { mesh: "assets/hero.glb", animation: { skeleton: "assets/../rig.ozz", clip: "assets/walk.ozz" } })], 3)), { kind: "unsafePath" });
});

test("OZZ import needs the real archive header; a wrong tag, truncation or missing lead byte is refused", () => {
  const root = fresh("ozz");
  const dir = tempDir("ozz-src");
  const skel = Buffer.concat([Buffer.from([1]), Buffer.from("ozz-skeleton\0", "ascii"), Buffer.from([2, 0])]);
  const clip = Buffer.concat([Buffer.from([1]), Buffer.from("ozz-animation\0", "ascii"), Buffer.from([7, 0])]);
  const ok = join(dir, "skel.ozz");
  writeFileSync(ok, skel);
  assert.equal(project.importAsset(root, ok), "assets/skel.ozz");
  const cdir = join(dir, "c.ozz");
  writeFileSync(cdir, clip);
  assert.equal(project.importAsset(root, cdir), "assets/c.ozz");
  const wrong = join(dir, "wrong.ozz");
  writeFileSync(wrong, Buffer.concat([Buffer.from([1]), Buffer.from("ozz-mesh\0", "ascii"), Buffer.from([2, 0])]));
  assert.throws(() => project.importAsset(root, wrong), /not an ozz/);
  const trunc = join(dir, "trunc.ozz");
  writeFileSync(trunc, Buffer.concat([Buffer.from([1]), Buffer.from("ozz-skeleton", "ascii")]));
  assert.throws(() => project.importAsset(root, trunc), /not an ozz/);
  const nolead = join(dir, "nolead.ozz");
  writeFileSync(nolead, Buffer.concat([Buffer.from([0]), Buffer.from("ozz-skeleton\0", "ascii"), Buffer.from([2, 0])]));
  assert.throws(() => project.importAsset(root, nolead), /not an ozz/);
});

test("GLB import checks version 2 and that the declared length matches the file", () => {
  const root = fresh("glbhdr");
  const dir = tempDir("glb-src");
  const make = (version, declared, extra = 0) => {
    const b = Buffer.alloc(12 + extra);
    b.write("glTF", 0, "ascii");
    b.writeUInt32LE(version, 4);
    b.writeUInt32LE(declared, 8);
    return b;
  };
  const badVersion = join(dir, "v1.glb");
  writeFileSync(badVersion, make(1, 12));
  assert.throws(() => project.importAsset(root, badVersion), /version 1 is not supported/);
  const badLength = join(dir, "len.glb");
  writeFileSync(badLength, make(2, 99));
  assert.throws(() => project.importAsset(root, badLength), /declares 99 bytes/);
  const short = join(dir, "short.glb");
  writeFileSync(short, Buffer.from("glTF"));
  assert.throws(() => project.importAsset(root, short), /shorter than a GLB header/);
});

test("WAV import needs RIFF at 0 and WAVE at 8, matching the Rust audio check", () => {
  const root = fresh("wav");
  const dir = tempDir("wav-src");
  const good = join(dir, "ok.wav");
  writeFileSync(good, Buffer.concat([Buffer.from("RIFF", "ascii"), Buffer.from([0, 0, 0, 0]), Buffer.from("WAVE", "ascii")]));
  assert.equal(project.importAsset(root, good), "assets/ok.wav");
  const riffOnly = join(dir, "riff.wav");
  writeFileSync(riffOnly, Buffer.concat([Buffer.from("RIFF", "ascii"), Buffer.from([0, 0, 0, 0]), Buffer.from("AVI ", "ascii")]));
  assert.throws(() => project.importAsset(root, riffOnly), /not a valid .wav/);
});

test("editor documents: names are lowercased with hyphens, saved text is kept as given, and listing skips hidden files", () => {
  const root = fresh("docs2");
  project.saveDoc(root, "particles", "Smoke  Puff", '{"rate": 3}');
  assert.equal(readFileSync(join(root, "editors/particles/smoke--puff.json"), "utf8"), '{"rate": 3}');
  writeFileSync(join(root, "editors/particles/.hidden.json"), "{}");
  assert.deepEqual(project.listDocs(root, "particles"), ["smoke--puff"]);
  assert.throws(() => project.saveDoc(root, "geometry", "x".repeat(65), {}), /1 to 64/);
  assert.throws(() => project.saveDoc(root, "geometry", "bad!name", {}), /may only use/);
  assert.throws(() => project.saveDoc(root, "geometry", "ok", "not json"), { kind: "parse" });
});

test("asset import sanitizes the file name and lowercases the extension", () => {
  const root = fresh("sanitize");
  const dir = tempDir("sanitize-src");
  const src = join(dir, "My Hero!.GLB");
  writeFileSync(src, glb());
  assert.equal(project.importAsset(root, src), "assets/My_Hero_.glb");
});

test("asset import refuses a project with no assets folder and unsupported extensions", () => {
  const root = fresh("noassets");
  rmSync(join(root, "assets"), { recursive: true });
  const src = join(tempDir("noassets-src"), "hero.glb");
  writeFileSync(src, glb());
  assert.throws(() => project.importAsset(root, src), /no assets folder/);
  const txt = join(tempDir("txt-src"), "notes.txt");
  writeFileSync(txt, "hi");
  assert.throws(() => project.importAsset(fresh("txt"), txt), /only .glb/);
});

test("asset list shows only the top level of assets/, and only models, OZZ and audio", () => {
  const root = fresh("list");
  writeFileSync(join(root, "assets/a.glb"), glb());
  writeFileSync(join(root, "assets/readme.txt"), "x");
  mkdirSync(join(root, "assets/sub"));
  writeFileSync(join(root, "assets/sub/nested.glb"), glb());
  assert.deepEqual(project.listAssets(root), ["assets/a.glb"]);
});
