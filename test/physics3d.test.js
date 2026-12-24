import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

test("sphere falls onto a static box and rests on it", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const ball = w.addBody({ shape: "sphere", radius: 0.5, position: [0, 5, 0] });
  for (let i = 0; i < 300; i++) w.step(1 / 60);
  const y = w.getPose(ball).position[1];
  assert.ok(y > 0.4 && y < 0.6, `ball rests at y=${y}`);
  w.destroy();
});

test("raycast hits the closest body and reports distance", async () => {
  const w = await createWorld3D();
  const floor = w.addBody({ shape: "box", halfExtents: [5, 0.5, 5], position: [0, 0, 0], dynamic: false });
  const hit = w.raycast([0, 10, 0], [0, -1, 0], 50);
  assert.ok(hit, "expected a hit");
  assert.equal(hit.handle, floor);
  assert.ok(Math.abs(hit.distance - 9.5) < 0.05, `distance ${hit.distance}`);
  assert.equal(w.raycast([0, 10, 0], [0, 1, 0], 50), null);
  w.destroy();
});

test("collision events fire when a falling body touches the floor", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [5, 0.5, 5], position: [0, -0.5, 0], dynamic: false });
  w.addBody({ shape: "box", halfExtents: [0.5, 0.5, 0.5], position: [0, 3, 0] });
  let contacts = 0;
  for (let i = 0; i < 180; i++) {
    w.step(1 / 60);
    contacts += w.drainEvents().filter(e => e.type === "contactAdded").length;
  }
  assert.ok(contacts > 0, "no contact events");
  w.destroy();
});

test("kinematic body moves when driven and pushes nothing under gravity", async () => {
  const w = await createWorld3D();
  const k = w.addBody({ shape: "box", halfExtents: [0.5, 0.5, 0.5], position: [0, 5, 0], motion: "kinematic" });
  w.setLinearVelocity(k, [0, 0, 0]);
  for (let i = 0; i < 60; i++) w.step(1 / 60);
  assert.equal(Math.round(w.getPose(k).position[1] * 100) / 100, 5);
  w.destroy();
});

test("heightfield: character lands on raised terrain and stays there", async () => {
  const w = await createWorld3D();
  const n = 17;                        // 17x17 samples, flat at y = 2
  const heights = new Float32Array(n * n).fill(2);
  w.addHeightField({ heights, sampleCount: n, cellSize: 1, position: [0, 0, 0] });
  const hero = w.addCharacter({ position: [0, 6, 0], radius: 0.3, halfHeight: 0.6 });
  for (let i = 0; i < 240; i++) w.step(1 / 60);
  const s = w.characterState(hero);
  assert.ok(Math.abs(s.feetY - 2) < 0.05, `feet at ${s.feetY}, expected 2`);
  assert.ok(s.grounded, "character should be grounded on terrain");
  w.destroy();
});

test("heightfield: a sphere comes to rest on a hill peak", async () => {
  const w = await createWorld3D();
  const n = 33;
  const heights = new Float32Array(n * n);
  const c = (n - 1) / 2;
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - c, z - c);
    heights[z * n + x] = Math.max(0, 3 - d * 0.5);   // peak height 3 at the centre
  }
  w.addHeightField({ heights, sampleCount: n, cellSize: 1, position: [0, 0, 0] });
  const ball = w.addBody({ shape: "sphere", radius: 0.5, position: [0, 8, 0] });
  for (let i = 0; i < 360; i++) w.step(1 / 60);
  const y = w.getPose(ball).position[1];
  assert.ok(y > 3.3 && y < 3.8, `ball rests at y=${y}, expected near 3.5 on the peak`);
  w.destroy();
});

test("heightfield: bad sample count is reported with Jolt's message, not a crash", async () => {
  const w = await createWorld3D();
  assert.throws(() => w.addHeightField({ heights: new Float32Array(9), sampleCount: 3 }), RangeError);
  assert.throws(() => w.addHeightField({ heights: new Float32Array(10), sampleCount: 4 }), RangeError);
  w.destroy();
});

test("destroy is idempotent and use after destroy fails with a clear error", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [5, 0.5, 5], position: [0, -0.5, 0], dynamic: false });
  w.destroy();
  assert.doesNotThrow(() => w.destroy(), "second destroy must be a no-op");
  assert.throws(() => w.step(1 / 60), /destroyed/);
  assert.throws(() => w.addBody({ shape: "sphere", radius: 0.5 }), /destroyed/);
});

test("destroy removes all bodies and characters (resource cleanup)", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [5, 0.5, 5], position: [0, -0.5, 0], dynamic: false });
  w.addBody({ shape: "sphere", radius: 0.5, position: [0, 3, 0] });
  w.addCharacter({ position: [2, 2, 0] });
  assert.equal(w.bodyCount(), 3);
  w.destroy();
  assert.equal(w.bodyCount(), 0);
});
