// Public CharacterController API contract, run headless against the real Jolt solver (Node + WASM).
// Not browser tests; no GPU or hardware performance is claimed here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

const DT = 1 / 60;
const PUBLIC_CONTROLLER_METHODS = [
  "move", "jump", "setVelocity", "getVelocity", "setGravity", "setGroundSnap", "isGrounded",
  "getPosition", "setPosition", "getRotation", "setRotation", "setEnabled", "isEnabled",
  "isDisposed", "dispose",
];

function addFloor(w) {
  return w.addBody({ shape: "box", halfExtents: [50, 0.5, 50], position: [0, -0.5, 0], dynamic: false });
}
function run(w, frames, fn) {
  for (let i = 0; i < frames; i++) { fn?.(i); w.step(DT); }
}

// ---------- surface: nothing raw leaks ----------

test("the world object exposes no raw Jolt objects", async () => {
  const w = await createWorld3D();
  for (const key of ["jolt", "system", "bi"]) assert.equal(key in w, false, `world.${key} must not be exposed`);
  w.destroy();
});

test("the controller exposes only the documented methods and plain fields", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController();
  for (const m of PUBLIC_CONTROLLER_METHODS) assert.equal(typeof c[m], "function", `missing ${m}`);
  assert.equal(typeof c.handle, "number");
  // Every own property must be a plain number or function. An embind object would fail here.
  for (const key of Object.keys(c)) {
    const t = typeof c[key];
    assert.ok(t === "number" || t === "function", `controller.${key} is ${t}`);
  }
  // Returned values are plain arrays of numbers, never Jolt wrappers.
  for (const v of [c.getPosition(), c.getVelocity(), c.getRotation()]) {
    assert.ok(Array.isArray(v) && v.every(x => typeof x === "number"), `non-plain value ${v}`);
  }
  c.dispose();
  w.destroy();
});

test("contact events carry body handles, never native pointers", async () => {
  const w = await createWorld3D();
  const floor = addFloor(w);
  const ball = w.addBody({ shape: "sphere", radius: 0.5, position: [0, 3, 0] });
  const seen = [];
  for (let i = 0; i < 180; i++) { w.step(DT); seen.push(...w.drainEvents()); }
  assert.ok(seen.length > 0, "a contact was reported");
  const handles = new Set([floor, ball]);
  for (const e of seen) {
    for (const h of [e.a, e.b]) {
      assert.ok(h === undefined || handles.has(h), `event value ${h} is not one of our handles`);
    }
  }
  w.destroy();
});

// ---------- input validation ----------

test("creation options are validated with a RangeError or TypeError naming the field", async () => {
  const w = await createWorld3D();
  const bad = [
    [{ mass: NaN }, /mass/], [{ jumpSpeed: NaN }, /jumpSpeed/], [{ stepHeight: Infinity }, /stepHeight/],
    [{ snapDistance: -1 }, /snapDistance/], [{ maxSlopeDegrees: NaN }, /maxSlopeDegrees/],
    [{ gravity: "down" }, /gravity/], [{ position: [0, 0, Infinity] }, /position/],
    [{ rotation: [0, 0, 0] }, /rotation/], [{ radius: NaN }, /radius/],
  ];
  for (const [opts, re] of bad) assert.throws(() => w.createCharacterController(opts), re, JSON.stringify(opts));
  w.destroy();
});

test("runtime arguments are validated", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController();
  assert.throws(() => c.move("left", 1), /direction/);
  assert.throws(() => c.move([0, 1, 0], 1), /direction/);
  assert.throws(() => c.move([0, 0], NaN), /speed/);
  assert.throws(() => c.setVelocity([1, NaN, 0]), /velocity/);
  assert.throws(() => c.setGravity([0, 0]), /gravity/);
  assert.throws(() => c.setGroundSnap(NaN), /snapDistance/);
  assert.throws(() => c.setPosition(null), /position/);
  assert.throws(() => c.setEnabled(1), TypeError);
  c.dispose();
  w.destroy();
});

// ---------- quaternions: rejected consistently ----------

test("rotations must be unit quaternions, at creation and in setRotation", async () => {
  const w = await createWorld3D();
  assert.throws(() => w.createCharacterController({ rotation: [0, 0, 0, 0] }), /unit quaternion/);
  assert.throws(() => w.createCharacterController({ rotation: [0, 0, 0, 1.5] }), /unit quaternion/);
  const c = w.createCharacterController();
  assert.throws(() => c.setRotation([0, 0, 0, 0]), /unit quaternion/);
  assert.throws(() => c.setRotation([0, 0, 0, 2]), /unit quaternion/);
  c.setRotation([0, 0, 0, 1]);
  assert.deepEqual(c.getRotation(), [0, 0, 0, 1]);
  c.dispose();
  w.destroy();
});

// ---------- lifecycle ----------

test("a disposed controller cannot be reused; repeated disposal is safe", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const c = w.createCharacterController();
  c.dispose();
  c.dispose();
  c.dispose();
  assert.equal(c.isDisposed(), true);
  for (const call of [() => c.move([1, 0], 1), () => c.jump(), () => c.getPosition(), () => c.setEnabled(true), () => c.isGrounded()]) {
    assert.throws(call, /disposed/);
  }
  w.destroy();
});

