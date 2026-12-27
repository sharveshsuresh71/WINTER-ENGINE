// Crash and reopen with real processes. A child process plays the editor: it opens the project,
// writes unsaved work, and is then killed with SIGKILL (no cleanup runs, like a crash). The next
// open must offer the unsaved work back. Also covers a process id reused by an unrelated program.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const recovery = require("../desktop-electron/backend/recovery.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-crash-${tag}-`));
const SCENE = "scenes/main.scene.json";
const backendPath = join(import.meta.dirname, "..", "desktop-electron", "backend", "recovery.cjs");
const projectPath = join(import.meta.dirname, "..", "desktop-electron", "backend", "project.cjs");

function gameProject() {
  const root = join(tempDir("game"), "game");
  project.createProject(root, "Crash Game");
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  project.saveScene(root, SCENE, {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Saved", parent: null, transform }],
  });
  return root;
}

function sceneWith(name) {
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  return JSON.stringify({
    formatVersion: 1, name: "Main", nextId: 3,
    entities: [{ id: 1, name: "Saved", parent: null, transform }, { id: 2, name, parent: null, transform }],
  });
}

// Runs `body` in a child Node process that loads the real backend. The child's stdout is returned.
function runChild(body) {
  const code = `
    const recovery = require(${JSON.stringify(backendPath)});
    const project = require(${JSON.stringify(projectPath)});
    ${body}
  `;
  return spawnSync(process.execPath, ["-e", code], { encoding: "utf8" });
}

test("an editor killed with SIGKILL leaves its unsaved work to be offered after reopen", () => {
  const root = gameProject();
  // The child opens the project, writes a snapshot of unsaved work, and kills itself. SIGKILL gives it
  // no chance to run any cleanup, which is what a real crash looks like.
  const child = runChild(`
    recovery.beginSession(${JSON.stringify(root)}, { pid: process.pid });
    recovery.writeSnapshot(${JSON.stringify(root)}, ${JSON.stringify(SCENE)}, ${JSON.stringify(sceneWith("Unsaved hero"))});
    process.stdout.write("SNAPSHOT_WRITTEN\\n");
    process.kill(process.pid, "SIGKILL");
    process.stdout.write("CLEAN_EXIT\\n");
  `);
  assert.match(child.stdout, /SNAPSHOT_WRITTEN/, "the child must reach snapshot writing before termination");
  assert.doesNotMatch(child.stdout, /CLEAN_EXIT/, "the child must not reach clean shutdown");
  if (process.platform === "win32") {
    assert.ok(child.status !== 0 || child.signal === "SIGKILL", "the child must terminate abnormally, not exit 0");
  } else {
    assert.equal(child.signal, "SIGKILL", "the child must die by SIGKILL, not exit normally");
  }

  // The next editor opens the project. The lock names a process that is gone, so the session is unclean.
  const reopen = recovery.beginSession(root, { pid: process.pid });
  assert.equal(reopen.unclean, true, "a crash must be reported as unclean");
  const found = recovery.checkRecovery(root, SCENE);
  assert.ok(found, "the unsaved work must be offered back");
  assert.match(found.scene, /Unsaved hero/);

  // Restoring means saving the offered scene; saving clears the snapshot and the next open is clean.
  project.saveScene(root, SCENE, JSON.parse(found.scene));
  recovery.clearSnapshot(root, SCENE);
  assert.equal(recovery.checkRecovery(root, SCENE), null);
  recovery.endSession(root);
  assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, false);
});

test("a clean exit after unsaved work leaves no crash to report", () => {
  const root = gameProject();
  const child = runChild(`
    recovery.beginSession(${JSON.stringify(root)}, { pid: process.pid });
    recovery.writeSnapshot(${JSON.stringify(root)}, ${JSON.stringify(SCENE)}, ${JSON.stringify(sceneWith("Discarded"))});
    recovery.endSession(${JSON.stringify(root)});
  `);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, false);
});

test("a process id reused by an unrelated program is still caught by a stale heartbeat", () => {
  const root = gameProject();
  // A live, unrelated process stands in for a reused process id. Its id is written as the editor's id,
  // with a heartbeat from long ago: the editor that owned the lock stopped running.
  const stranger = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    assert.equal(recovery.processAlive(stranger.pid), true);
    const long_ago = new Date(Date.now() - 10 * 60_000).toISOString();
    mkdirSync(join(root, ".winter-recovery"), { recursive: true });
    writeFileSync(join(root, ".winter-recovery", "session.lock"),
      JSON.stringify({ pid: stranger.pid, startedAt: long_ago, heartbeatAt: long_ago }));
    assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, true);
  } finally {
    stranger.kill();
  }
});

test("a live editor with a fresh heartbeat is not reported as crashed, even when its pid is alive", () => {
  const root = gameProject();
  const live = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    const fresh = new Date().toISOString();
    mkdirSync(join(root, ".winter-recovery"), { recursive: true });
    writeFileSync(join(root, ".winter-recovery", "session.lock"),
      JSON.stringify({ pid: live.pid, startedAt: fresh, heartbeatAt: fresh }));
    assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, false);
  } finally {
    live.kill();
  }
});

test("touching the heartbeat keeps the owning session fresh, and only the owner can touch it", () => {
  const root = gameProject();
  const owner = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    mkdirSync(join(root, ".winter-recovery"), { recursive: true });
    const lock = join(root, ".winter-recovery", "session.lock");
    writeFileSync(lock, JSON.stringify({ pid: owner.pid, startedAt: old, heartbeatAt: old }));
    // A different process cannot refresh the owner's heartbeat.
    assert.equal(recovery.touchSession(root, { pid: process.pid }).touched, false);
    assert.equal(JSON.parse(readFileSync(lock, "utf8")).heartbeatAt, old);
    // The owner can, and then the session is no longer stale.
    assert.equal(recovery.touchSession(root, { pid: owner.pid }).touched, true);
    assert.equal(recovery.beginSession(root, { pid: process.pid }).unclean, false);
  } finally {
    owner.kill();
  }
});

test("the session_touch command reaches the backend through the editor's command table", () => {
  const root = gameProject();
  const invoke = createInvoker({ settingsPath: join(tempDir("cmd"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  recovery.beginSession(root, { pid: process.pid });
  assert.equal(invoke("session_touch", { path: root }).touched, true);
});
