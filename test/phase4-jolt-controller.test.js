// Replaces the controller tests that ran against the legacy CharacterMotor (phase4-gameplay.test.js
// "character controller" block, its motor snap test, and runtime-systems.test.js motor test).
// Each test uses the real Jolt CharacterVirtual through createWorld3D: no fake sweep/ground queries.
// The numeric thresholds are the originals. See docs/CHARACTER_MOTOR_MIGRATION.md for the mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld3D } from '../dist/physics/world3d.js';

const DT = 1 / 60;
const RADIUS = 0.3;
const HALF = 0.6;                 // capsule half height of the cylinder part
const CENTER_ABOVE_FEET = RADIUS + HALF; // 0.9: controller position is the capsule centre
const WALK = 3, SPRINT = 6, JUMP = 5;

async function floorWorld() {
  const w = await createWorld3D();
  w.addBody({ shape: 'box', halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  return w;
}
const stepN = (w, seconds) => { for (let i = 0; i < Math.round(seconds / DT); i++) w.step(DT); };
const feetY = (c) => c.getPosition()[1] - CENTER_ABOVE_FEET;

test('controller walks on the floor at walk speed and sprints about twice as fast', async () => {
  const w = await floorWorld();
  const a = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF });
  stepN(w, 0.2);
  const z0 = a.getPosition()[2];
  a.move([0, -1], WALK);            // forward is -Z at yaw 0
  stepN(w, 1);
  const walked = -(a.getPosition()[2] - z0);
  assert.ok(a.isGrounded(), 'stays grounded');
  assert.ok(Math.abs(walked - WALK) < 0.05, `walk distance ${walked}`);
  a.setPosition([0, 1, 0]); stepN(w, 0.2);
  const z1 = a.getPosition()[2];
  a.move([0, -1], SPRINT);
  stepN(w, 1);
  const sprinted = -(a.getPosition()[2] - z1);
  assert.ok(sprinted > walked * 1.9, `sprint ${sprinted} is about twice walk ${walked}`);
  a.dispose(); w.destroy();
});

test('controller falls to the floor and lands with zero vertical velocity', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [0, 3, 0], radius: RADIUS, halfHeight: HALF });
  stepN(w, 1);
  assert.ok(c.isGrounded());
  assert.ok(Math.abs(feetY(c)) < 0.3, `feet at ${feetY(c)}`);
  assert.equal(c.getVelocity()[1], 0);
  c.dispose(); w.destroy();
});

test('jump rises from the ground, peaks, and lands again', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF, jumpSpeed: JUMP });
  stepN(w, 0.2);
  assert.ok(c.isGrounded());
  assert.ok(c.jump(), 'jump starts from the ground');
  stepN(w, DT);
  assert.ok(c.getVelocity()[1] > 0, 'upward after jump');
  assert.ok(!c.isGrounded(), 'airborne after jump');
  let peak = feetY(c);
  for (let i = 0; i < 120 && !c.isGrounded(); i++) { w.step(DT); peak = Math.max(peak, feetY(c)); }
  assert.ok(peak > 0.5, `peak ${peak}`);
  assert.ok(c.isGrounded(), 'lands again');
  c.dispose(); w.destroy();
});

test('holding jump in the air does not jump again (no air jumps)', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF, jumpSpeed: JUMP });
  stepN(w, 0.2);
  assert.ok(c.jump());
  stepN(w, 0.1);
  assert.equal(c.jump(), false, 'a second jump while airborne is refused');
  assert.ok(c.getVelocity()[1] < JUMP, 'no second impulse');
  c.dispose(); w.destroy();
});

