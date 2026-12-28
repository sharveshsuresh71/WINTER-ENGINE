// Constraints in a play session: a scene entity's constraint joins its body to the target's body, and a
// missing target body is reported. Real Jolt world, no mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaySession } from "../dist/game/runtime/play-session.js";
import { createWorld3D } from "../dist/physics/world3d.js";

const T = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
const createWorld = (opts) => createWorld3D(opts);

test("a hinge constraint on a scene entity joins it to its target and the pendulum keeps its arm", async () => {
  const entities = [
    { id: 1, name: "Pivot", hasParent: false, body: { motion: "static", shape: "box", halfExtents: [0.1, 0.1, 0.1] }, position: [0, 5, 0], rotation: T.rotation, scale: [1, 1, 1] },
    { id: 2, name: "Bob", hasParent: false, body: { motion: "dynamic", shape: "sphere", radius: 0.2 }, position: [2, 5, 0], rotation: T.rotation, scale: [1, 1, 1],
      constraint: { kind: "hinge", target: 1, anchor: [0, 5, 0], axis: [0, 0, 1] } },
  ];
  const s = await PlaySession.start(entities, { createWorld });
  assert.equal(s.world.constraintCount(), 1);
  for (let i = 0; i < 120; i++) s.step(1 / 60);
  // Bob is the dynamic body; the pivot is static and stays at (0,5,0).
  const bob = s.world.debugBodies().find((b) => b.position[0] !== 0 || b.position[1] !== 5);
  const dx = bob.position[0], dy = bob.position[1] - 5;
  assert.ok(Math.abs(Math.hypot(dx, dy) - 2) < 0.1, `bob stays 2 m from the pivot (${Math.hypot(dx, dy).toFixed(3)})`);
  s.stop();
});

test("a constraint whose target has no body is reported as an error, not silently dropped", async () => {
  const entities = [
    { id: 2, name: "Bob", hasParent: false, body: { motion: "dynamic", shape: "sphere", radius: 0.2 }, position: [2, 5, 0], rotation: T.rotation, scale: [1, 1, 1],
      constraint: { kind: "hinge", target: 99, anchor: [0, 5, 0], axis: [0, 0, 1] } },
  ];
  await assert.rejects(() => PlaySession.start(entities, { createWorld }), /targets entity 99, which has no body/);
});

test("a constraint on an entity with no body is reported as an error", async () => {
  const entities = [
    { id: 1, name: "Floaty", hasParent: false, body: undefined, character: undefined, position: [0, 0, 0], rotation: T.rotation, scale: [1, 1, 1],
      constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 0, 1] } },
  ];
  await assert.rejects(() => PlaySession.start(entities, { createWorld }), /needs a body on the same entity/);
});
