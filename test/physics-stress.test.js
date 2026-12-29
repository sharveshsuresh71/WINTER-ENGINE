// Physics stress and long-running checks (batch 3, item 36): constraint churn under a bounded event
// queue, a contact burst that overflows the queue, WASM heap stability over many world cycles, and
// (opt-in with WINTER_STRESS_LONG=1) a long mixed run with a character, a moving platform and
// constraints. These guard the invariants the small soak and platform tests check at scale.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D, createEventQueue } from "../dist/physics/world3d.js";

const LONG = process.env.WINTER_STRESS_LONG === "1";
const MB = 1048576;

test("constraint churn: 4000 steps of spawning and removing constrained bodies stays bounded", async () => {
  const world = await createWorld3D({ maxEvents: 256 });
  world.addBody({ shape: "box", halfExtents: [20, 0.5, 20], motion: "static", position: [0, -0.5, 0] });
  const anchor = world.addBody({ shape: "box", halfExtents: [0.2, 0.2, 0.2], motion: "static", position: [0, 6, 0] });
  const live = [];
  let peakConstraints = 0;
  for (let step = 0; step < 4000; step++) {
    if (step % 50 === 0) {
      const x = ((step / 50) % 5) - 2;
      const body = world.addBody({ shape: "sphere", radius: 0.25, motion: "dynamic", position: [x, 5, 0], mass: 1 });
      const constraint = world.addConstraint({
        kind: "distance", a: anchor, b: body,
        anchorA: [0, 6, 0], anchorB: [x, 5, 0], minDistance: 0.5, maxDistance: 1.6,
      });
      live.push({ body, constraint });
      peakConstraints = Math.max(peakConstraints, world.constraintCount());
    }
    if (step % 50 === 25 && live.length > 8) {
      const rec = live.shift();
      world.removeBody(rec.body); // removes its constraint too
    }
    world.step(1 / 60);
    assert.ok(world.constraintCount() === live.length, `constraint count follows the live bodies at step ${step}`);
    assert.ok(world.eventStats().queued <= 256, `event queue stayed bounded at step ${step}`);
  }
  assert.ok(peakConstraints <= 16, `no more than a handful of constraints at once (peak ${peakConstraints})`);
  assert.deepEqual(world.errors(), [], "churn collected no runtime errors");
  assert.equal(world.failed(), false);
  // Clean up: every constraint dies with its body, and the world returns to its two static bodies.
  for (const rec of live) world.removeBody(rec.body);
  assert.equal(world.constraintCount(), 0);
  assert.equal(world.bodyCount(), 2);
  world.destroy();
});

test("a contact burst overflows the event queue by policy, never past its bound", async () => {
  const world = await createWorld3D({ maxEvents: 128 });
  world.addBody({ shape: "box", halfExtents: [10, 0.5, 10], motion: "static", position: [0, -0.5, 0] });
  // A genuine burst: 200 dynamic boxes spread over the floor with 0.3 m gaps, so every box makes its
  // own real floor contact (200 contactAdded events) and no two boxes touch a neighbour. 200 events
  // cannot fit a 128-event queue, so the overflow policy must engage. The previous 60-box arrangement
  // sat 1.0 m apart (0.8 m wide) and each box landed alone, producing only 60 contacts — fewer than
  // the bound — so the queue never overflowed and `dropped` stayed 0. That was a test-setup gap, not
  // a listener or queue bug; the contact listener and the bounded queue are exercised for real here.
  for (let i = 0; i < 200; i++) {
    world.addBody({
      shape: "box", halfExtents: [0.4, 0.4, 0.4], motion: "dynamic", mass: 1,
      position: [(i % 16) * 1.1 - 8.25, 3 + (i % 4) * 0.7, (Math.floor(i / 16) % 13) * 1.1 - 6.6],
    });
  }
  // Nobody drains: the queue must fill to its bound, drop the rest, and count the drops.
  for (let step = 0; step < 300; step++) world.step(1 / 60);
  const stats = world.eventStats();
  assert.ok(stats.queued <= 128, `the queue never exceeded its bound (queued ${stats.queued})`);
  assert.ok(stats.dropped > 0, `overflow was counted, not silent (dropped ${stats.dropped})`);
  assert.equal(stats.droppedCritical, 0, `an all-ordinary contact burst must not lose any critical event`);
  assert.ok(
    stats.queued + stats.dropped >= 200,
    `every one of the 200 real contacts was either queued or counted as dropped (queued ${stats.queued} + dropped ${stats.dropped})`,
  );
  assert.deepEqual(world.errors(), []);
  world.destroy();
});

// ---- Deterministic event-queue policy tests ------------------------------------------------------------
// The contact burst above proves the policy with real physics; these pin each rule exactly, with no
// simulation involved, so a regression in the queue is caught without waiting for a burst to happen.

const ordinary = (i) => ({ type: "contactAdded", a: i, b: i + 1 });
const critical = (i) => ({ type: "characterLanded", character: i });

test("queue bounds: an ordinary event never queues past the maximum, and the overflow is counted", () => {
  const q = createEventQueue(4);
  for (let i = 0; i < 50; i++) q.push(ordinary(i));
  const s = q.stats();
  assert.equal(s.queued, 4, "the queue sits exactly at its bound");
  assert.equal(s.dropped, 46, "the 46 ordinary events beyond the bound are counted as dropped");
  assert.equal(s.droppedCritical, 0, "no ordinary overflow ever counts as a critical loss");
  assert.deepEqual(q.drain().map((e) => e.a), [0, 1, 2, 3], "the earliest ordinary events are the ones kept");
});

