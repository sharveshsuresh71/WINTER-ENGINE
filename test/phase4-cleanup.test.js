// Phase 4: disposing characters and bodies releases their resources; a destroyed world rejects use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld3D } from '../dist/physics/world3d.js';

const box = (x) => ({ shape: 'box', halfExtents: [0.5, 0.5, 0.5], position: [x, 5, 0] });

test('disposing a character releases its budget slot and its controller is marked disposed', async () => {
  const w = await createWorld3D({ maxBodies: 2 });
  const c = w.createCharacterController({ position: [0, 1, 0] });
  assert.equal(w.bodyCount(), 1);
  c.dispose();
  assert.equal(c.isDisposed(), true);
  assert.equal(w.bodyCount(), 0);
  assert.throws(() => c.move([1, 0], 1), /disposed/);
  // Both slots are free again.
  w.addBody(box(0)); w.addBody(box(2));
  assert.equal(w.bodyCount(), 2);
  w.destroy();
});

test('disposing a character twice is harmless and does not double-release', async () => {
  const w = await createWorld3D({ maxBodies: 2 });
  const c = w.createCharacterController({ position: [0, 1, 0] });
  c.dispose();
  c.dispose();
  assert.equal(w.bodyCount(), 0);
  w.destroy();
});

test('removing a rigid body releases its slot and the slot can be reused', async () => {
  const w = await createWorld3D({ maxBodies: 1 });
  const h = w.addBody(box(0));
  assert.equal(w.bodyCount(), 1);
  w.removeBody(h);
  assert.equal(w.bodyCount(), 0);
  w.addBody(box(3));
  assert.equal(w.bodyCount(), 1);
  w.destroy();
});

test('after destroy, the world rejects new bodies and characters', async () => {
  const w = await createWorld3D({ maxBodies: 4 });
  w.destroy();
  assert.throws(() => w.addBody(box(0)));
  assert.throws(() => w.createCharacterController({ position: [0, 1, 0] }));
});
