// Editor command layer on the state.scene shape: commands validate, return success or failure, never
// mutate their input, and share one undo history with source tracking (user vs AI client).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "../desktop/ui/scene-commands.js";

const empty = () => ({ formatVersion: 1, nextId: 1, entities: [] });

test("create, transform, component, material, physics and animation each succeed", () => {
  let s = empty();
  const made = C.createEntity(s, { name: "Crate", position: [1, 0, 0] });
  assert.equal(made.ok, true); s = made.scene;
  s = C.setTransform(s, made.id, { scale: [2, 2, 2] }).scene;
  s = C.setComponent(s, made.id, "Mesh", { path: "assets/crate.glb" }).scene;
  s = C.setMaterial(s, made.id, { color: [1, 0, 0] }).scene;
  s = C.setPhysics(s, made.id, { shape: "box", dynamic: true, mass: 3 }).scene;
  s = C.setAnimation(s, made.id, { clip: "Idle" }).scene;
  const e = s.entities[0];
  assert.deepEqual(e.transform.scale, [2, 2, 2]);
  assert.equal(e.components.Mesh.path, "assets/crate.glb");
  assert.deepEqual(e.components.Material.color, [1, 0, 0]);
  assert.equal(e.components.RigidBody.mass, 3);
  assert.equal(e.components.Animation.loop, true);
});

test("invalid values are rejected with a reason, and the scene is unchanged", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  const bad = C.setTransform(s, 1, { scale: [0, 1, 1] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /positive/);
  assert.equal(C.setPhysics(s, 1, { shape: "cube", dynamic: true }).ok, false);
  assert.equal(C.setMaterial(s, 1, { texture: "../secret.png" }).ok, false);
  assert.equal(C.createEntity(s, { name: "B", parent: 42 }).ok, false);
});

test("commands never mutate the input scene", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  const snapshot = JSON.stringify(s);
  C.setTransform(s, 1, { position: [9, 9, 9] });
  C.deleteEntity(s, 1);
  assert.equal(JSON.stringify(s), snapshot);
});

test("deleting a parent also removes its children, so the hierarchy stays valid", () => {
  let s = C.createEntity(empty(), { name: "Root" }).scene;
  s = C.createEntity(s, { name: "Child", parent: 1 }).scene;
  s = C.createEntity(s, { name: "Grandchild", parent: 2 }).scene;
  s = C.createEntity(s, { name: "Other" }).scene;
  const r = C.deleteEntity(s, 1);
  assert.deepEqual(r.removed.sort(), [1, 2, 3]);
  assert.deepEqual(r.scene.entities.map((e) => e.name), ["Other"]);
});

test("selection is validated and does not change the scene", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  assert.deepEqual(C.setSelection(s, null, 1), { ok: true, selected: 1 });
  assert.equal(C.setSelection(s, null, 99).ok, false);
  assert.equal(C.setSelection(s, null, null).selected, null);
});

test("undo and redo share one history, and record whether a user or an AI client made each change", () => {
  const h = new C.CommandHistory(empty());
  h.commit(C.createEntity(h.scene, { name: "By user" }), "user", "create");
  h.commit(C.createEntity(h.scene, { name: "By AI" }), "ai:local-model", "create");
  assert.equal(h.scene.entities.length, 2);
  const u = h.undo();
  assert.equal(u.source, "ai:local-model", "undo reverts the AI change");
  assert.deepEqual(h.scene.entities.map((e) => e.name), ["By user"]);
  const r = h.redo();
  assert.equal(r.redid, "create");
  assert.equal(h.scene.entities.length, 2);
});

test("a new edit after undo clears the redo branch", () => {
  const h = new C.CommandHistory(empty());
  h.commit(C.createEntity(h.scene, { name: "A" }), "user", "create");
  h.undo();
  assert.equal(h.canRedo(), true);
  h.commit(C.createEntity(h.scene, { name: "B" }), "user", "create");
  assert.equal(h.canRedo(), false);
});

test("a failed command is not recorded in history", () => {
  const h = new C.CommandHistory(empty());
  const r = h.commit(C.setTransform(h.scene, 9, { position: [0, 0, 0] }), "user", "move");
  assert.equal(r.ok, false);
  assert.equal(h.canUndo(), false);
});
