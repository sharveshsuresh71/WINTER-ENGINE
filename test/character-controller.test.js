// Headless physics simulation tests for the Jolt CharacterVirtual controller.
// These run the real Jolt solver (WASM) inside Node. They are NOT browser tests and say
// nothing about GPU, rendering or hardware performance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

const DT = 1 / 60;
const FLOOR_TOP = 0;
const RADIUS = 0.3;
const HALF_HEIGHT = 0.6;
const STAND_Y = FLOOR_TOP + HALF_HEIGHT + RADIUS; // capsule centre when standing on the floor
const DEG = Math.PI / 180;

function addFloor(w, { ghost = false } = {}) {
  return w.addBody({
    shape: "box", halfExtents: [50, 0.5, 50], position: [0, -0.5, 0],
    dynamic: false, passThroughCharacters: ghost,
  });
}
function settle(w, c, frames = 60) {
  for (let i = 0; i < frames; i++) { c.move([0, 0], 0); w.step(DT); }
}
function run(w, frames, fn) {
  for (let i = 0; i < frames; i++) { fn?.(i); w.step(DT); }
}

// ---------- grounded state and capsule configuration ----------

test("controller reports grounded only once it rests on a floor, at the configured capsule height", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const c = w.createCharacterController({ position: [0, 3, 0], radius: 0.4, halfHeight: 0.5 });
  assert.equal(c.isGrounded(), false, "not grounded before the first update");
  run(w, 120);
  assert.equal(c.isGrounded(), true, "grounded on the floor");
  const [, y] = c.getPosition();
  assert.ok(Math.abs(y - (FLOOR_TOP + 0.5 + 0.4)) < 0.05, `centre at y=${y}, expected ${0.9}`);
  w.destroy();
});

test("position and rotation round-trip; rotation must be a unit quaternion", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController({ position: [1, 2, 3] });
  assert.deepEqual(c.getPosition().map(v => Math.round(v * 1e4) / 1e4), [1, 2, 3]);
  c.setPosition([4, 5, 6]);
  assert.deepEqual(c.getPosition().map(v => Math.round(v * 1e4) / 1e4), [4, 5, 6]);
  const half = Math.SQRT1_2;
  c.setRotation([0, half, 0, half]);
  const q = c.getRotation();
  assert.ok(Math.abs(q[1] - half) < 1e-4 && Math.abs(q[3] - half) < 1e-4, `rotation ${q}`);
  assert.throws(() => c.setRotation([0, 0, 0, 0]), RangeError);
  w.destroy();
});

// ---------- gravity ----------

test("gravity accelerates an airborne controller downward at g", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const c = w.createCharacterController({ position: [0, 30, 0] });
  run(w, 30);                             // 0.5 s of free fall
  const [, vy] = c.getVelocity();
  const [, y] = c.getPosition();
  assert.ok(Math.abs(vy - (-9.81 * 0.5)) < 0.1, `vy=${vy}, expected about -4.9`);
  const drop = 30 - y;
  assert.ok(drop > 1.15 && drop < 1.35, `dropped ${drop} m in 0.5 s, expected about 1.25`);
  assert.equal(c.isGrounded(), false);
  w.destroy();
});

test("per-controller gravity overrides the world gravity and can be changed", async () => {
  const w = await createWorld3D();
  const heavy = w.createCharacterController({ position: [0, 30, 0], gravity: [0, -20, 0] });
  const none = w.createCharacterController({ position: [5, 30, 0] });
  none.setGravity([0, 0, 0]);
  run(w, 30);
  const [, vHeavy] = heavy.getVelocity();
  assert.ok(vHeavy < -9.5 && vHeavy > -10.5, `vy=${vHeavy}, expected about -10 at 20 m/s^2`);
  assert.ok(Math.abs(none.getPosition()[1] - 30) < 1e-3, "zero gravity keeps height");
  assert.throws(() => none.setGravity([0, NaN, 0]), RangeError);
  w.destroy();
});

