// Long-running physics: bodies and characters are created and removed for thousands of steps.
// Checks that the body count, the event queue and the constraint count stay bounded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

test("spawn and remove churn for 3000 steps keeps body count and event queue bounded", async () => {
  const w = await createWorld3D({ fixedTimestep: 1 / 60 });
  const live = [];
  let maxBodies = 0;
  for (let frame = 0; frame < 3000; frame++) {
    if (frame % 10 === 0) {
      const h = w.addBody({ shape: "sphere", radius: 0.2, position: [(frame % 7) * 0.1, 8, 0] });
      live.push(h);
    }
    if (live.length > 20) w.removeBody(live.shift());
    w.step(1 / 60);
    maxBodies = Math.max(maxBodies, w.bodyCount());
    if (frame % 500 === 0) w.drainEvents();
  }
  assert.ok(maxBodies <= 22, `body count stayed bounded (max ${maxBodies})`);
  assert.equal(w.bodyCount(), live.length, "bodyCount matches the bodies still alive");
  const stats = w.eventStats();
  assert.ok(stats.queued <= 4096, `event queue within its cap (${stats.queued})`);
  w.destroy();
});

test("constraints are removed with their bodies during churn", async () => {
  const w = await createWorld3D({ fixedTimestep: 1 / 60 });
  for (let i = 0; i < 200; i++) {
    const a = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 5, 0], dynamic: false });
    const b = w.addBody({ shape: "sphere", radius: 0.2, position: [1, 5, 0] });
    w.addConstraint({ kind: "hinge", a, b, anchor: [0, 5, 0], axis: [0, 0, 1] });
    w.step(1 / 60);
    w.removeBody(a);
    w.removeBody(b);
  }
  assert.equal(w.constraintCount(), 0, "no constraint outlives its bodies");
  assert.equal(w.bodyCount(), 0);
  w.destroy();
});
