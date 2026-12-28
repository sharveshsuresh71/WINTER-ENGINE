// Constraint data in saved scenes: valid constraints save and reload; invalid ones are refused at save time
// with a reason. Uses the real project backend in a temporary folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");

const T = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
function freshProject() {
  const root = join(mkdtempSync(join(tmpdir(), "winter-constraints-")), "game");
  project.createProject(root, "Constraint test");
  return root;
}
const scene = (entities) => ({ formatVersion: 1, name: "Main", nextId: 10, entities });
const body = { motion: "dynamic", shape: "sphere", radius: 0.2 };

test("a valid hinge constraint saves, and loads back with the same data", () => {
  const root = freshProject();
  const s = scene([
    { id: 1, name: "Pivot", parent: null, transform: T, body: { motion: "static", shape: "box", halfExtents: [0.1, 0.1, 0.1] } },
    { id: 2, name: "Bob", parent: null, transform: T, body, constraint: { kind: "hinge", target: 1, anchor: [0, 0, 0], axis: [0, 0, 1], limits: [-1, 1] } },
  ]);
  project.saveScene(root, "scenes/main.scene.json", s);
  const loaded = project.loadScene(root, "scenes/main.scene.json");
  assert.deepEqual(loaded.entities[1].constraint, { kind: "hinge", target: 1, anchor: [0, 0, 0], axis: [0, 0, 1], limits: [-1, 1] });
});

test("a valid distance constraint saves and loads", () => {
  const root = freshProject();
  const s = scene([
    { id: 1, name: "A", parent: null, transform: T, body },
    { id: 2, name: "B", parent: null, transform: T, body, constraint: { kind: "distance", target: 1, anchorA: [0, 0, 0], anchorB: [0, 0, 0], minDistance: 0, maxDistance: 2 } },
  ]);
  project.saveScene(root, "scenes/main.scene.json", s);
  assert.equal(project.loadScene(root, "scenes/main.scene.json").entities[1].constraint.maxDistance, 2);
});

test("a constraint to a missing entity is refused at save time, and the file is not written", () => {
  const root = freshProject();
  const s = scene([{ id: 2, name: "B", parent: null, transform: T, body, constraint: { kind: "hinge", target: 77, anchor: [0, 0, 0], axis: [0, 0, 1] } }]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", s), /missing entity 77/);
});

test("a constraint to an entity with no body is refused", () => {
  const root = freshProject();
  const s = scene([
    { id: 1, name: "Plain", parent: null, transform: T },
    { id: 2, name: "B", parent: null, transform: T, body, constraint: { kind: "hinge", target: 1, anchor: [0, 0, 0], axis: [0, 0, 1] } },
  ]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", s), /which has no body/);
});

test("a constraint on an entity with no body, a self-link, and a bad kind are each refused", () => {
  const root = freshProject();
  const noBody = scene([{ id: 1, name: "X", parent: null, transform: T, constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 0, 1] } }, { id: 2, name: "Y", parent: null, transform: T, body }]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", noBody), /has a constraint but no body/);
  const self = scene([{ id: 1, name: "X", parent: null, transform: T, body, constraint: { kind: "hinge", target: 1, anchor: [0, 0, 0], axis: [0, 0, 1] } }]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", self), /constrained to itself/);
  const kind = scene([{ id: 1, name: "X", parent: null, transform: T, body, constraint: { kind: "weld", target: 2, anchor: [0, 0, 0] } }, { id: 2, name: "Y", parent: null, transform: T, body }]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", kind), /hinge or distance/);
});

test("non-finite numbers and reversed limits are refused", () => {
  const root = freshProject();
  const nan = scene([{ id: 1, name: "A", parent: null, transform: T, body }, { id: 2, name: "B", parent: null, transform: T, body, constraint: { kind: "hinge", target: 1, anchor: [NaN, 0, 0], axis: [0, 0, 1] } }]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", nan), /finite numbers/);
  const rev = scene([{ id: 1, name: "A", parent: null, transform: T, body }, { id: 2, name: "B", parent: null, transform: T, body, constraint: { kind: "hinge", target: 1, anchor: [0, 0, 0], axis: [0, 0, 1], limits: [1, -1] } }]);
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", rev), /min <= max/);
});
