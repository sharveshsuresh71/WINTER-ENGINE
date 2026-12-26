// Phase 3: moving platforms, detachment, teleport, multiple characters and repeated
// create/destroy cycles for the authoritative Jolt CharacterVirtual controller.
// Real Jolt physics (jolt-physics WASM); no mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

const STEP = 1 / 60;
const run = (w, seconds) => { for (let i = 0; i < Math.round(seconds * 60); i++) w.step(STEP); };

// Static floor far below; kinematic platform slab whose top is at y = 1.25.
// Capsule radius 0.3, halfHeight 0.6: the feet sit 0.9 m below the controller position.
async function platformScene() {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  const plat = w.addBody({ shape: "box", halfExtents: [2, 0.25, 2], position: [0, 1, 0], motion: "kinematic" });
  const hero = w.createCharacterController({ position: [0, 2.6, 0], radius: 0.3, halfHeight: 0.6 });
  run(w, 1); // settle onto the platform
  return { w, plat, hero };
}

test("teleport: setPosition moves the character at once and it lands at the new spot", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [40, 0.5, 40], position: [0, -0.5, 0], dynamic: false });
  const hero = w.createCharacterController({ position: [0, 3, 0], radius: 0.3, halfHeight: 0.6 });
  run(w, 1);
  hero.setPosition([12, 3, -4]);
  assert.deepEqual(hero.getPosition().map((v) => Math.round(v * 1000) / 1000), [12, 3, -4]);
  run(w, 2);
  const p = hero.getPosition();
  assert.ok(Math.abs(p[0] - 12) < 0.01 && Math.abs(p[2] + 4) < 0.01, `drifted to ${p}`);
  assert.ok(hero.isGrounded(), "should land on the floor after teleporting");
  assert.ok(Math.abs(p[1] - 0.9) < 0.05, `feet should rest at y=0.9 for a floor at y=0, got ${p[1]}`);
  hero.dispose(); w.destroy();
});

test("teleport rejects non-finite coordinates", async () => {
  const w = await createWorld3D();
  const hero = w.createCharacterController({ position: [0, 3, 0] });
  assert.throws(() => hero.setPosition([NaN, 0, 0]), /finite|position|number/i);
  hero.dispose(); w.destroy();
});

test("moving platform: a grounded character is carried along with the platform", async () => {
  const { w, plat, hero } = await platformScene();
  assert.ok(hero.isGrounded(), "must start grounded on the platform");
  const x0 = hero.getPosition()[0];
  w.setLinearVelocity(plat, [1, 0, 0]);
  run(w, 1);
  const dx = hero.getPosition()[0] - x0;
  assert.ok(hero.isGrounded(), "must stay grounded while carried");
  assert.ok(Math.abs(dx - 1) < 0.15, `carried ${dx.toFixed(3)} m, platform moved 1 m`);
  hero.dispose(); w.destroy();
});

test("moving platform: two characters on one platform are both carried", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  const plat = w.addBody({ shape: "box", halfExtents: [3, 0.25, 3], position: [0, 1, 0], motion: "kinematic" });
  const a = w.createCharacterController({ position: [-1, 2.6, 0], radius: 0.3, halfHeight: 0.6 });
  const b = w.createCharacterController({ position: [1, 2.6, 0], radius: 0.3, halfHeight: 0.6 });
  run(w, 1);
  const ax = a.getPosition()[0], bx = b.getPosition()[0];
  w.setLinearVelocity(plat, [0, 0, 1]);
  run(w, 1);
  assert.ok(Math.abs((a.getPosition()[2]) - 1) < 0.15, "character a not carried in z");
  assert.ok(Math.abs((b.getPosition()[2]) - 1) < 0.15, "character b not carried in z");
  assert.ok(Math.abs(a.getPosition()[0] - ax) < 0.05 && Math.abs(b.getPosition()[0] - bx) < 0.05, "x should not drift");
  a.dispose(); b.dispose(); w.destroy();
});

test("detachment: after a jump off the platform the character is no longer carried", async () => {
  const { w, plat, hero } = await platformScene();
  w.setLinearVelocity(plat, [2, 0, 0]);
  const xStart = hero.getPosition()[0];
  run(w, 0.5);
  // Precondition: the character really was carried before it jumped (otherwise this test proves nothing).
  assert.ok(hero.getPosition()[0] - xStart > 0.8, "character must be carried before the jump");
  assert.ok(hero.jump(), "jump should start while grounded");
  const xAtJump = hero.getPosition()[0];
  run(w, 0.25); // mid-air: the platform keeps moving underneath
  const xMid = hero.getPosition()[0];
  run(w, 1.5);  // landed (or fell past the edge) on the static floor
  assert.ok(Math.abs(xMid - xAtJump) < 0.2, `airborne character must not follow the platform (moved ${(xMid - xAtJump).toFixed(3)} m)`);
  const platX = w.getPose(plat).position[0];
  assert.ok(platX - hero.getPosition()[0] > 0.5, "platform should have moved well past the character");
  hero.dispose(); w.destroy();
});

