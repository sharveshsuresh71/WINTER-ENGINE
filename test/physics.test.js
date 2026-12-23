import { test } from "node:test";
import assert from "node:assert/strict";
import { createPhysicsWorld } from "../dist/physics/jolt-world.js";

test("a dynamic sphere falls and rests on a static floor", async () => {
  const world = await createPhysicsWorld();
  world.addBody({ shape: "box", size: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const ball = world.addBody({ shape: "sphere", size: [0.5], position: [0, 5, 0] });
  for (let i = 0; i < 300; i++) world.step(1 / 60);
  const [, y] = world.getPosition(ball);
  // Floor top is y=0, ball radius 0.5 -> resting centre near y=0.5.
  assert.ok(y > 0.4 && y < 0.6, `ball rests at y=${y}`);
  world.destroy();
});

test("static bodies do not move under gravity", async () => {
  const world = await createPhysicsWorld();
  const floor = world.addBody({ shape: "box", size: [5, 0.5, 5], position: [1, 2, 3], dynamic: false });
  for (let i = 0; i < 60; i++) world.step(1 / 60);
  assert.deepEqual(world.getPosition(floor).map(v => Math.round(v * 1000) / 1000), [1, 2, 3]);
  world.destroy();
});

test("velocity impulses move a dynamic body", async () => {
  const world = await createPhysicsWorld({ gravity: [0, 0, 0] });
  const b = world.addBody({ shape: "box", size: [0.5, 0.5, 0.5], position: [0, 0, 0] });
  world.setLinearVelocity(b, [2, 0, 0]);
  world.step(1);
  const x = world.getPosition(b)[0];
  assert.ok(x > 1.8 && x < 2.1, `moved to x=${x}`);
  world.destroy();
});
