// Editor command layer on the state.scene shape: commands validate, return success or failure, never
// mutate their input, and share one undo history with source tracking (user vs AI client).
//
// The schema these commands produce is the BACKEND's schema: top-level entity fields (mesh, texture,
// material, body, character, terrain, animation), validated by desktop-electron/backend/project.cjs.
// The last group of tests pushes real command output through the real backend save/load so a command
// that writes something the engine ignores fails here, not silently in the editor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import * as C from "../desktop/ui/scene-commands.js";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");

const empty = () => ({ formatVersion: 1, nextId: 1, entities: [] });
const T = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

function freshProject(label = "winter-commands-") {
  const root = join(mkdtempSync(join(tmpdir(), label)), "game");
  project.createProject(root, "Command test");
  return root;
}

test("create, transform, mesh, material, physics and animation each succeed", () => {
  let s = empty();
  const made = C.createEntity(s, { name: "Crate", position: [1, 0, 0] });
  assert.equal(made.ok, true); s = made.scene;
  s = C.setTransform(s, made.id, { scale: [2, 2, 2] }).scene;
  s = C.setMesh(s, made.id, "assets/crate.glb").scene;
  s = C.setMaterial(s, made.id, { color: [1, 0, 0] }).scene;
  s = C.setPhysics(s, made.id, { shape: "box", dynamic: true, mass: 3, halfExtents: [0.5, 0.5, 0.5] }).scene;
  s = C.setAnimation(s, made.id, { skeleton: "assets/rig.ozz", clip: "assets/idle.ozz" }).scene;
  const e = s.entities[0];
  assert.deepEqual(e.transform.scale, [2, 2, 2]);
  assert.equal(e.mesh, "assets/crate.glb");
  assert.deepEqual(e.material.color, [1, 0, 0]);
  assert.equal(e.body.mass, 3);
  assert.equal(e.body.motion, "dynamic");
  assert.deepEqual(e.animation, { skeleton: "assets/rig.ozz", clip: "assets/idle.ozz" });
});

test("commands write the top-level schema, never a components map", () => {
  let s = C.createEntity(empty(), { name: "A" }).scene;
  s = C.setMesh(s, 1, "assets/a.glb").scene;
  s = C.setPhysics(s, 1, { shape: "sphere", dynamic: false, mass: 1, radius: 0.4 }).scene;
  s = C.setMaterial(s, 1, { color: [0, 1, 0] }).scene;
  for (const e of s.entities) {
    assert.equal("components" in e, false, `entity ${e.id} must not carry a components map the engine never reads`);
  }
  assert.equal(s.entities[0].mesh, "assets/a.glb");
  assert.equal(s.entities[0].body.motion, "static");
  assert.equal(s.entities[0].material.color[1], 1);
});

test("invalid values are rejected with a reason, and the scene is unchanged", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  const bad = C.setTransform(s, 1, { scale: [0, 1, 1] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /positive/);
  assert.equal(C.setPhysics(s, 1, { shape: "cube", dynamic: true }).ok, false);
  assert.equal(C.setTexture(s, 1, "../secret.png").ok, false);
  assert.equal(C.createEntity(s, { name: "B", parent: 42 }).ok, false);
});

test("an unknown component type is refused instead of written", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  const r = C.setComponent(s, 1, "Nonsense", { a: 1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown component/);
  assert.equal("Nonsense" in s.entities[0], false);
});

