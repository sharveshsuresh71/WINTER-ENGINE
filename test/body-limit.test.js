import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

const box = (x) => ({ shape: "box", halfExtents: [0.5, 0.5, 0.5], position: [x, 5, 0] });

test("rigid bodies: one below the limit is accepted", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  w.addBody(box(0)); w.addBody(box(2));
  assert.equal(w.bodyCount(), 2);
  w.destroy();
});

test("rigid bodies: exactly at the limit is accepted", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  for (let i = 0; i < 3; i++) w.addBody(box(i * 2));
  assert.equal(w.bodyCount(), 3);
  w.destroy();
});

test("rigid bodies: one above the limit is rejected with no count change", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  for (let i = 0; i < 3; i++) w.addBody(box(i * 2));
  assert.throws(() => w.addBody(box(10)), RangeError);
  assert.equal(w.bodyCount(), 3);
  for (let i = 0; i < 60; i++) w.step(1 / 60);
  assert.equal(w.bodyCount(), 3, "world still consistent after a rejected add");
  w.destroy();
});

test("character controllers: one below the limit is accepted", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  w.createCharacterController({ position: [0, 1, 0] });
  w.createCharacterController({ position: [3, 1, 0] });
  assert.equal(w.bodyCount(), 2);
  w.destroy();
});

test("character controllers: exactly at the limit is accepted", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  for (let i = 0; i < 3; i++) w.createCharacterController({ position: [i * 3, 1, 0] });
  assert.equal(w.bodyCount(), 3);
  w.destroy();
});

test("character controllers: one above the limit is rejected with no count change", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  for (let i = 0; i < 3; i++) w.createCharacterController({ position: [i * 3, 1, 0] });
  assert.throws(() => w.createCharacterController({ position: [20, 1, 0] }), RangeError);
  assert.throws(() => w.addCharacter({ position: [21, 1, 0] }), RangeError);
  assert.equal(w.bodyCount(), 3);
  w.destroy();
});

test("bodies and controllers share one budget", async () => {
  const w = await createWorld3D({ maxBodies: 3 });
  w.addBody(box(0));
  w.createCharacterController({ position: [3, 1, 0] });
  w.addBody(box(6));
  assert.equal(w.bodyCount(), 3);
  assert.throws(() => w.createCharacterController({ position: [9, 1, 0] }), RangeError);
  assert.throws(() => w.addBody(box(12)), RangeError);
  w.destroy();
});

test("removing a body frees capacity for a controller", async () => {
  const w = await createWorld3D({ maxBodies: 2 });
  const b = w.addBody(box(0));
  w.addBody(box(2));
  assert.throws(() => w.addBody(box(4)), RangeError);
  w.removeBody(b);
  assert.equal(w.bodyCount(), 1);
  w.createCharacterController({ position: [6, 1, 0] });
  assert.equal(w.bodyCount(), 2);
  w.destroy();
});

test("disposing a controller frees capacity for a body", async () => {
  const w = await createWorld3D({ maxBodies: 1 });
  const c = w.createCharacterController({ position: [0, 1, 0] });
  assert.throws(() => w.addBody(box(3)), RangeError);
  c.dispose();
  assert.equal(w.bodyCount(), 0);
  w.addBody(box(3));
  assert.equal(w.bodyCount(), 1);
  w.destroy();
});
