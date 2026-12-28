// What survives an editor restart (batch 2, item 25): settings, the recent-projects list, project
// files and crash-recovery snapshots. Each test simulates a restart by building fresh backend state
// over the same folders, exactly as a new app run does. Plain Node, no Electron.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve as presolve } from "node:path";

const require = createRequire(import.meta.url);
const { createAppState } = require("../desktop-electron/backend/app-state.cjs");
const project = require("../desktop-electron/backend/project.cjs");
const recovery = require("../desktop-electron/backend/recovery.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-persist-${tag}-`));

test("settings and the recent list survive a restart", () => {
  const dir = tempDir("state");
  const root = join(dir, "game");
  project.createProject(root, "Demo");

  let state = createAppState({ dir });
  state.setSettings({ lastDirectory: root, theme: "dark" });
  state.addRecent(root, "Demo");

  // Restart: a fresh instance reads the same files from disk.
  const again = createAppState({ dir });
  assert.equal(again.settings().lastDirectory, root);
  assert.equal(again.settings().theme, "dark");
  const recents = again.recentProjects();
  assert.equal(recents.length, 1);
  assert.equal(presolve(recents[0].path), presolve(root));
  assert.equal(recents[0].name, "Demo");
});

test("a recent project that no longer exists is dropped on the next read", () => {
  const dir = tempDir("dead");
  const root = join(dir, "gone");
  project.createProject(root, "Gone");
  const state = createAppState({ dir });
  state.addRecent(root, "Gone");
  assert.equal(state.recentProjects().length, 1);
  // The folder disappears (deleted project, unmounted disk, ...).
  require("node:fs").rmSync(root, { recursive: true, force: true });
  const again = createAppState({ dir });
  assert.deepEqual(again.recentProjects(), []);
});

test("an opened project and its unsaved scene survive a restart, and restore works", () => {
  const dir = tempDir("proj");
  const root = join(dir, "game");
  project.createProject(root, "Demo");

  // First run: the editor opens the project, adds a crate, leaves it unsaved. The recovery
  // snapshot is what a crash would leave behind.
  const session = recovery.beginSession(root);
  assert.equal(session.unclean, false, "a first open is clean");
  const scene = project.loadScene(root, "scenes/main.scene.json");
  scene.entities.push({
    id: 1, name: "Crate", parent: null,
    transform: { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    body: { motion: "dynamic", shape: "box", halfExtents: [0.5, 0.5, 0.5] },
  });
  scene.nextId = 2;
  recovery.writeSnapshot(root, "scenes/main.scene.json", JSON.stringify(scene));
  recovery.endSession(root); // clean exit; the snapshot stays until restored or discarded

  // Restart: open the project again through the backend.
  const manifest = project.openProject(root);
  assert.equal(manifest.name, "Demo");
  const saved = project.loadScene(root, manifest.defaultScene);
  assert.equal(saved.entities.length, 0, "the saved scene on disk is untouched");

  // The unsaved work is offered, and it validates.
  const snap = recovery.checkRecovery(root, "scenes/main.scene.json");
  assert.ok(snap, "the recovery snapshot is offered after a restart");
  const restored = JSON.parse(snap.scene);
  assert.equal(restored.entities.length, 1);
  assert.equal(restored.entities[0].name, "Crate");

  // Restoring writes it for real; the snapshot is then cleared.
  project.saveScene(root, manifest.defaultScene, restored);
  recovery.clearSnapshot(root, "scenes/main.scene.json");
  assert.equal(project.loadScene(root, manifest.defaultScene).entities.length, 1);
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
  assert.equal(existsSync(join(root, recovery.DIR, "session.lock")), false, "a clean exit leaves no lock");
});

test("a session lock left by a dead process is reported unclean, a live one is not", () => {
  const dir = tempDir("lock");
  const root = join(dir, "game");
  project.createProject(root, "Demo");
  // A lock owned by this process (alive) is not unclean for a second open by the same pid.
  recovery.beginSession(root);
  const same = recovery.beginSession(root);
  assert.equal(same.unclean, false);
  // A lock owned by a process id that does not exist is unclean.
  const lockFile = join(root, recovery.DIR, "session.lock");
  const lock = JSON.parse(require("node:fs").readFileSync(lockFile, "utf8"));
  lock.pid = 989898; // no such process
  lock.heartbeatAt = new Date(Date.now() - 120000).toISOString();
  writeFileSync(lockFile, JSON.stringify(lock));
  const next = recovery.beginSession(root);
  assert.equal(next.unclean, true);
  recovery.endSession(root);
});

test("a damaged settings or recent file is replaced with defaults, never fatal", () => {
  const dir = tempDir("damaged");
  writeFileSync(join(dir, "settings.json"), "{ not json at all");
  writeFileSync(join(dir, "recent.json"), "[broken");
  const warnings = [];
  const state = createAppState({ dir, onError: (m) => warnings.push(m) });
  assert.equal(state.settings().theme, "dark", "settings fall back to defaults");
  assert.deepEqual(state.recentProjects(), []);
  assert.equal(warnings.length, 2, "both damaged files are reported");
  // And the fresh state is usable: writing works after a damaged read.
  state.setSettings({ theme: "light" });
  const again = createAppState({ dir });
  assert.equal(again.settings().theme, "light");
});

test("a recovery snapshot is refused when it no longer matches a valid scene", () => {
  const dir = tempDir("bad-snap");
  const root = join(dir, "game");
  project.createProject(root, "Demo");
  // A snapshot whose scene is invalid is never offered.
  const lockDir = join(root, recovery.DIR);
  require("node:fs").mkdirSync(lockDir, { recursive: true });
  const name = recovery.snapshotName("scenes/main.scene.json");
  const sha = require("../desktop-electron/backend/backup.cjs").sha256(Buffer.from("not a scene"));
  writeFileSync(join(lockDir, name), JSON.stringify({
    formatVersion: 1, scenePath: "scenes/main.scene.json", savedAt: new Date().toISOString(),
    scene: "not a scene", sceneSha256: sha,
  }));
  assert.equal(recovery.checkRecovery(root, "scenes/main.scene.json"), null);
  assert.deepEqual(readdirSync(lockDir).filter((f) => f.endsWith(".snapshot.json")), [name], "the refused snapshot stays for diagnosis");
});