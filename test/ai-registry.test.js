// Shared AI tool registry: permissions, approval, conflicts between clients, rollback on failed save,
// unified undo, input validation and the audit log. Pure Node, no GPU or editor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SceneStore, ToolRegistry } from "../dist/ai/registry.js";
import { sceneTools } from "../dist/ai/scene-tools.js";

const emptyScene = () => ({ formatVersion: 1, nextId: 1, entities: [] });
const LOCAL = { id: "local-model", scopes: ["read", "write"] };
const REMOTE = { id: "chatgpt-remote", scopes: ["read"] };
const yes = () => true;

function setup({ approve = yes, persist, live } = {}) {
  const store = new SceneStore(emptyScene(), persist);
  const reg = new ToolRegistry(store, approve, live);
  for (const t of sceneTools) reg.register(t);
  return { store, reg };
}

test("a remote client sees and uses only read tools", async () => {
  const { reg } = setup();
  assert.ok(reg.list(REMOTE).every((t) => t.kind === "read"), "no write tools listed");
  const r = await reg.call(REMOTE, "entity_create", { name: "x" });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "denied");
});

test("a write needs approval: a refused change is not applied", async () => {
  const { reg, store } = setup({ approve: () => false });
  const r = await reg.call(LOCAL, "entity_create", { name: "Crate" });
  assert.equal(r.error.code, "not_approved");
  assert.equal(store.read().scene.entities.length, 0);
});

test("an approved write commits, bumps the version and is in the audit log", async () => {
  const { reg, store } = setup();
  const r = await reg.call(LOCAL, "entity_create", { name: "Crate", position: [1, 2, 3] });
  assert.equal(r.ok, true);
  assert.equal(store.read().scene.entities[0].name, "Crate");
  assert.equal(store.version, 2);
  assert.equal(reg.audit().at(-1).ok, true);
});

test("two clients: a write planned on an old version is refused, not silently applied", async () => {
  // While client A waits for approval, client B commits. A's plan was made on the old version.
  let raced = false;
  const approve = async (req) => {
    if (req.client === "A" && !raced) {
      raced = true;
      const r = await reg.call({ id: "B", scopes: ["read", "write"], autoApprove: true }, "entity_create", { name: "from B" });
      assert.equal(r.ok, true);
    }
    return true;
  };
  const store = new SceneStore(emptyScene());
  const reg = new ToolRegistry(store, approve);
  for (const t of sceneTools) reg.register(t);
  const res = await reg.call({ id: "A", scopes: ["read", "write"] }, "entity_create", { name: "from A" });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, "conflict");
  const names = store.read().scene.entities.map((e) => e.name);
  assert.deepEqual(names, ["from B"], "only B's change is in the scene");
});

test("a failed save rolls the scene back and reports persist_failed", async () => {
  const { reg, store } = setup({ persist: () => { throw new Error("disk full"); } });
  const r = await reg.call(LOCAL, "entity_create", { name: "Lost" });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "persist_failed");
  assert.equal(store.read().scene.entities.length, 0, "scene is unchanged after the failed save");
  assert.equal(store.version, 1);
});

test("undo reverts the last change even when another client made it", async () => {
  const { reg, store } = setup();
  await reg.call(LOCAL, "entity_create", { name: "First" });
  const other = { id: "other-local", scopes: ["read", "write"], autoApprove: true };
  await reg.call(other, "entity_create", { name: "Second" });
  assert.equal(store.read().scene.entities.length, 2);
  const u = await reg.undo(LOCAL);
  assert.equal(u.ok, true);
  assert.equal(u.data.by, "other-local");
  assert.deepEqual(store.read().scene.entities.map((e) => e.name), ["First"]);
});

test("invalid input is rejected with a readable message", async () => {
  const { reg } = setup();
  const bad = await reg.call(LOCAL, "entity_set_physics", { id: 1, shape: "cube", dynamic: true });
  assert.equal(bad.error.code, "invalid_input");
  assert.match(bad.error.message, /shape must be one of/);
  const asset = await reg.call(LOCAL, "asset_place", { path: "../secret.glb" });
  assert.equal(asset.error.code, "invalid_input");
});

test("a change to a missing entity is refused and nothing is written", async () => {
  const { reg, store } = setup();
  const r = await reg.call(LOCAL, "entity_set_transform", { id: 99, position: [0, 0, 0] });
  assert.equal(r.error.code, "invalid_input");
  assert.equal(store.version, 1);
});

