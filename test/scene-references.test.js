// Entity references survive save and load: ids are remapped to the new entities, dangling
// references fail the load before anything is created, and registered custom components round-trip.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { World } from "../dist/core/ecs.js";
import { loadWorldFromScene, serializeWorld, registerComponent, unregisterComponent } from "../dist/core/scene.js";

afterEach(() => { unregisterComponent("Follow"); unregisterComponent("Squad"); unregisterComponent("Health"); });

test("a reference to another entity points at that entity after reload, even with shifted ids", () => {
  registerComponent("Follow", { entityFields: ["target"] });
  const w = new World();
  const leader = w.createEntity("leader");
  const follower = w.createEntity("follower");
  w.add(follower, "Follow", { target: leader, speed: 2 });
  const saved = serializeWorld(w);

  const w2 = new World();
  w2.createEntity("unrelated");        // shifts every new id
  const map = loadWorldFromScene(w2, saved);
  const newFollower = map.get(follower);
  const newLeader = map.get(leader);
  assert.equal(w2.get(newFollower, "Follow").target, newLeader, "reference follows the remapped leader");
  assert.equal(w2.get(newFollower, "Follow").speed, 2, "other fields are kept");
});

test("array references are remapped element by element", () => {
  registerComponent("Squad", { entityFields: ["members[]"] });
  const w = new World();
  const a = w.createEntity("a");
  const b = w.createEntity("b");
  const lead = w.createEntity("lead");
  w.add(lead, "Squad", { members: [a, b] });
  const w2 = new World();
  const m2 = loadWorldFromScene(w2, serializeWorld(w));
  assert.deepEqual(w2.get(m2.get(lead), "Squad").members, [m2.get(a), m2.get(b)]);
});

test("a dangling reference fails the load and creates no entities", () => {
  registerComponent("Follow", { entityFields: ["target"] });
  const scene = {
    format: "winter-scene", version: 1,
    entities: [
      { id: 1, components: { Name: { name: "ok" } } },
      { id: 2, components: { Follow: { target: 99 } } },
    ],
  };
  const w = new World();
  assert.throws(() => loadWorldFromScene(w, scene), /references missing entity 99/);
  assert.equal(w.alive.size, 0);
});

test("a custom component is rejected until it is registered, then round-trips", () => {
  const w = new World();
  const e = w.createEntity("x");
  w.add(e, "Health", { hp: 3 });
  const saved = serializeWorld(w);
  assert.throws(() => loadWorldFromScene(new World(), saved), /Unknown component "Health"/);
  registerComponent("Health");
  const w2 = new World();
  const map = loadWorldFromScene(w2, saved);
  assert.deepEqual(w2.get(map.get(e), "Health"), { hp: 3 });
});

test("a built-in component name cannot be registered over", () => {
  assert.throws(() => registerComponent("Transform"), /built-in/);
});