test("repeated create/destroy cycles return the world to its baseline (no leak)", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const baseline = w.bodyCount();
  const heapAtStart = w.memoryStats().controllers;
  for (let cycle = 0; cycle < 200; cycle++) {
    const c = w.createCharacterController({ position: [0, 2, 0] });
    c.move([1, 0], 3);
    run(w, 1 / 60);
    c.dispose();
    c.dispose(); // idempotent
    assert.equal(w.bodyCount(), baseline, `cycle ${cycle} leaked a controller`);
  }
  assert.equal(w.memoryStats().controllers, heapAtStart, "controller records remain after cycles");
  w.destroy();
});

test("invalid controller inputs are rejected with a clear error (no silent fallback)", async () => {
  const w = await createWorld3D();
  assert.throws(() => w.createCharacterController({ radius: -1 }), /radius/);
  assert.throws(() => w.createCharacterController({ maxSlopeDegrees: 95 }), /maxSlopeDegrees/);
  const c = w.createCharacterController({ position: [0, 1, 0] });
  assert.throws(() => c.move([NaN, 0], 3), /direction|finite|number/i);
  c.dispose();
  assert.throws(() => c.getPosition(), /disposed/);
  w.destroy();
});

test("collision events: a character reports landing once, and leaving the ground once", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const hero = w.createCharacterController({ position: [0, 4, 0], radius: 0.3, halfHeight: 0.6 });
  const events = [];
  for (let i = 0; i < 120; i++) { w.step(STEP); events.push(...w.drainEvents()); }
  const landed = events.filter((e) => e.type === "characterLanded" && e.character === hero.handle);
  assert.equal(landed.length, 1, `expected one landing, got ${landed.length}`);
  events.length = 0;
  assert.ok(hero.jump());
  for (let i = 0; i < 120; i++) { w.step(STEP); events.push(...w.drainEvents()); }
  const left = events.filter((e) => e.type === "characterLeftGround");
  const relanded = events.filter((e) => e.type === "characterLanded");
  assert.equal(left.length, 1, `expected one leftGround, got ${left.length}`);
  assert.equal(relanded.length, 1, `expected one landing after the jump, got ${relanded.length}`);
  hero.dispose(); w.destroy();
});

test("contact events: a character reports its first touch of the floor and of a wall, once each", async () => {
  const w = await createWorld3D();
  const floor = w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const wall = w.addBody({ shape: "box", halfExtents: [0.5, 3, 20], position: [4, 3, 0], dynamic: false });
  const hero = w.createCharacterController({ position: [0, 2, 0], radius: 0.3, halfHeight: 0.6 });
  const events = [];
  for (let i = 0; i < 90; i++) { w.step(STEP); events.push(...w.drainEvents()); }
  const onFloor = events.filter((e) => e.type === "characterContact" && e.character === hero.handle && e.body === floor);
  assert.equal(onFloor.length, 1, `floor contact start should be reported once, got ${onFloor.length}`);
  events.length = 0;
  hero.move([1, 0], 4);
  for (let i = 0; i < 120; i++) { w.step(STEP); events.push(...w.drainEvents()); }
  const onWall = events.filter((e) => e.type === "characterContact" && e.character === hero.handle && e.body === wall);
  assert.equal(onWall.length, 1, `wall contact start should be reported once, got ${onWall.length}`);
  hero.dispose(); w.destroy();
});

test("contact events: a character pushed against a dynamic box reports that box", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const crate = w.addBody({ shape: "box", halfExtents: [0.5, 0.5, 0.5], position: [1.2, 0.5, 0] });
  const hero = w.createCharacterController({ position: [-1, 1, 0], radius: 0.3, halfHeight: 0.6 });
  run(w, 0.5);
  const events = [];
  hero.move([1, 0], 3);
  for (let i = 0; i < 60; i++) { w.step(STEP); events.push(...w.drainEvents()); }
  assert.ok(events.some((e) => e.type === "characterContact" && e.body === crate), "pushing into the crate must report the crate");
  hero.dispose(); w.destroy();
});

test("pushing: with pushDynamicBodies the character shoves a dynamic box it walks into", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const crate = w.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], position: [1.6, 0.4, 0] });
  const hero = w.createCharacterController({ position: [0, 1, 0], radius: 0.3, halfHeight: 0.6, pushDynamicBodies: true });
  run(w, 0.5);
  const x0 = w.getPose(crate).position[0];
  hero.move([1, 0], 2);
  run(w, 2);
  const moved = w.getPose(crate).position[0] - x0;
  assert.ok(moved > 0.5, `crate should be pushed, moved ${moved.toFixed(3)} m`);
  hero.dispose(); w.destroy();
});

