// Moving platforms and connected rigid bodies (batch 3, item 35): a kinematic platform carries a
// dynamic box by friction, a distance-constrained ball hangs under a moving platform and is dragged
// along, a chain of constrained boxes falls while staying connected, and removing a platform tears
// its constraints down without a crash. Real Jolt world, no mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

const T = [0, 0, 0, 1];

test("a dynamic box rides a kinematic platform that moves sideways", async () => {
  const world = await createWorld3D();
  world.addBody({ shape: "box", halfExtents: [6, 0.25, 6], motion: "static", position: [0, -0.25, 0] });
  const platform = world.addBody({ shape: "box", halfExtents: [1.5, 0.25, 1.5], motion: "kinematic", position: [0, 0.25, 0], friction: 0.9 });
  const box = world.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], motion: "dynamic", position: [0, 1.3, 0], mass: 2, friction: 0.9 });
  // Drop the box onto the platform and let it settle.
  for (let i = 0; i < 90; i++) world.step(1 / 60);
  const restX = world.getPose(box).position[0];
  const restY = world.getPose(box).position[1];
  assert.ok(restY > 0.4, `the box landed on the platform (y=${restY.toFixed(2)})`);
  // Ramp the platform to 1 m/s over half a second, then hold for another second and a half.
  for (let i = 0; i < 120; i++) {
    const v = Math.min(1, i / 30);
    world.setLinearVelocity(platform, [v, 0, 0]);
    world.step(1 / 60);
  }
  world.setLinearVelocity(platform, [0, 0, 0]);
  const pose = world.getPose(box);
  const moved = pose.position[0] - restX;
  assert.ok(moved > 0.8, `the box was carried by the platform (moved ${moved.toFixed(2)} m)`);
  assert.ok(pose.position[1] > 0.4, "the box did not fall off the platform");
  world.destroy();
});

test("a distance-constrained ball under a moving platform is dragged along and keeps the rope length", async () => {
  const world = await createWorld3D();
  const platform = world.addBody({ shape: "box", halfExtents: [1, 0.25, 1], motion: "kinematic", position: [0, 4, 0] });
  const ball = world.addBody({ shape: "sphere", radius: 0.25, motion: "dynamic", position: [1.2, 3, 0], mass: 1 });
  const start = world.getPose(ball).position;
  const ropeLength = Math.hypot(start[0] - 0, start[1] - 4, start[2] - 0);
  world.addConstraint({ kind: "distance", a: platform, b: ball, anchorA: [0, 4, 0], anchorB: [...start], minDistance: ropeLength, maxDistance: ropeLength });
  for (let i = 0; i < 30; i++) world.step(1 / 60);
  // Move the platform 2 m/s in +x for three seconds.
  for (let i = 0; i < 180; i++) {
    world.setLinearVelocity(platform, [2, 0, 0]);
    world.step(1 / 60);
  }
  world.setLinearVelocity(platform, [0, 0, 0]);
  const pp = world.getPose(platform).position;
  const bp = world.getPose(ball).position;
  const dist = Math.hypot(bp[0] - pp[0], bp[1] - pp[1], bp[2] - pp[2]);
  assert.ok(Math.abs(dist - ropeLength) < 0.2, `the rope kept its length (${dist.toFixed(3)} vs ${ropeLength.toFixed(3)})`);
  assert.ok(pp[0] > 4, `the platform moved (${pp[0].toFixed(2)} m)`);
  assert.ok(bp[0] > start[0] + 2, `the ball was dragged along (${start[0].toFixed(2)} -> ${bp[0].toFixed(2)})`);
  world.destroy();
});

