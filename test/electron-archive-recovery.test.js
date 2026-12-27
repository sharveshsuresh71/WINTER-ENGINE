// Project archives (export, and reopening wrapped or plain ZIPs) and crash recovery (snapshots,
// session locks, clean and unclean exits, save clearing the snapshot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const archive = require("../desktop-electron/backend/archive.cjs");
const recovery = require("../desktop-electron/backend/recovery.cjs");
const { writeZip, readZip } = require("../desktop-electron/backend/zip.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-arc-${tag}-`));

function gameProject(name = "Arc Game") {
  const root = join(tempDir("game"), "game");
  project.createProject(root, name);
  const src = tempDir("src");
  const glb = Buffer.alloc(12);
  glb.write("glTF", 0, "ascii");
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(12, 8);
  writeFileSync(join(src, "hero.glb"), glb);
  project.importAsset(root, join(src, "hero.glb"));
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  project.saveScene(root, "scenes/main.scene.json", {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Hero", parent: null, transform, mesh: "assets/hero.glb" }],
  });
  writeFileSync(join(root, ".env"), "SECRET=1");
  return root;
}

// A plain ZIP of the project with every file under one wrapper folder, as another tool would make it.
function wrappedZip(root, wrapper) {
  const entries = [];
  const walk = (dir, prefix) => {
    for (const n of readdirSync(dir)) {
      if (n === ".env") continue;
      const abs = join(dir, n);
      if (require("node:fs").statSync(abs).isDirectory()) walk(abs, `${prefix}${n}/`);
      else entries.push({ name: `${wrapper}${prefix}${n}`, data: readFileSync(abs) });
    }
  };
  walk(root, "");
  const zip = join(tempDir("zipw"), "p.zip");
  writeFileSync(zip, writeZip(entries));
  return zip;
}

// ---- Task 6: project archives ----

test("exporting a project archive and reopening it gives back the same project", () => {
  const root = gameProject();
  const zip = join(tempDir("arc"), "game.zip");
  archive.exportProjectArchive({ projectRoot: root, dest: zip });
  const dest = join(tempDir("open"), "reopened");
  const res = archive.openProjectArchive({ zipPath: zip, dest });
  assert.equal(res.name, "Arc Game");
  assert.equal(project.openProject(dest).name, "Arc Game");
  assert.equal(existsSync(join(dest, ".env")), false, "secrets stay out of the archive");
});

test("an archive whose project sits inside one wrapper folder opens with the wrapper removed", () => {
  const root = gameProject("Wrapped");
  const zip = wrappedZip(root, "Wrapped-export/");
  const dest = join(tempDir("wrap-open"), "wrapped");
  archive.openProjectArchive({ zipPath: zip, dest });
  assert.equal(project.openProject(dest).name, "Wrapped");
  assert.ok(existsSync(join(dest, "scenes", "main.scene.json")));
  assert.equal(existsSync(join(dest, "Wrapped-export")), false);
});

test("an archive with no project, or with two projects, is refused and nothing is written", () => {
  const none = join(tempDir("none"), "n.zip");
  writeFileSync(none, writeZip([{ name: "readme.txt", data: Buffer.from("hi") }]));
  const dest1 = join(tempDir("none-out"), "r");
  assert.throws(() => archive.openProjectArchive({ zipPath: none, dest: dest1 }), /no WINTER project/);
  assert.equal(existsSync(dest1), false);

  const a = gameProject("A");
  const b = gameProject("B");
  const two = join(tempDir("two"), "t.zip");
  writeFileSync(two, writeZip([
    { name: "a/winter.project.json", data: readFileSync(join(a, "winter.project.json")) },
    { name: "b/winter.project.json", data: readFileSync(join(b, "winter.project.json")) },
  ]));
  assert.throws(() => archive.openProjectArchive({ zipPath: two, dest: join(tempDir("two-out"), "r") }), /more than one project/);
});

test("an archive that climbs out of its folder is refused", () => {
  const zip = join(tempDir("climb"), "c.zip");
  writeFileSync(zip, writeZip([
    { name: "winter.project.json", data: readFileSync(join(gameProject(), "winter.project.json")) },
    { name: "../escape.txt", data: Buffer.from("x") },
  ]));
  assert.throws(() => archive.openProjectArchive({ zipPath: zip, dest: join(tempDir("climb-out"), "r") }), /unsafe path/);
});

test("an archive opened into a folder that already has files is refused", () => {
  const root = gameProject();
  const zip = join(tempDir("busy"), "g.zip");
  archive.exportProjectArchive({ projectRoot: root, dest: zip });
  const busy = tempDir("busy-dest");
  writeFileSync(join(busy, "keep.txt"), "x");
  assert.throws(() => archive.openProjectArchive({ zipPath: zip, dest: busy }), /not empty/);
});

test("the archive commands run through the editor's command table", () => {
  const root = gameProject();
  const invoke = createInvoker({ settingsPath: join(tempDir("cmd"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  const zip = join(tempDir("cmd-zip"), "c.zip");
  invoke("project_archive_export", { path: root, dest: zip });
  const dest = join(tempDir("cmd-open"), "r");
  assert.equal(invoke("project_archive_open", { zip, dest }).name, "Arc Game");
});

// ---- Task 7: crash recovery ----

const sceneWith = (name) => JSON.stringify({
  formatVersion: 1, name, nextId: 2,
  entities: [{ id: 1, name: "Hero", parent: null, transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }],
});

test("a clean exit leaves no lock, so the next open is not treated as a crash", () => {
  const root = gameProject();
  assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, false);
  recovery.endSession(root);
  assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, false);
});

test("an editor that died leaves a lock for a process that is gone, so the next open reports a crash", () => {
  const root = gameProject();
  // A child process that has already exited gives a pid that is no longer running.
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  recovery.beginSession(root, { pid: dead });
  assert.equal(recovery.processAlive(dead), false);
  assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, true);
});

test("unsaved work is written as a snapshot and offered back after a crash", () => {
  const root = gameProject();
  recovery.writeSnapshot(root, "scenes/main.scene.json", sceneWith("Unsaved"));
  const found = recovery.checkRecovery(root, "scenes/main.scene.json");
  assert.ok(found, "the snapshot should be offered");
  assert.equal(JSON.parse(found.scene).name, "Unsaved");
  assert.equal(project.loadScene(root, "scenes/main.scene.json").name, "Main", "the saved file is untouched");
});

test("a snapshot equal to the saved scene is not offered, and is removed", () => {
  const root = gameProject();
  const saved = readFileSync(join(root, "scenes/main.scene.json"), "utf8");
  recovery.writeSnapshot(root, "scenes/main.scene.json", saved);
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null, "already removed");
});

test("formatting alone is not a change: the same scene with other whitespace is not offered", () => {
  const root = gameProject();
  const compact = JSON.stringify(project.loadScene(root, "scenes/main.scene.json"));
  recovery.writeSnapshot(root, "scenes/main.scene.json", compact);
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
});

test("a snapshot that was altered on disk, or that is not a valid scene, is ignored", () => {
  const root = gameProject();
  recovery.writeSnapshot(root, "scenes/main.scene.json", sceneWith("Good"));
  const dir = join(root, ".winter-recovery");
  const file = readdirSync(dir).find((n) => n.endsWith(".snapshot.json"));
  const info = JSON.parse(readFileSync(join(dir, file), "utf8"));
  info.scene = sceneWith("Forged");
  writeFileSync(join(dir, file), JSON.stringify(info));
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
  assert.throws(() => recovery.writeSnapshot(root, "scenes/main.scene.json", "{not json"));
});

test("saving clears the snapshot, and discarding it removes it", () => {
  const root = gameProject();
  const invoke = createInvoker({ settingsPath: join(tempDir("rec"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  recovery.writeSnapshot(root, "scenes/main.scene.json", sceneWith("Draft"));
  invoke("scene_save", { path: root, scene: "scenes/main.scene.json", data: JSON.parse(sceneWith("Saved")) });
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
  recovery.writeSnapshot(root, "scenes/main.scene.json", sceneWith("Again"));
  recovery.clearSnapshot(root, "scenes/main.scene.json");
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
});

test("snapshots are kept out of backups and archives", () => {
  const root = gameProject();
  recovery.writeSnapshot(root, "scenes/main.scene.json", sceneWith("Draft"));
  const { readZip: rz } = require("../desktop-electron/backend/zip.cjs");
  const zip = join(tempDir("nosnap"), "g.zip");
  archive.exportProjectArchive({ projectRoot: root, dest: zip });
  for (const name of rz(readFileSync(zip)).keys()) assert.ok(!name.startsWith(".winter-recovery"), name);
});
