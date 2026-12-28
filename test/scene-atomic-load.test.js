// Scene loading is all-or-nothing: a malformed scene changes nothing, and a load that fails
// partway removes what it created. Runs against the compiled dist/ build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { World } from "../dist/core/ecs.js";
import { loadWorldFromScene, validateScene, serializeWorld } from "../dist/core/scene.js";

const good = (id, name) => ({ id, components: { Name: { name } } });
const scene = (entities) => ({ format: "winter-scene", version: 1, entities });

test("a scene with an unknown component is rejected before any entity is created", () => {
  const w = new World();
  w.createEntity("keep");
  const bad = scene([good(1, "a"), { id: 2, components: { Mystery: {} } }]);
  assert.throws(() => loadWorldFromScene(w, bad), /Unknown component "Mystery"/);
  assert.equal(w.alive.size, 1, "only the pre-existing entity remains");
});

test("duplicate entity ids are rejected up front", () => {
  assert.throws(() => validateScene(scene([good(1, "a"), good(1, "b")])), /more than once/);
});

test("an entity without a components object is rejected", () => {
  assert.throws(() => validateScene(scene([{ id: 1 }])), /no components object/);
});

test("a component that is not an object is rejected", () => {
  assert.throws(() => validateScene(scene([{ id: 1, components: { Name: "x" } }])), /not an object/);
});

test("a failure during cloning rolls back every entity the load created", () => {
  const w = new World();
  const fn = () => 1;
  const s = scene([good(1, "ok"), { id: 2, components: { Name: { name: "bad", cb: fn } } }]);
  assert.throws(() => loadWorldFromScene(w, s));
  assert.equal(w.alive.size, 0, "no partial entities remain after a failed load");
});

test("a valid scene still round-trips exactly", () => {
  const w = new World();
  const a = w.createEntity("alpha");
  w.add(a, "Transform", { position: [1, 2, 3] });
  const saved = serializeWorld(w);
  const w2 = new World();
  const map = loadWorldFromScene(w2, saved);
  assert.equal(w2.alive.size, 1);
  assert.deepEqual(w2.get(map.get(a), "Transform"), { position: [1, 2, 3] });
});