test("a chain of three constrained boxes falls and stays connected", async () => {
  const world = await createWorld3D();
  world.addBody({ shape: "box", halfExtents: [6, 0.25, 6], motion: "static", position: [0, -0.25, 0] });
  // The boxes start at the links' maximum length, so the constraints hold from the first step.
  const a = world.addBody({ shape: "box", halfExtents: [0.3, 0.3, 0.3], motion: "dynamic", position: [0, 4, 0], mass: 1 });
  const b = world.addBody({ shape: "box", halfExtents: [0.3, 0.3, 0.3], motion: "dynamic", position: [0, 3.2, 0], mass: 1 });
  const c = world.addBody({ shape: "box", halfExtents: [0.3, 0.3, 0.3], motion: "dynamic", position: [0, 2.4, 0], mass: 1 });
  world.addConstraint({ kind: "distance", a, b, anchorA: [0, 4, 0], anchorB: [0, 3.2, 0], minDistance: 0.6, maxDistance: 0.8 });
  world.addConstraint({ kind: "distance", a: b, b: c, anchorA: [0, 3.2, 0], anchorB: [0, 2.4, 0], minDistance: 0.6, maxDistance: 0.8 });
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  for (let i = 0; i < 300; i++) {
    world.step(1 / 60);
    if (i % 30 === 0) {
      const pa = world.getPose(a).position;
      const pb = world.getPose(b).position;
      const pc = world.getPose(c).position;
      assert.ok(dist(pa, pb) >= 0.55 && dist(pa, pb) <= 0.85, `link 1 held at step ${i} (${dist(pa, pb).toFixed(3)})`);
      assert.ok(dist(pb, pc) >= 0.55 && dist(pb, pc) <= 0.85, `link 2 held at step ${i} (${dist(pb, pc).toFixed(3)})`);
    }
  }
  const pa = world.getPose(a).position;
  const pb = world.getPose(b).position;
  const pc = world.getPose(c).position;
  assert.ok(pa[1] < 1.5 && pb[1] < 1.5 && pc[1] < 1.5, "the chain came to rest on the floor");
  assert.ok(dist(pa, pb) <= 0.85 && dist(pb, pc) <= 0.85, "the links are still within their limits at rest");
  world.destroy();
});

test("removing a platform removes its constraints and the remaining body falls freely", async () => {
  const world = await createWorld3D();
  world.addBody({ shape: "box", halfExtents: [6, 0.25, 6], motion: "static", position: [0, -0.25, 0] });
  const platform = world.addBody({ shape: "box", halfExtents: [1, 0.25, 1], motion: "kinematic", position: [0, 2, 0] });
  const ball = world.addBody({ shape: "sphere", radius: 0.3, motion: "dynamic", position: [0, 1, 0], mass: 1 });
  world.addConstraint({ kind: "distance", a: platform, b: ball, anchorA: [0, 2, 0], anchorB: [0, 1, 0] });
  assert.equal(world.constraintCount(), 1);
  world.step(1 / 60);
  world.removeBody(platform);
  assert.equal(world.constraintCount(), 0, "the constraint died with its body");
  for (let i = 0; i < 60; i++) world.step(1 / 60);
  assert.ok(world.getPose(ball).position[1] < 1.0, "the ball fell once unhooked");
  assert.deepEqual(world.errors(), [], "no runtime errors were collected");
  world.destroy();
});

test("a hinge pendulum hangs from a moving kinematic platform", async () => {
  const world = await createWorld3D();
  const platform = world.addBody({ shape: "box", halfExtents: [0.8, 0.2, 0.8], motion: "kinematic", position: [0, 5, 0] });
  const bob = world.addBody({ shape: "sphere", radius: 0.2, motion: "dynamic", position: [0, 3.5, 0], mass: 1 });
  world.addConstraint({ kind: "hinge", a: platform, b: bob, anchor: [0, 5, 0], axis: [0, 0, 1] });
  for (let i = 0; i < 60; i++) world.step(1 / 60);
  // Slide the platform; the pendulum must follow without breaking its arm length.
  for (let i = 0; i < 180; i++) {
    world.setLinearVelocity(platform, [1.2, 0, 0]);
    world.step(1 / 60);
  }
  world.setLinearVelocity(platform, [0, 0, 0]);
  const pp = world.getPose(platform).position;
  const bp = world.getPose(bob).position;
  const arm = Math.hypot(bp[0] - pp[0], bp[1] - pp[1], bp[2] - pp[2]);
  assert.ok(Math.abs(arm - 1.5) < 0.25, `the pendulum arm held (${arm.toFixed(3)} vs 1.5)`);
  assert.ok(pp[0] > 2, `the platform moved (${pp[0].toFixed(2)} m)`);
  assert.deepEqual(world.errors(), []);
  world.destroy();
});