// ---------- jumping and ground detection ----------

test("jump starts only when grounded, peaks near v^2/2g, and lands back on the ground", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const c = w.createCharacterController({ position: [0, 1, 0], jumpSpeed: 5 });
  settle(w, c, 120);
  assert.equal(c.isGrounded(), true);
  assert.equal(c.jump(), true, "jump accepted on the ground");
  let peak = -Infinity, airborneSeen = false;
  run(w, 90, () => {
    peak = Math.max(peak, c.getPosition()[1]);
    if (!c.isGrounded()) airborneSeen = true;
  });
  const rise = peak - STAND_Y;
  assert.ok(airborneSeen, "airborne during the jump");
  assert.ok(rise > 1.1 && rise < 1.4, `rise ${rise}, expected about 25/(2*9.81)=1.27`);
  assert.equal(c.isGrounded(), true, "landed");
  assert.equal(c.jump(), true, "can jump again after landing");
  run(w, 1);
  assert.equal(c.jump(), false, "no jump while airborne");
  w.destroy();
});

// ---------- walking, running ----------

test("walking and running move at the requested horizontal speed", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const walker = w.createCharacterController({ position: [-10, 2, 0] });
  const runner = w.createCharacterController({ position: [-10, 2, 5] });
  settle(w, walker); settle(w, runner);
  const w0 = walker.getPosition()[0], r0 = runner.getPosition()[0];
  run(w, 60, () => { walker.move([1, 0], 3); runner.move([1, 0], 7); });
  const dWalk = walker.getPosition()[0] - w0;
  const dRun = runner.getPosition()[0] - r0;
  assert.ok(Math.abs(dWalk - 3) < 0.15, `walk moved ${dWalk} m in 1 s at 3 m/s`);
  assert.ok(Math.abs(dRun - 7) < 0.15, `run moved ${dRun} m in 1 s at 7 m/s`);
  assert.ok(dRun > dWalk * 2, "running is faster than walking");
  w.destroy();
});

// ---------- walls ----------

test("a wall stops the controller; it does not pass through solid geometry", async () => {
  const w = await createWorld3D();
  addFloor(w);
  w.addBody({ shape: "box", halfExtents: [0.25, 3, 10], position: [3, 3, 0], dynamic: false });
  const c = w.createCharacterController({ position: [0, 2, 0] });
  settle(w, c);
  run(w, 180, () => c.move([1, 0], 4));
  const x = c.getPosition()[0];
  // Wall face at x = 3 - 0.25 = 2.75; the capsule centre stops one radius short.
  assert.ok(x > 2.0 && x < 2.5, `stopped at x=${x}, expected just short of 2.45`);
  w.destroy();
});

test("walking into a wall at an angle slides along it", async () => {
  const w = await createWorld3D();
  addFloor(w);
  w.addBody({ shape: "box", halfExtents: [0.25, 3, 10], position: [3, 3, 0], dynamic: false });
  const c = w.createCharacterController({ position: [0, 2, 0] });
  settle(w, c);
  run(w, 60, () => c.move([1, 1], 4));
  const [x, , z] = c.getPosition();
  assert.ok(x < 2.5, `did not pass the wall, x=${x}`);
  assert.ok(z > 2.0, `slid along the wall, z=${z}`);
  w.destroy();
});

// ---------- slopes ----------

function rampWorld(w, angleDeg) {
  const n = 41;                                 // grid spans x in [-20, 20]
  const t = Math.tan(angleDeg * DEG);
  const heights = new Float32Array(n * n);
  for (let z = 0; z < n; z++) for (let i = 0; i < n; i++) {
    const wx = i - 20;
    heights[z * n + i] = Math.max(0, wx) * t;
  }
  w.addHeightField({ heights, sampleCount: n, cellSize: 1, position: [0, 0, 0] });
  return (x) => Math.max(0, x) * t;
}