test("commands never mutate the input scene", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  const snapshot = JSON.stringify(s);
  C.setTransform(s, 1, { position: [9, 9, 9] });
  C.setMaterial(s, 1, { color: [0, 0, 1] });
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

// ---- the commands must produce scenes the real backend accepts ------------------------------------

test("a scene built entirely from commands saves and loads through the real backend", () => {
  const root = freshProject();
  let s = empty();
  const a = C.createEntity(s, { name: "Floor", position: [0, 0, 0] });
  s = a.scene;
  s = C.setMesh(s, a.id, "assets/floor.glb").scene;
  s = C.setPhysics(s, a.id, { motion: "static", shape: "box", halfExtents: [5, 0.5, 5], mass: 1 }).scene;

  const b = C.createEntity(s, { name: "Crate", position: [0, 2, 0] });
  s = b.scene;
  s = C.setMesh(s, b.id, "assets/crate.glb").scene;
  s = C.setTexture(s, b.id, "assets/crate.png").scene;
  s = C.setMaterial(s, b.id, { color: [0.8, 0.2, 0.2], metallic: 0.4, roughness: 0.6 }).scene;
  s = C.setPhysics(s, b.id, { shape: "sphere", dynamic: true, mass: 2, radius: 0.3 }).scene;

  const c = C.createEntity(s, { name: "Hero", position: [0, 1, 0] });
  s = c.scene;
  s = C.setMesh(s, c.id, "assets/hero.glb").scene;
  s = C.setCharacter(s, c.id, { radius: 0.4, halfHeight: 0.5, moveSpeed: 5, jumpSpeed: 6 }).scene;
  s = C.setAnimation(s, c.id, { skeleton: "assets/hero-rig.ozz", clip: "assets/walk.ozz" }).scene;

  const t = C.createEntity(s, { name: "Ground", position: [0, 0, 0] });
  s = t.scene;
  s = C.setTerrain(s, t.id, { size: [40, 40], resolution: 32, height: 3, seed: 1 }).scene;

  project.saveScene(root, "scenes/main.scene.json", s);
  const loaded = project.loadScene(root, "scenes/main.scene.json");
  assert.equal(loaded.entities.length, 4);
  const byName = Object.fromEntries(loaded.entities.map((e) => [e.name, e]));
  assert.equal(byName.Floor.body.motion, "static");
  assert.equal(byName.Crate.body.shape, "sphere");
  assert.equal(byName.Crate.material.metallic, 0.4);
  assert.equal(byName.Crate.texture, "assets/crate.png");
  assert.equal(byName.Hero.character.moveSpeed, 5);
  assert.deepEqual(byName.Hero.animation, { skeleton: "assets/hero-rig.ozz", clip: "assets/walk.ozz" });
  assert.equal(byName.Ground.terrain.resolution, 32);
});

test("an animation without a skeleton is refused, and with a skeleton the backend accepts it", () => {
  let s = C.createEntity(empty(), { name: "Rig" }).scene;
  s = C.setMesh(s, 1, "assets/rig.glb").scene;
  const noSkel = C.setAnimation(s, 1, { clip: "assets/idle.ozz" });
  assert.equal(noSkel.ok, false);
  assert.match(noSkel.error, /skeleton/);

  const clipOnly = C.setAnimation(s, 1, { skeleton: "assets/rig.ozz", clip: "not-assets/idle.ozz" });
  assert.equal(clipOnly.ok, false, "clip must live under assets/");

  const ok = C.setAnimation(s, 1, { skeleton: "assets/rig.ozz", clip: "assets/idle.ozz" });
  assert.equal(ok.ok, true);

  // The same scene must survive the backend, which requires both fields and a mesh on the entity.
  const root = freshProject("winter-anim-");
  project.saveScene(root, "scenes/main.scene.json", { formatVersion: 1, name: "Main", nextId: ok.scene.nextId, entities: ok.scene.entities });
  const loaded = project.loadScene(root, "scenes/main.scene.json");
  assert.deepEqual(loaded.entities[0].animation, { skeleton: "assets/rig.ozz", clip: "assets/idle.ozz" });
});

test("the half-written animation the inspector used to produce is unsavable, and the command layer refuses it", () => {
  // The inspector let the user pick a skeleton without a clip and wrote `{ skeleton, clip: "" }`,
  // and clearing a dropdown wrote `skeleton: null`. project.cjs validateAnimation requires BOTH to
  // be non-empty assets/*.ozz strings, so those scenes could not be saved at all.
  const root = freshProject("winter-anim-bad-");
  const bad = {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Rig", parent: null, transform: T, mesh: "assets/rig.glb", animation: { skeleton: "assets/rig.ozz", clip: "" } }],
  };
  // The real refusal, from safeRelative inside validateAnimation: an empty clip is not a path.
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", bad), /empty or NUL path/);

  const nullSkel = {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Rig", parent: null, transform: T, mesh: "assets/rig.glb", animation: { skeleton: null, clip: "assets/idle.ozz" } }],
  };
  assert.throws(() => project.saveScene(root, "scenes/main.scene.json", nullSkel));

  // The command layer refuses the same shapes, so the editor cannot commit them.
  let s = C.createEntity(empty(), { name: "Rig" }).scene;
  s = C.setMesh(s, 1, "assets/rig.glb").scene;
  assert.equal(C.setAnimation(s, 1, { skeleton: "assets/rig.ozz", clip: "" }).ok, false);
  assert.equal(C.setAnimation(s, 1, { skeleton: null, clip: "assets/idle.ozz" }).ok, false);
  assert.equal(C.setAnimation(s, 1, { skeleton: "", clip: "" }).ok, false);
});

test("clearing an animation or a mesh removes the field rather than writing null", () => {
  let s = C.createEntity(empty(), { name: "Rig" }).scene;
  s = C.setMesh(s, 1, "assets/rig.glb").scene;
  s = C.setAnimation(s, 1, { skeleton: "assets/rig.ozz", clip: "assets/idle.ozz" }).scene;
  assert.equal(s.entities[0].animation.clip, "assets/idle.ozz");

  const cleared = C.removeComponent(s, 1, "animation");
  assert.equal(cleared.ok, true);
  assert.equal("animation" in cleared.scene.entities[0], false, "the field is gone, not set to null");

  const noMesh = C.removeComponent(cleared.scene, 1, "mesh");
  assert.equal(noMesh.ok, true);
  assert.equal("mesh" in noMesh.scene.entities[0], false);

  // Removing a field that is not there is a clean refusal, not a crash.
  assert.equal(C.removeComponent(noMesh.scene, 1, "animation").ok, false);
});

test("an animation on an entity with no mesh is refused, matching the backend", () => {
  const s = C.createEntity(empty(), { name: "Ghost" }).scene;
  const r = C.setAnimation(s, 1, { skeleton: "assets/rig.ozz", clip: "assets/idle.ozz" });
  assert.equal(r.ok, false);
  assert.match(r.error, /mesh/);
});

test("physics shape rules match the backend: box needs halfExtents, capsule needs radius and halfHeight", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  assert.match(C.setPhysics(s, 1, { shape: "box", dynamic: true }).error, /halfExtents/);
  assert.match(C.setPhysics(s, 1, { shape: "sphere", dynamic: true }).error, /radius/);
  assert.match(C.setPhysics(s, 1, { shape: "capsule", dynamic: true, radius: 0.3 }).error, /halfHeight/);
  assert.match(C.setPhysics(s, 1, { shape: "box", motion: "rolling", halfExtents: [1, 1, 1] }).error, /motion/);
  const ok = C.setPhysics(s, 1, { shape: "capsule", dynamic: true, radius: 0.3, halfHeight: 0.5 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.scene.entities[0].body, { motion: "dynamic", shape: "capsule", mass: 1, radius: 0.3, halfHeight: 0.5 });
});

test("giving a physics body to a child entity reparents it to the root, as the backend requires", () => {
  let s = C.createEntity(empty(), { name: "Parent" }).scene;
  const child = C.createEntity(s, { name: "Child", parent: 1 });
  s = child.scene;
  const r = C.setPhysics(s, child.id, { shape: "box", dynamic: true, halfExtents: [1, 1, 1] });
  assert.equal(r.ok, true);
  assert.equal(r.reparentedFrom, 1);
  assert.equal(r.scene.entities.find((e) => e.id === child.id).parent, null);
});

test("material values out of range are refused, matching environment.cjs", () => {
  const s = C.createEntity(empty(), { name: "A" }).scene;
  assert.match(C.setMaterial(s, 1, { color: [0, 0, 2] }).error, /between 0 and 1/);
  assert.match(C.setMaterial(s, 1, { metallic: 5 }).error, /metallic/);
  assert.match(C.setMaterial(s, 1, { roughness: -1 }).error, /roughness/);
  assert.match(C.setMaterial(s, 1, { emissive: [0, 0, 100] }).error, /emissive/);
});

test("setComponent routes to the typed command and the result is backend-valid", () => {
  const root = freshProject("winter-comp-");
  let s = C.createEntity(empty(), { name: "A" }).scene;
  s = C.setComponent(s, 1, "mesh", { path: "assets/a.glb" }).scene;
  assert.equal(s.entities[0].mesh, "assets/a.glb");
  s = C.setComponent(s, 1, "body", { shape: "sphere", dynamic: true, mass: 1, radius: 0.25 }).scene;
  project.saveScene(root, "scenes/main.scene.json", s);
  const loaded = project.loadScene(root, "scenes/main.scene.json");
  assert.equal(loaded.entities[0].mesh, "assets/a.glb");
  assert.equal(loaded.entities[0].body.radius, 0.25);
});

test("a command that used to write a components map now writes a field the engine reads", () => {
  // Regression guard for the root defect: the editor used to store edits under `components`, which
  // nothing in the engine or the backend reads, so every AI and inspector edit was silently ignored.
  const s = C.createEntity(empty(), { name: "A" }).scene;
  const withMesh = C.setMesh(s, 1, "assets/a.glb").scene;
  assert.equal(withMesh.entities[0].mesh, "assets/a.glb");
  assert.equal("components" in withMesh.entities[0], false);
  assert.deepEqual(Object.keys(withMesh.entities[0]).filter((k) => k === "components"), []);
});