test('a wall stops horizontal movement: the character never passes the wall face', async () => {
  // Legacy test checked a `blocked` flag from the motor. The Jolt controller has no such flag,
  // so this checks the stronger geometric fact: the capsule stays on its side of the wall.
  const w = await createWorld3D();
  w.addBody({ shape: 'box', halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  w.addBody({ shape: 'box', halfExtents: [0.5, 3, 20], position: [1 + 0.5, 3, 0], dynamic: false }); // face at x = 1
  const c = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF });
  stepN(w, 0.2);
  c.move([1, 0], WALK);
  stepN(w, 1);
  assert.ok(c.getPosition()[0] <= 1 - RADIUS + 1e-3, `x ${c.getPosition()[0]} passed the wall`);
  assert.ok(c.getPosition()[0] > 0.5, 'it did walk up to the wall');
  c.dispose(); w.destroy();
});

test('zero dt leaves the controller where it is', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [1, 1, 2], radius: RADIUS, halfHeight: HALF });
  stepN(w, 0.2);
  const before = c.getPosition();
  w.step(0);
  assert.deepEqual(c.getPosition(), before);
  c.dispose(); w.destroy();
});

test('a rising character is not snapped back down to the floor (the legacy allowSnap case)', async () => {
  // Legacy motor test: with allowSnap=false the character stays airborne above the floor.
  // The Jolt equivalent: right after a jump starts, the controller is not grounded and rises.
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF, jumpSpeed: JUMP });
  stepN(w, 0.2);
  c.jump();
  stepN(w, 2 * DT);
  assert.equal(c.isGrounded(), false, 'not snapped to the floor while rising');
  assert.ok(feetY(c) > 0.05, `still above the floor at ${feetY(c)}`);
  c.dispose(); w.destroy();
});

test('a walkable slope is climbed and stays grounded (legacy motor slope case)', async () => {
  const w = await createWorld3D();
  w.addBody({ shape: 'box', halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  const ramp = w.addBody({ shape: 'box', halfExtents: [2, 0.1, 2], position: [2.5, 0.1, 0], dynamic: false,
    rotation: [0, 0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)] }); // about 15 degrees
  void ramp;
  const c = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF, maxSlopeDegrees: 45 });
  stepN(w, 0.2);
  c.move([1, 0], WALK);
  stepN(w, 1);
  assert.ok(c.getPosition()[0] > 2, `climbed onto the ramp, x=${c.getPosition()[0]}`);
  assert.ok(c.isGrounded(), 'stays grounded on the slope');
  c.dispose(); w.destroy();
});

test('a low ledge (0.3 m, under stepHeight 0.4) is stepped onto (legacy motor step case)', async () => {
  const w = await createWorld3D();
  w.addBody({ shape: 'box', halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  w.addBody({ shape: 'box', halfExtents: [1, 0.15, 2], position: [2.5, 0.15, 0], dynamic: false }); // top at y=0.3
  const c = w.createCharacterController({ position: [0, 1, 0], radius: RADIUS, halfHeight: HALF, stepHeight: 0.4 });
  stepN(w, 0.2);
  c.move([1, 0], WALK);
  // Measure while the character is on the ledge (x between 1.5 and 3.5), not after it has walked off.
  let onLedgeHeights = [];
  for (let i = 0; i < 180; i++) {
    w.step(DT);
    const x = c.getPosition()[0];
    if (x > 2.0 && x < 3.0) onLedgeHeights.push(feetY(c));
  }
  assert.ok(onLedgeHeights.length > 10, `spent time on the ledge (${onLedgeHeights.length} frames)`);
  for (const y of onLedgeHeights) assert.ok(Math.abs(y - 0.3) < 0.05, `on the ledge, feet at ${y}, expected 0.3`);
  assert.ok(c.getPosition()[0] > 3.5, `passed the ledge, x=${c.getPosition()[0]}`);
  assert.ok(Math.abs(feetY(c)) < 0.05, `back on the floor past the ledge, feet at ${feetY(c)}`);
  c.dispose(); w.destroy();
});

test('invalid controller inputs are rejected for the migrated tests too', async () => {
  const w = await floorWorld();
  assert.throws(() => w.createCharacterController({ radius: 0 }), /radius/);
  assert.throws(() => w.createCharacterController({ stepHeight: -1 }), /stepHeight/);
  w.destroy();
});