test("a slope within the limit (30 deg, limit 45) is climbed and stays grounded", async () => {
  const w = await createWorld3D();
  const h = rampWorld(w, 30);
  const c = w.createCharacterController({ position: [-10, 2, 0], maxSlopeDegrees: 45 });
  settle(w, c);
  // Along a 30 degree face Jolt projects the horizontal velocity onto the surface, so the
  // climb is slower than 2 m/s in x. Run long enough to get well up the slope.
  run(w, 480, () => c.move([1, 0], 2));
  const [x] = c.getPosition();
  const feetY = c.getPosition()[1] - HALF_HEIGHT - RADIUS;
  assert.ok(x > 1.0 && h(x) > 0.5, `climbed to x=${x}, height ${h(x)}`);
  assert.ok(Math.abs(feetY - h(x)) < 0.15, `feet ${feetY} should follow slope height ${h(x)}`);
  assert.equal(c.isGrounded(), true, "grounded on the slope");
  w.destroy();
});

test("a slope above the limit (60 deg, limit 45) cannot be climbed", async () => {
  const w = await createWorld3D();
  rampWorld(w, 60);
  const c = w.createCharacterController({ position: [-10, 2, 0], maxSlopeDegrees: 45 });
  settle(w, c);
  run(w, 360, () => c.move([1, 0], 2));
  const [x] = c.getPosition();
  const feetY = c.getPosition()[1] - HALF_HEIGHT - RADIUS;
  assert.ok(x < 0.6, `should not get far up the steep face, x=${x}`);
  assert.ok(feetY < 0.3, `should not climb it, feetY=${feetY}`);
  w.destroy();
});

// ---------- step climbing ----------

function steppedFloor(w) {
  addFloor(w);
  // A 0.25 m step: top at y = 0.25, spanning x in [0, 10].
  w.addBody({ shape: "box", halfExtents: [5, 0.125, 5], position: [5, 0.125, 0], dynamic: false });
}

test("a step lower than stepHeight is climbed", async () => {
  const w = await createWorld3D();
  steppedFloor(w);
  const c = w.createCharacterController({ position: [-2, 2, 0], stepHeight: 0.35 });
  settle(w, c);
  run(w, 120, () => c.move([1, 0], 2));
  const [x] = c.getPosition();
  const feetY = c.getPosition()[1] - HALF_HEIGHT - RADIUS;
  assert.ok(x > 1.0, `passed the riser, x=${x}`);
  assert.ok(Math.abs(feetY - 0.25) < 0.05, `feet on the step, feetY=${feetY}`);
  w.destroy();
});

test("a step taller than stepHeight blocks the controller", async () => {
  const w = await createWorld3D();
  steppedFloor(w);
  const c = w.createCharacterController({ position: [-2, 2, 0], stepHeight: 0.1 });
  settle(w, c);
  run(w, 120, () => c.move([1, 0], 2));
  const [x] = c.getPosition();
  assert.ok(x < -0.1, `blocked by the 0.25 m riser, x=${x}`);
  w.destroy();
});

// ---------- collision filtering ----------

test("ghost bodies are passed through by controllers but still block rigid bodies", async () => {
  const w = await createWorld3D();
  addFloor(w);
  w.addBody({
    shape: "box", halfExtents: [0.25, 3, 10], position: [3, 3, 0],
    dynamic: false, passThroughCharacters: true,
  });
  const c = w.createCharacterController({ position: [0, 2, 0] });
  settle(w, c);
  run(w, 180, () => c.move([1, 0], 4));
  assert.ok(c.getPosition()[0] > 4.5, `walked through the ghost wall, x=${c.getPosition()[0]}`);
  // A dynamic sphere dropped onto a ghost floor still lands on it: rigid collision is unchanged.
  w.addBody({
    shape: "box", halfExtents: [5, 0.5, 5], position: [20, 2, 0], dynamic: false, passThroughCharacters: true,
  });
  const ball = w.addBody({ shape: "sphere", radius: 0.5, position: [20, 6, 0] });
  run(w, 240);
  const by = w.getPose(ball).position[1];
  assert.ok(by > 2.9 && by < 3.1, `ball rests on ghost floor top y=3, got ${by}`);
  w.destroy();
});

