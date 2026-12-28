// Physics debug view on the real Jolt world: every body is listed with pose, velocity and activity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

test("debugBodies lists every body with its pose and velocity, and a falling body moves down", async () => {
  const w = await createWorld3D();
  const h = w.addBody({ shape: "sphere", radius: 0.5, position: [0, 10, 0] });
  const floor = w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const before = w.debugBodies().find((b) => b.handle === h).position[1];
  for (let i = 0; i < 30; i++) w.step(1 / 60);
  const list = w.debugBodies();
  assert.equal(list.length, 2, "both bodies are listed, the static floor included");
  const ball = list.find((b) => b.handle === h);
  assert.ok(ball.position[1] < before, "the ball fell");
  assert.ok(ball.linearVelocity[1] < 0, "its downward velocity is reported");
  assert.equal(typeof ball.active, "boolean");
  assert.equal(list.find((b) => b.handle === floor).position[1], -0.5, "the static floor did not move");
  w.destroy();
});

test("debugBodies is read-only: calling it does not move anything", async () => {
  const w = await createWorld3D();
  const h = w.addBody({ shape: "sphere", radius: 0.5, position: [0, 3, 0] });
  const a = JSON.stringify(w.debugBodies());
  w.debugBodies();
  assert.equal(JSON.stringify(w.debugBodies()), a);
  assert.equal(w.getPose(h).position[1], 3);
  w.destroy();
});
