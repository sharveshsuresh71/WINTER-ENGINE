import { test } from "node:test";
import assert from "node:assert/strict";
import { World } from "../dist/core/ecs.js";
import { FixedLoop } from "../dist/core/loop.js";
import { ResourceManager } from "../dist/core/resources.js";
import { InputState } from "../dist/core/input.js";
import { serializeWorld, loadWorldFromScene } from "../dist/core/scene.js";

test("ECS: create, query, destroy", () => {
  const w = new World();
  const a = w.createEntity("a");
  const b = w.createEntity("b");
  w.add(a, "Transform", { x: 1 });
  w.add(b, "Transform", { x: 2 });
  w.add(b, "Mesh", { file: "m.glb" });
  assert.deepEqual(w.query("Transform").sort(), [a, b].sort());
  assert.deepEqual(w.query("Transform", "Mesh"), [b]);
  w.destroyEntity(a);
  assert.deepEqual(w.query("Transform"), [b]);
  assert.throws(() => w.add(a, "Transform", {}));
});

test("ECS: a failing system reports its name", () => {
  const w = new World();
  w.addSystem("boom", () => { throw new Error("bad"); });
  assert.throws(() => w.update(1 / 60), /System "boom" failed: bad/);
});

test("FixedLoop runs exact fixed steps and clamps long frames", () => {
  let updates = 0;
  const loop = new FixedLoop({ step: 0.1, maxFrame: 0.5, update: () => updates++ });
  assert.equal(loop.frame(0.25), 2);
  assert.equal(updates, 2);
  assert.equal(loop.frame(10), 5); // clamped to 0.5s
});

test("ResourceManager caches, refcounts and reports load errors", async () => {
  const rm = new ResourceManager();
  let loads = 0;
  const load = async () => { loads++; return { data: 1 }; };
  const a = await rm.acquire("x", load);
  const b = await rm.acquire("x", load);
  assert.equal(a, b);
  assert.equal(loads, 1);
  assert.equal(rm.release("x"), false);
  assert.equal(rm.release("x"), true);
  assert.equal(rm.has("x"), false);
  await assert.rejects(rm.acquire("bad", async () => { throw new Error("nope"); }), /Failed to load "bad": nope/);
  assert.equal(rm.has("bad"), false);
});

test("InputState maps keys, gamepad and analogue move", () => {
  const i = new InputState();
  i.keyDown("KeyW");
  assert.ok(i.down("forward"));
  assert.deepEqual(i.move(), [0, -1]);
  i.keyUp("KeyW");
  i.setGamepad([], [0.5, 0, 0, 0]);
  assert.deepEqual(i.move(), [0.5, 0]);
  i.setGamepad([1], [0, 0]);
  assert.ok(i.down("jump"));
  assert.throws(() => i.down("fly"), /Unknown action/);
});

test("Scene save and load round-trips entities and components", () => {
  const w = new World();
  const e = w.createEntity("hero");
  w.add(e, "Transform", { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  const scene = JSON.parse(JSON.stringify(serializeWorld(w)));
  const w2 = new World();
  const map = loadWorldFromScene(w2, scene);
  const newId = map.get(e);
  assert.equal(w2.get(newId, "Name").name, "hero");
  assert.deepEqual(w2.get(newId, "Transform").position, [1, 2, 3]);
});

test("Scene loader rejects unknown components and wrong format", () => {
  assert.throws(() => loadWorldFromScene(new World(), { format: "other", version: 1, entities: [] }));
  const bad = { format: "winter-scene", version: 1, entities: [{ id: 1, components: { Gravity: {} } }] };
  assert.throws(() => loadWorldFromScene(new World(), bad), /Unknown component "Gravity"/);
});