test("pushing is off by default: the same walk leaves the crate in place", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const crate = w.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], position: [1.6, 0.4, 0] });
  const hero = w.createCharacterController({ position: [0, 1, 0], radius: 0.3, halfHeight: 0.6 });
  run(w, 0.5);
  const x0 = w.getPose(crate).position[0];
  hero.move([1, 0], 2);
  run(w, 2);
  assert.ok(Math.abs(w.getPose(crate).position[0] - x0) < 1e-3, "default controller must not push");
  hero.dispose(); w.destroy();
});

test("pushDynamicBodies must be a boolean", async () => {
  const w = await createWorld3D();
  assert.throws(() => w.createCharacterController({ pushDynamicBodies: "yes" }), /boolean/);
  w.destroy();
});

test("running moves faster than walking, and the measured speeds match the request", async () => {
  const measure = async (speed) => {
    const w = await createWorld3D();
    w.addBody({ shape: "box", halfExtents: [80, 0.5, 80], position: [0, -0.5, 0], dynamic: false });
    const hero = w.createCharacterController({ position: [0, 1, 0], radius: 0.3, halfHeight: 0.6 });
    run(w, 0.5);
    const x0 = hero.getPosition()[0];
    hero.move([1, 0], speed);
    run(w, 2);
    const v = (hero.getPosition()[0] - x0) / 2;
    hero.dispose(); w.destroy();
    return v;
  };
  const walk = await measure(2);
  const run5 = await measure(6);
  assert.ok(Math.abs(walk - 2) < 0.1, `walk measured ${walk.toFixed(3)} m/s, requested 2`);
  assert.ok(Math.abs(run5 - 6) < 0.1, `run measured ${run5.toFixed(3)} m/s, requested 6`);
  assert.ok(run5 > walk * 2.5, "running must be clearly faster than walking");
});

test("leak check: 300 create/push/dispose cycles keep the WASM heap and body count flat", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const baselineBodies = w.bodyCount();
  const cycle = () => {
    const crate = w.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], position: [1.2, 0.4, 0] });
    const c = w.createCharacterController({ position: [0, 1, 0], pushDynamicBodies: true });
    c.move([1, 0], 3);
    run(w, 0.2);
    c.dispose();
    w.removeBody(crate);
    w.drainEvents(); // the game drains events every frame; undrained events accumulate by design
  };
  for (let i = 0; i < 20; i++) cycle();                 // warm-up
  const heapWarm = w.memoryStats().wasmHeapBytes;
  for (let i = 0; i < 300; i++) cycle();
  const heapEnd = w.memoryStats().wasmHeapBytes;
  assert.equal(w.bodyCount(), baselineBodies, "bodies and controllers must return to baseline");
  assert.equal(w.memoryStats().controllers, 0, "no controller records left");
  assert.ok(heapEnd <= heapWarm * 1.5, `WASM heap grew from ${heapWarm} to ${heapEnd} bytes`);
  assert.equal(w.drainEvents().length, 0, "no events are queued after the cycles drain");
  w.destroy();
});

test("debug visualization: capsule segments lie on the capsule surface and follow the character", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const hero = w.createCharacterController({ position: [0, 3, 0], radius: 0.3, halfHeight: 0.6 });
  run(w, 1);
  const d = w.debugCharacter(hero.handle);
  assert.equal(d.radius, 0.3);
  assert.equal(d.halfHeight, 0.6);
  assert.equal(d.grounded, true, "debug state reports grounded after settling");
  assert.ok(d.segments.length >= 4, "rings and caps present");
  const [cx, cy, cz] = d.center;
  // Every point is on the capsule surface: distance from the vertical axis is the radius on the
  // rings and on the caps (at the cap sides), and the height stays within the capsule bounds.
  for (const seg of d.segments) {
    for (const [x, y, z] of seg) {
      const axisDist = Math.hypot(x - cx, z - cz);
      assert.ok(axisDist <= 0.3 + 1e-9, `point outside radius: ${axisDist}`);
      assert.ok(y >= cy - 0.6 - 0.3 - 1e-9 && y <= cy + 0.6 + 0.3 + 1e-9, `point outside height: ${y}`);
    }
  }
  // The lowest point is the feet; it sits on the floor (y = 0) within a small tolerance.
  const feet = Math.min(...d.segments.flat().map((p) => p[1]));
  assert.ok(Math.abs(feet) < 0.05, `feet at ${feet}, expected about 0`);
  hero.move([1, 0], 3);
  run(w, 1);
  const moved = w.debugCharacter(hero.handle);
  assert.ok(moved.center[0] - d.center[0] > 2, "debug centre follows the character");
  hero.dispose(); w.destroy();
});

test("debug visualization: lists only live controllers and rejects disposed or unknown handles", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const a = w.createCharacterController({ position: [0, 2, 0] });
  const b = w.createCharacterController({ position: [3, 2, 0] });
  assert.equal(w.debugCharacters().length, 2);
  b.dispose();
  assert.equal(w.debugCharacters().length, 1);
  assert.throws(() => w.debugCharacter(b.handle), /not a character|disposed/);
  assert.throws(() => w.debugCharacter(999999), /not a character/);
  a.dispose(); w.destroy();
});
