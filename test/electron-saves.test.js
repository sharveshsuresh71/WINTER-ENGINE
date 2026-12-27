// Gameplay save slots on disk: a save round-trips, a damaged or wrong-version save is reported clearly,
// a slot name cannot leave the project, and a temp file left by a crashed write is not listed as a save.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const gs = require("../desktop-electron/backend/gameplay-state.cjs");

const tempRoot = () => mkdtempSync(join(tmpdir(), "winter-saves-"));

function sampleState() {
  let s = gs.emptyState();
  s = gs.setCheckpoint(s, "bridge", [4, 0, -2]);
  s = gs.addItem(s, "key", 2);
  s = gs.startQuest(s, "find-key");
  s = gs.setFlag(s, "door-open", true);
  return s;
}

test("a save written to a slot reads back to the same state", () => {
  const root = tempRoot();
  const state = sampleState();
  gs.writeSave(root, "slot1", state);
  assert.deepEqual(gs.readSave(root, "slot1"), gs.validate(state));
  assert.deepEqual(gs.listSaves(root), ["slot1"]);
});

test("a save that is not a valid state is refused before anything is written", () => {
  const root = tempRoot();
  assert.throws(() => gs.writeSave(root, "bad", { nonsense: true }));
  assert.equal(existsSync(gs.slotFile(root, "bad")), false);
});

test("a damaged save is reported as damaged, with the slot named", () => {
  const root = tempRoot();
  gs.writeSave(root, "slot1", sampleState());
  writeFileSync(gs.slotFile(root, "slot1"), "{ this is not json");
  assert.throws(() => gs.readSave(root, "slot1"), /save slot1 is damaged/);
});

test("a save from another format version is refused rather than guessed at", () => {
  const root = tempRoot();
  const file = gs.slotFile(root, "old");
  mkdirSync(join(root, "saves"), { recursive: true });
  writeFileSync(file, JSON.stringify({ formatVersion: 999, savedAt: "x", state: sampleState() }));
  assert.throws(() => gs.readSave(root, "old"), /unsupported format version/);
});

test("reading a slot that was never written says so", () => {
  assert.throws(() => gs.readSave(tempRoot(), "missing"), /no save in slot missing/);
});

test("a slot name that tries to leave the saves folder is refused", () => {
  const root = tempRoot();
  for (const bad of ["../escape", "a/b", "..", "", "x y"]) {
    assert.throws(() => gs.writeSave(root, bad, sampleState()), /save slot/, `slot "${bad}" must be refused`);
  }
  assert.equal(existsSync(join(root, "escape.save.json")), false);
});

test("a temp file left by a write that crashed is not listed as a save", () => {
  const root = tempRoot();
  gs.writeSave(root, "slot1", sampleState());
  // What a crash between writeFileSync(tmp) and renameSync(tmp, file) leaves behind.
  writeFileSync(join(root, "saves", "slot1.save.json.tmp-4242"), "partial");
  assert.deepEqual(gs.listSaves(root), ["slot1"]);
  assert.equal(readFileSync(gs.slotFile(root, "slot1"), "utf8").includes("bridge"), true, "the good save is untouched");
});

test("overwriting a slot replaces the save and keeps the file valid", () => {
  const root = tempRoot();
  gs.writeSave(root, "slot1", sampleState());
  let next = gs.setCheckpoint(sampleState(), "tower", [9, 3, 9]);
  gs.writeSave(root, "slot1", next);
  assert.deepEqual(gs.readSave(root, "slot1"), gs.validate(next));
});