test("a dynamic rigid body blocks a controller; the controller does not push it", async () => {
  // CharacterVirtual only moves other bodies through an application contact callback. This
  // engine installs none, so a rigid body is an obstacle, not something the character shoves.
  const w = await createWorld3D();
  addFloor(w);
  const box = w.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], position: [2, 0.4, 0] });
  const c = w.createCharacterController({ position: [-1, 2, 0] });
  settle(w, c);
  run(w, 120, () => c.move([1, 0], 3));
  const bx = w.getPose(box).position[0];
  assert.ok(Math.abs(bx - 2) < 1e-3, `box was not pushed, x=${bx}`);
  assert.ok(c.getPosition()[0] < 2 - 0.4 - RADIUS + 0.05, `controller stopped at the box, x=${c.getPosition()[0]}`);
  w.destroy();
});

// ---------- multiple controllers ----------

test("two controllers collide with each other; an independent third is unaffected", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const a = w.createCharacterController({ position: [-3, 2, 0] });
  const b = w.createCharacterController({ position: [0, 2, 0] });
  const far = w.createCharacterController({ position: [0, 2, 12] });
  settle(w, a); settle(w, b); settle(w, far);
  run(w, 120, () => { a.move([1, 0], 3); far.move([1, 0], 3); });
  const ax = a.getPosition()[0], bx = b.getPosition()[0];
  assert.ok(ax < bx - 0.5, `a (${ax}) must stop short of b (${bx}), distance is 2*radius`);
  assert.ok(far.getPosition()[0] > 2.5, `far controller moved freely, x=${far.getPosition()[0]}`);
  w.destroy();
});

test("bodyCount includes controllers and dispose removes them from the count", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const a = w.createCharacterController();
  const b = w.createCharacterController({ position: [3, 2, 0] });
  assert.equal(w.bodyCount(), 3);
  a.dispose();
  assert.equal(w.bodyCount(), 2);
  b.dispose();
  assert.equal(w.bodyCount(), 1);
  w.destroy();
});

// ---------- disposal ----------

test("dispose is idempotent and a disposed controller rejects every access", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController();
  c.dispose();
  assert.doesNotThrow(() => c.dispose(), "second dispose is a no-op");
  assert.equal(c.isDisposed(), true);
  assert.throws(() => c.move([1, 0], 1), /disposed/);
  assert.throws(() => c.getPosition(), /disposed/);
  assert.throws(() => c.jump(), /disposed/);
  assert.throws(() => c.setEnabled(false), /disposed/);
  w.destroy();
});

test("destroying the world disposes its controllers and rejects further calls", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const c = w.createCharacterController();
  w.destroy();
  assert.equal(c.isDisposed(), true);
  assert.throws(() => c.getPosition(), /disposed/);
  assert.throws(() => w.createCharacterController(), /destroyed/);
  assert.doesNotThrow(() => w.destroy());
});

test("a disabled controller does not move; re-enabling resumes simulation", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController({ position: [0, 30, 0] });
  c.setEnabled(false);
  run(w, 30);
  assert.equal(c.getPosition()[1], 30, "disabled controller is not simulated");
  assert.equal(c.isEnabled(), false);
  c.setEnabled(true);
  run(w, 30);
  assert.ok(c.getPosition()[1] < 29, "re-enabled controller falls");
  w.destroy();
});

// ---------- invalid input ----------