test("legacy handle wrappers reject a disposed controller's handle", async () => {
  const w = await createWorld3D();
  const c = w.createCharacterController();
  const h = c.handle;
  c.dispose();
  assert.throws(() => w.moveCharacter(h, { direction: [1, 0], speed: 1 }), /not a character/);
  assert.throws(() => w.characterState(h), /not a character/);
  w.destroy();
});

test("handles are not reused after a controller is disposed", async () => {
  const w = await createWorld3D();
  const a = w.createCharacterController();
  const ha = a.handle;
  a.dispose();
  const b = w.createCharacterController();
  assert.notEqual(b.handle, ha);
  w.destroy();
});

test("controller creation and disposal do not grow the WASM heap over many cycles", async () => {
  // The heap only grows in whole pages, so this catches large or steady leaks, not every byte.
  // It is an observed page-level check, not a proof of zero leaks.
  const w = await createWorld3D();
  addFloor(w);
  const cycle = (n) => {
    for (let i = 0; i < n; i++) {
      const c = w.createCharacterController({ position: [i * 0.01, 2, 0] });
      c.move([1, 0], 2);
      w.step(DT);
      c.dispose();
    }
  };
  cycle(200);
  const before = w.memoryStats();
  cycle(2000);
  const after = w.memoryStats();
  assert.equal(after.controllers, 0, "no live controllers left");
  assert.equal(after.wasmHeapBytes, before.wasmHeapBytes, "WASM heap did not grow");
  w.destroy();
});

// ---------- independence ----------

test("multiple controllers keep independent state", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const a = w.createCharacterController({ position: [-5, 2, 0] });
  const b = w.createCharacterController({ position: [5, 2, 0] });
  run(w, 60);
  run(w, 60, () => a.move([1, 0], 2));
  // move() sets a velocity that persists, so stop a explicitly during b's phase.
  run(w, 60, () => { a.move([0, 0], 0); b.move([0, 1], 3); });
  const [ax, , az] = a.getPosition();
  const [bx, , bz] = b.getPosition();
  assert.ok(Math.abs(ax - (-5 + 2)) < 0.15 && Math.abs(az) < 0.05, `a at ${ax},${az}`);
  assert.ok(Math.abs(bx - 5) < 0.05 && Math.abs(bz - 3) < 0.15, `b at ${bx},${bz}`);
  a.dispose();
  assert.equal(b.isDisposed(), false, "disposing one leaves the other alive");
  assert.equal(b.isGrounded(), true);
  w.destroy();
});

test("setVelocity on one controller does not change another", async () => {
  const w = await createWorld3D({ gravity: [0, 0, 0] });
  const a = w.createCharacterController({ position: [0, 5, 0] });
  const b = w.createCharacterController({ position: [10, 5, 0] });
  a.setVelocity([3, 0, 0]);
  run(w, 60);
  assert.ok(a.getPosition()[0] > 2.5, "a moved");
  assert.ok(Math.abs(b.getPosition()[0] - 10) < 1e-6, "b did not move");
  assert.deepEqual(b.getVelocity(), [0, 0, 0]);
  w.destroy();
});

// ---------- fixed timestep and determinism ----------

test("fixed timestep is exposed and the simulation is deterministic across frame splits", async () => {
  const run1 = async (dts) => {
    const w = await createWorld3D();
    addFloor(w);
    const c = w.createCharacterController({ position: [0, 4, 0] });
    for (const dt of dts) { c.move([1, 0], 2); w.step(dt); }
    const out = [c.getPosition(), c.getVelocity()];
    w.destroy();
    return out;
  };
  const w0 = await createWorld3D();
  assert.equal(w0.fixedTimestep, 1 / 60);
  w0.destroy();
  assert.deepEqual(await run1([1 / 30, 1 / 30, 1 / 30]), await run1([1 / 60, 1 / 60, 1 / 60, 1 / 60, 1 / 60, 1 / 60]));
});

// ---------- legacy wrappers ----------

test("legacy wrappers drive the same controller as the public API", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const h = w.addCharacter({ position: [0, 2, 0] });
  for (let i = 0; i < 120; i++) { w.moveCharacter(h, { direction: [0, 0], speed: 4 }); w.step(DT); }
  const legacy = w.characterState(h);
  assert.equal(legacy.grounded, true, "legacy state reports grounded");
  assert.ok(Math.abs(legacy.feetY) < 0.05, `feet at floor, ${legacy.feetY}`);
  w.moveCharacter(h, { jump: true });
  w.step(DT);
  assert.ok(w.characterState(h).velocity[1] > 0, "legacy jump gives upward velocity");
  assert.equal(w.bodyCount(), 2, "floor body plus one controller");
  w.destroy();
});

test("legacy and public handles of the same controller agree on state", async () => {
  const w = await createWorld3D();
  addFloor(w);
  const c = w.createCharacterController({ position: [0, 2, 0] });
  run(w, 120);
  const s = w.characterState(c.handle);
  assert.deepEqual(s.position, c.getPosition());
  assert.equal(s.grounded, c.isGrounded());
  w.destroy();
});

test("world destroy disposes every controller and later calls fail clearly", async () => {
  const w = await createWorld3D();
  const a = w.createCharacterController();
  const b = w.createCharacterController();
  w.destroy();
  assert.equal(a.isDisposed(), true);
  assert.equal(b.isDisposed(), true);
  assert.throws(() => w.createCharacterController(), /destroyed/);
  assert.doesNotThrow(() => w.destroy());
  assert.doesNotThrow(() => a.dispose());
});
