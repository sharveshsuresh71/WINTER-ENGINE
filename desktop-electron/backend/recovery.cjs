// Crash recovery. While the editor has unsaved changes it writes a snapshot of the scene to
// <project>/.winter-recovery/. A save clears it. A session lock records the running editor's process
// id: if the lock is there but its process is gone, the last session ended uncleanly, and the
// snapshot is offered for restore. Snapshots are validated before they are offered.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");
const { sha256 } = require("./backup.cjs");

const DIR = ".winter-recovery";
const LOCK = "session.lock";

function dirOf(root) {
  return path.join(root, DIR);
}

// A file name for a scene path, without separators, so every scene has its own snapshot.
function snapshotName(scenePath) {
  return `${sha256(Buffer.from(String(scenePath))).slice(0, 16)}.snapshot.json`;
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM"; // exists but belongs to another user
  }
}

// How long a session may go without a heartbeat before it counts as dead. The editor refreshes the
// heartbeat every few seconds, so a longer silence means the editor stopped running even if its
// process id now belongs to some other program (process ids are reused, most often on Windows).
const STALE_MS = 30_000;

function readLock(lock) {
  try {
    return JSON.parse(fs.readFileSync(lock, "utf8"));
  } catch {
    return null;
  }
}

// Called when the project opens. Returns { unclean } where unclean means a previous session did not end.
// A previous session is unclean when its process is gone, or when its heartbeat has stopped.
function beginSession(root, { pid = process.pid, now = Date.now(), staleMs = STALE_MS } = {}) {
  project.openProject(root);
  const lock = path.join(dirOf(root), LOCK);
  let unclean = false;
  if (fs.existsSync(lock)) {
    const prior = readLock(lock);
    const owner = prior ? prior.pid : null;
    const beat = prior && Date.parse(prior.heartbeatAt);
    const stale = Number.isFinite(beat) && now - beat > staleMs;
    unclean = owner !== pid && (!processAlive(owner) || stale);
  }
  writeAtomic(lock, JSON.stringify({ pid, startedAt: new Date(now).toISOString(), heartbeatAt: new Date(now).toISOString() }));
  return { unclean };
}

// Called periodically while the editor has the project open. Refreshes the heartbeat only for the
// session that owns the lock, so a second editor cannot keep a dead one looking alive.
function touchSession(root, { pid = process.pid, now = Date.now() } = {}) {
  const lock = path.join(dirOf(root), LOCK);
  const prior = readLock(lock);
  if (!prior || prior.pid !== pid) return { touched: false };
  writeAtomic(lock, JSON.stringify({ ...prior, heartbeatAt: new Date(now).toISOString() }));
  return { touched: true };
}

// Called on a clean close. Removes the lock; a snapshot stays until it is restored or discarded.
function endSession(root) {
  fs.rmSync(path.join(dirOf(root), LOCK), { force: true });
}

// Stores the unsaved scene. `sceneJson` is the editor's scene as text.
function writeSnapshot(root, scenePath, sceneJson) {
  const scene = project.parseScene(sceneJson);
  const info = { formatVersion: 1, scenePath, savedAt: new Date().toISOString(), scene: sceneJson, sceneSha256: sha256(Buffer.from(sceneJson)) };
  writeAtomic(path.join(dirOf(root), snapshotName(scenePath)), JSON.stringify(info));
  return { entities: scene.entities.length };
}

// Returns the snapshot when one exists, is valid, and differs from the saved scene. Otherwise null.
function checkRecovery(root, scenePath) {
  const file = path.join(dirOf(root), snapshotName(scenePath));
  if (!fs.existsSync(file)) return null;
  let info;
  try {
    info = JSON.parse(fs.readFileSync(file, "utf8"));
    if (info.formatVersion !== 1 || info.scenePath !== scenePath) return null;
    if (sha256(Buffer.from(info.scene)) !== info.sceneSha256) return null;
    project.parseScene(info.scene);
  } catch {
    return null;
  }
  const saved = path.join(root, ...scenePath.split("/"));
  // Formatting does not count as a change: the scenes are compared as data.
  const same = fs.existsSync(saved) && JSON.stringify(project.parseScene(fs.readFileSync(saved, "utf8"))) === JSON.stringify(project.parseScene(info.scene));
  if (same) {
    fs.rmSync(file, { force: true });
    return null;
  }
  return { savedAt: info.savedAt, scene: info.scene };
}

function clearSnapshot(root, scenePath) {
  fs.rmSync(path.join(dirOf(root), snapshotName(scenePath)), { force: true });
}

module.exports = { beginSession, touchSession, endSession, STALE_MS, writeSnapshot, checkRecovery, clearSnapshot, processAlive, snapshotName, DIR };