test("component, physics and animation writes land on the entity", async () => {
  const { reg, store } = setup();
  await reg.call(LOCAL, "entity_create", { name: "Ball" });
  await reg.call(LOCAL, "entity_set_physics", { id: 1, shape: "sphere", dynamic: true, mass: 2, radius: 0.3 });
  // A material write uses the PascalCase name an AI client would naturally send; it lands on the
  // canonical lower-case field the backend validates.
  await reg.call(LOCAL, "entity_set_component", { id: 1, type: "Material", data: { color: [1, 0, 0] } });
  await reg.call(LOCAL, "entity_set_component", { id: 1, type: "Mesh", data: { path: "assets/ball.glb" } });
  await reg.call(LOCAL, "entity_set_animation", { id: 1, skeleton: "assets/rig.ozz", clip: "assets/roll.ozz" });
  const e = store.read().scene.entities[0];
  assert.deepEqual(e.body, { motion: "dynamic", shape: "sphere", mass: 2, radius: 0.3 });
  assert.deepEqual(e.material.color, [1, 0, 0]);
  assert.equal(e.mesh, "assets/ball.glb");
  assert.deepEqual(e.animation, { skeleton: "assets/rig.ozz", clip: "assets/roll.ozz" });
  assert.equal("components" in e, false, "nothing in the engine or the backend reads a components map");
});

test("an animation write without a skeleton or a mesh is refused, matching the backend", async () => {
  const { reg } = setup();
  await reg.call(LOCAL, "entity_create", { name: "Ghost" });
  const noMesh = await reg.call(LOCAL, "entity_set_animation", { id: 1, skeleton: "assets/rig.ozz", clip: "assets/roll.ozz" });
  assert.equal(noMesh.ok, false);
  assert.match(noMesh.error.message, /mesh/);
  await reg.call(LOCAL, "entity_set_component", { id: 1, type: "mesh", data: { path: "assets/ghost.glb" } });
  const noSkel = await reg.call(LOCAL, "entity_set_animation", { id: 1, clip: "assets/roll.ozz" });
  assert.equal(noSkel.ok, false);
  assert.match(noSkel.error.message, /skeleton/);
});

test("asset placement picks the component from the file type", async () => {
  const { reg, store } = setup();
  await reg.call(LOCAL, "asset_place", { path: "assets/hero.glb" });
  await reg.call(LOCAL, "asset_place", { path: "assets/theme.ogg" });
  const [a, b] = store.read().scene.entities;
  assert.equal(a.mesh, "assets/hero.glb");
  assert.equal(b.audio, "assets/theme.ogg");
  assert.equal("components" in a, false);
});

test("runtime inspection says so when no live game is attached", async () => {
  const { reg } = setup();
  const r = await reg.call(LOCAL, "runtime_inspect", {});
  assert.equal(r.ok, false);
  assert.match(r.error.message, /no live runtime/);
  const withLive = setup({ live: { entities: () => [{ id: 7, name: "Hero" }] } }).reg;
  const ok = await withLive.call(LOCAL, "runtime_inspect", {});
  assert.deepEqual(ok.data.entities, [{ id: 7, name: "Hero" }]);
});

test("the audit log records denied, refused and successful calls in order", async () => {
  const { reg } = setup({ approve: () => false });
  await reg.call(REMOTE, "entity_create", { name: "x" });
  await reg.call(LOCAL, "entity_create", { name: "y" });
  const log = reg.audit();
  assert.deepEqual(log.map((e) => e.ok), [false, false]);
  assert.equal(log[0].client, "chatgpt-remote");
  assert.equal(log[1].seq, 2);
});

test("a tool cannot be registered twice, and a write tool must have a plan", () => {
  const { reg } = setup();
  assert.throws(() => reg.register(sceneTools[0]), /already registered/);
  assert.throws(() => reg.register({ name: "bad", kind: "write", parse: (i) => i }), /needs a plan/);
});

test("an approval carries the scene version and an operation hash that differs for different operations", async () => {
  const seen = [];
  const store = new SceneStore(emptyScene());
  const reg = new ToolRegistry(store, (req) => { seen.push(req); return true; });
  for (const t of sceneTools) reg.register(t);
  await reg.call(LOCAL, "entity_create", { name: "A" });
  await reg.call(LOCAL, "entity_create", { name: "B" });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].version, 1);
  assert.equal(seen[1].version, 2, "the second approval is for the newer version");
  assert.match(seen[0].opHash, /^[0-9a-f]{64}$/);
  assert.notEqual(seen[0].opHash, seen[1].opHash, "different operations get different hashes");
});

test("the same operation planned on the same version hashes the same", async () => {
  const seen = [];
  const store = new SceneStore(emptyScene());
  const reg = new ToolRegistry(store, (req) => { seen.push(req.opHash); return false; });
  for (const t of sceneTools) reg.register(t);
  await reg.call(LOCAL, "entity_create", { name: "Same" });
  await reg.call(LOCAL, "entity_create", { name: "Same" });
  assert.equal(seen[0], seen[1], "identical operations on identical scenes share a hash");
});