test("critical eviction: a critical event arriving on a full ordinary queue evicts the oldest ordinary event", () => {
  const q = createEventQueue(3);
  q.push(ordinary(1)); q.push(ordinary(2)); q.push(ordinary(3));
  q.push(critical(9));
  const s = q.stats();
  assert.equal(s.queued, 3, "the queue is still at its bound");
  assert.equal(s.dropped, 1, "exactly one ordinary event made room");
  assert.equal(s.droppedCritical, 0, "the critical event was not lost");
  const out = q.drain();
  assert.equal(out.length, 3);
  assert.ok(out.some((e) => e.type === "characterLanded" && e.character === 9), "the critical event survived");
  assert.ok(!out.some((e) => e.type === "contactAdded" && e.a === 1), "the oldest ordinary event was evicted");
});

test("critical loss: a critical event arriving on a queue full of critical events loses the oldest and counts it", () => {
  const q = createEventQueue(2);
  q.push(critical(1)); q.push(critical(2));
  q.push(critical(3));
  const s = q.stats();
  assert.equal(s.queued, 2);
  assert.equal(s.dropped, 1, "the evicted event counts as a drop");
  assert.equal(s.droppedCritical, 1, "and specifically as a critical loss, because only criticals were queued");
  assert.deepEqual(q.drain().map((e) => e.character), [2, 3], "the newest criticals are kept, the oldest is gone");
});

test("event stats survive drain and clear: draining empties the queue, clearing drops queued events, neither resets the counters", () => {
  const q = createEventQueue(2);
  q.push(ordinary(1)); q.push(ordinary(2)); q.push(ordinary(3)); // 1 dropped
  assert.equal(q.drain().length, 2);
  assert.equal(q.stats().queued, 0, "drain empties the queue");
  assert.equal(q.stats().dropped, 1, "drain keeps the drop totals");
  q.push(ordinary(4)); q.push(ordinary(5)); q.push(ordinary(6)); // 1 more dropped
  assert.equal(q.stats().dropped, 2);
  q.clear();
  assert.equal(q.stats().queued, 0, "clear empties the queue");
  assert.equal(q.stats().dropped, 2, "clear does not touch the counters");
  q.push(ordinary(7));
  assert.equal(q.stats().queued, 1, "the queue accepts events again after a clear");
});

test("60 world cycles with bodies, a character and a constraint leave the WASM heap flat", async () => {
  let first = 0;
  let last = 0;
  for (let cycle = 0; cycle < 60; cycle++) {
    const world = await createWorld3D();
    world.addBody({ shape: "box", halfExtents: [8, 0.5, 8], motion: "static", position: [0, -0.5, 0] });
    const a = world.addBody({ shape: "sphere", radius: 0.4, motion: "dynamic", position: [0, 4, 0], mass: 1 });
    const b = world.addBody({ shape: "sphere", radius: 0.4, motion: "dynamic", position: [2, 4, 0], mass: 1 });
    world.addConstraint({ kind: "distance", a, b, anchorA: [0, 4, 0], anchorB: [2, 4, 0], minDistance: 1, maxDistance: 2.5 });
    const ctrl = world.createCharacterController({ position: [-2, 2, 0] });
    for (let i = 0; i < 30; i++) {
      ctrl.move([0.3, 0], 2);
      world.step(1 / 60);
    }
    ctrl.dispose();
    if (cycle === 0) first = world.memoryStats().wasmHeapBytes;
    last = world.memoryStats().wasmHeapBytes;
    world.destroy();
  }
  const growth = last - first;
  assert.ok(growth < 8 * MB, `the heap grew ${growth} bytes over 60 full cycles (first ${first}, last ${last})`);
}, { timeout: 120000 });

test("long run: 20000 steps with a character, a moving platform and constraints", { skip: !LONG, timeout: 240000 }, async () => {
  const world = await createWorld3D({ maxEvents: 512 });
  world.addBody({ shape: "box", halfExtents: [14, 0.5, 14], motion: "static", position: [0, -0.5, 0] });
  const platform = world.addBody({ shape: "box", halfExtents: [2, 0.25, 2], motion: "kinematic", position: [3, 0.25, 0], friction: 0.9 });
  const cargo = world.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], motion: "dynamic", position: [3, 1.5, 0], mass: 2, friction: 0.9 });
  world.addConstraint({ kind: "distance", a: platform, b: cargo, anchorA: [3, 0.5, 0], anchorB: [3, 1.5, 0], minDistance: 0.6, maxDistance: 1.4 });
  const hero = world.createCharacterController({ position: [0, 2, 0], jumpSpeed: 6 });
  const heapStart = world.memoryStats().wasmHeapBytes;
  for (let i = 0; i < 20000; i++) {
    if (i % 60 === 0) world.setLinearVelocity(platform, [Math.sin(i / 900) * 1.2, 0, Math.cos(i / 700) * 0.6]);
    if (i % 30 === 0) hero.move([Math.sin(i / 500), Math.cos(i / 630)], 3.5);
    if (i % 300 === 0) hero.jump();
    world.step(1 / 60);
    if (i % 600 === 0) world.drainEvents();
  }
  hero.dispose();
  assert.deepEqual(world.errors(), [], "the long run collected no runtime errors");
  assert.equal(world.failed(), false);
  assert.ok(world.eventStats().queued <= 512, "the event queue stayed bounded");
  const heapGrowth = world.memoryStats().wasmHeapBytes - heapStart;
  assert.ok(heapGrowth < 32 * MB, `the heap grew ${heapGrowth} bytes over 20000 steps`);
  const cargoPose = world.getPose(cargo).position;
  assert.ok(cargoPose[1] > 0, "the constrained cargo is still above the floor");
  world.destroy();
});