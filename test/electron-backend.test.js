// Tests for the Electron desktop backend (desktop-electron/backend). Plain Node, no Electron needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const memorySecrets = () => {
  const store = new Map();
  return {
    save: (p, k) => store.set(p, k),
    load: (p) => (store.has(p) ? store.get(p) : null),
    has: (p) => store.has(p),
  };
};

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-electron-${tag}-`));
const invoke = createInvoker({ settingsPath: join(tempDir("settings"), "ai-settings.json"), secrets: memorySecrets() });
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

test("commands map to the backend; unknown commands fail with a clear message", async () => {
  const root = fresh("commands");
  const m = invoke("project_open", { path: root });
  assert.equal(m.name, "Demo");
  assert.throws(() => invoke("nope", {}), /unknown command nope/);
  await assert.rejects(invoke("project_threejs_launch", { path: root }), /not a Three.js project/);
});

test("texture import accepts real PNG, WebP and JPEG files and refuses fakes", () => {
  const root = fresh("textures");
  const dir = tempDir("tex-src");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const webp = Buffer.concat([Buffer.from("RIFF", "ascii"), Buffer.from([4, 0, 0, 0]), Buffer.from("WEBP", "ascii"), Buffer.alloc(8)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
  writeFileSync(join(dir, "logo.png"), png);
  writeFileSync(join(dir, "Bear Logo.webp"), webp);
  writeFileSync(join(dir, "photo.JPG"), jpg);
  assert.equal(project.importAsset(root, join(dir, "logo.png")), "assets/logo.png");
  assert.equal(project.importAsset(root, join(dir, "Bear Logo.webp")), "assets/Bear_Logo.webp");
  assert.equal(project.importAsset(root, join(dir, "photo.JPG")), "assets/photo.jpg");
  assert.deepEqual(project.listAssets(root), ["assets/Bear_Logo.webp", "assets/logo.png", "assets/photo.jpg"]);
  assert.deepEqual(project.readAsset(root, "assets/logo.png"), png);
  const fake = join(dir, "fake.webp");
  writeFileSync(fake, "this is not an image at all");
  assert.throws(() => project.importAsset(root, fake), /not a valid .webp/);
  const fakePng = join(dir, "fake.png");
  writeFileSync(fakePng, Buffer.alloc(20));
  assert.throws(() => project.importAsset(root, fakePng), /not a valid .png/);
});

test("an entity can show an image: valid texture passes, bad or outside paths are refused, missing files are reported", () => {
  const root = fresh("texfield");
  const e = (texture) => ({ id: 1, name: "logo", parent: null, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, texture });
  project.validateScene(scene([e("assets/logo.webp")], 2));
  assert.throws(() => project.validateScene(scene([e("logo.webp")], 2)), /texture must be/);
  assert.throws(() => project.validateScene(scene([e("assets/model.glb")], 2)), /texture must be/);
  assert.throws(() => project.validateScene(scene([e("assets/../logo.png")], 2)), { kind: "unsafePath" });
  assert.deepEqual(project.missingAssets(root, scene([e("assets/logo.webp")], 2)), ["assets/logo.webp"]);
});

test("opening a folder that is not a project gives a readable message, not a raw file error", () => {
  const dir = join(tempDir("notaproject"), "ABYSS");
  mkdirSync(dir, { recursive: true });
  assert.throws(() => project.openProject(dir), /"ABYSS" is not a WINTER project: winter.project.json was not found/);
});