test("invalid controller configurations are rejected with a clear RangeError", async () => {
  const w = await createWorld3D();
  assert.throws(() => w.createCharacterController({ radius: 0 }), /radius/);
  assert.throws(() => w.createCharacterController({ radius: -1 }), /radius/);
  assert.throws(() => w.createCharacterController({ halfHeight: -1 }), /halfHeight/);
  assert.throws(() => w.createCharacterController({ mass: 0 }), /mass/);
  assert.throws(() => w.createCharacterController({ maxSlopeDegrees: 95 }), /maxSlopeDegrees/);
  assert.throws(() => w.createCharacterController({ maxSlopeDegrees: 0 }), /maxSlopeDegrees/);
  assert.throws(() => w.createCharacterController({ stepHeight: -0.1 }), /stepHeight/);
  assert.throws(() => w.createCharacterController({ jumpSpeed: 0 }), /jumpSpeed/);
  assert.throws(() => w.createCharacterController({ position: [NaN, 0, 0] }), /position/);
  assert.throws(() => w.createCharacterController({ position: [0, 0] }), /position/);
  assert.throws(() => w.createCharacterController({ rotation: [0, 0, 0, 2] }), /unit quaternion/);
  assert.throws(() => w.createCharacterController({ gravity: [0, Infinity, 0] }), /gravity/);
  w.destroy();
});

test("invalid runtime arguments are rejected", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController();
  assert.throws(() => c.move([NaN, 0], 1), /direction/);
  assert.throws(() => c.move([1, 0], -1), /speed/);
  assert.throws(() => c.move([1, 0], Infinity), /speed/);
  assert.throws(() => c.setVelocity([0, 0]), /velocity/);
  assert.throws(() => c.setPosition([0, 0, NaN]), /position/);
  assert.throws(() => c.setGroundSnap(-1), /snapDistance/);
  assert.throws(() => c.setEnabled("yes"), TypeError);
  assert.throws(() => w.step(-1), /dt/);
  assert.throws(() => w.step(NaN), /dt/);
  assert.throws(() => w.step(DT, 0), /substeps/);
  assert.throws(() => w.step(DT, 1.5), /substeps/);
  w.destroy();
});

test("an invalid world fixedTimestep is rejected", async () => {
  await assert.rejects(() => createWorld3D({ fixedTimestep: 0 }), /fixedTimestep/);
  await assert.rejects(() => createWorld3D({ fixedTimestep: -1 }), /fixedTimestep/);
});

// ---------- fixed timestep ----------

test("world exposes the fixed timestep and step() runs whole fixed steps", async () => {
  const w = await createWorld3D();
  assert.equal(w.fixedTimestep, 1 / 60);
  assert.equal(w.step(1 / 30), 2, "one 1/30 s frame is two fixed steps");
  assert.equal(w.step(0.005), 0);
  assert.equal(w.step(0.005), 0);
  assert.equal(w.step(0.005), 0);
  assert.equal(w.step(0.005), 1, "remainder accumulates across calls");
  w.destroy();
});

test("a long frame is capped so the simulation cannot spiral", async () => {
  const w = await createWorld3D();
  assert.equal(w.step(10), 120, "capped at 120 fixed steps per call");
  w.destroy();
});

test("time split across frames gives the same result as the same steps in one frame (determinism)", async () => {
  const script = async (frames) => {
    const w = await createWorld3D();
    addFloor(w);
    const c = w.createCharacterController({ position: [0, 3, 0] });
    for (const dt of frames) { c.move([1, 0], 2); w.step(dt); }
    const p = c.getPosition();
    w.destroy();
    return p;
  };
  const oneFrame = await script([1 / 30, 1 / 30]);
  const twoFrames = await script([1 / 60, 1 / 60, 1 / 60, 1 / 60]);
  assert.deepEqual(oneFrame, twoFrames, "same fixed steps, same result");
});

test("identical scripts in separate worlds produce identical state", async () => {
  const run1 = async () => {
    const w = await createWorld3D();
    addFloor(w);
    w.addBody({ shape: "box", halfExtents: [0.4, 0.4, 0.4], position: [2, 0.4, 0] });
    const c = w.createCharacterController({ position: [-1, 2, 0] });
    for (let i = 0; i < 120; i++) { c.move([1, 0], 3); w.step(DT); }
    const out = [...c.getPosition(), ...c.getVelocity()];
    w.destroy();
    return out;
  };
  assert.deepEqual(await run1(), await run1());
});
