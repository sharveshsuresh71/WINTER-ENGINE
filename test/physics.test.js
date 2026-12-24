import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

// Migrated from the removed duplicate src/physics/jolt-world.ts. Same assertions,
// now run against the single physics API (src/physics/world3d.ts).

test("a dynamic sphere falls and rests on a static floor", async () => {
  const world = await createWorld3D();
  world.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const ball = world.addBody({ shape: "sphere", radius: 0.5, position: [0, 5, 0] });
  for (let i = 0; i < 300; i++) world.step(1 / 60);
  const y = world.getPose(ball).position[1];
  // Floor top is y=0, ball radius 0.5 -> resting centre near y=0.5.
  assert.ok(y > 0.4 && y < 0.6, `ball rests at y=${y}`);
  world.destroy();
});

test("static bodies do not move under gravity", async () => {
  const world = await createWorld3D();
  const floor = world.addBody({ shape: "box", halfExtents: [5, 0.5, 5], position: [1, 2, 3], dynamic: false });
  for (let i = 0; i < 60; i++) world.step(1 / 60);
  assert.deepEqual(world.getPose(floor).position.map(v => Math.round(v * 1000) / 1000), [1, 2, 3]);
  world.destroy();
});

test("velocity impulses move a dynamic body", async () => {
  const world = await createWorld3D({ gravity: [0, 0, 0] });
  const b = world.addBody({ shape: "box", halfExtents: [0.5, 0.5, 0.5], position: [0, 0, 0] });
  world.setLinearVelocity(b, [2, 0, 0]);
  world.step(1);
  const x = world.getPose(b).position[0];
  assert.ok(x > 1.8 && x < 2.1, `moved to x=${x}`);
  world.destroy();
});
