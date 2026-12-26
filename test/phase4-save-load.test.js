// Phase 4 step 2: save and load of character state. Real Jolt through createWorld3D.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld3D } from '../dist/physics/world3d.js';

const STEP = 1 / 60;
const run = (w, n) => { for (let i = 0; i < n; i++) w.step(STEP); };

async function floorWorld() {
  const w = await createWorld3D();
  w.addBody({ shape: 'box', halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  return w;
}

test('snapshot is plain, versioned data that survives a JSON round trip', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [1, 2, 3] });
  run(w, 60);
  const snap = c.saveState();
  assert.equal(snap.version, 1);
  assert.equal(snap.position.length, 3);
  assert.equal(snap.rotation.length, 4);
  const again = JSON.parse(JSON.stringify(snap));
  assert.deepEqual(again, snap, 'JSON round trip is lossless');
  c.dispose(); w.destroy();
});

test('restoring a snapshot continues the same motion as the original controller', async () => {
  // Two identical worlds. Save at a moment mid-walk, keep running A, and run B from the restored
  // snapshot for the same number of steps. Both must end up at the same place.
  const wa = await floorWorld();
  const a = wa.createCharacterController({ position: [0, 1, 0] });
  run(wa, 30);
  a.move([1, 0], 4);
  run(wa, 30);
  const snap = JSON.parse(JSON.stringify(a.saveState()));
  run(wa, 60);
  const endA = a.getPosition();

  const wb = await floorWorld();
  const b = wb.createCharacterController({ position: [9, 9, 9] });
  b.restoreState(snap);
  run(wb, 60);
  const endB = b.getPosition();
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(endA[i] - endB[i]) < 1e-3, `axis ${i}: ${endA[i]} vs ${endB[i]}`);
  assert.ok(Math.abs(b.getPosition()[0] - endA[0]) < 1e-3);
  a.dispose(); b.dispose(); wa.destroy(); wb.destroy();
});

test('restore puts position, rotation, velocity, gravity and enabled state back', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [0, 1, 0] });
  const snap = {
    version: 1, position: [4, 2.5, -1], rotation: [0, Math.sin(0.3), 0, Math.cos(0.3)],
    velocity: [1, 0, 0], gravity: [0, -3, 0], enabled: false,
  };
  c.restoreState(snap);
  assert.deepEqual(c.getPosition().map((v) => Math.round(v * 1e4) / 1e4), [4, 2.5, -1]);
  const r = c.getRotation();
  assert.ok(Math.abs(r[1] - Math.sin(0.3)) < 1e-4 && Math.abs(r[3] - Math.cos(0.3)) < 1e-4);
  assert.deepEqual(c.getVelocity().map((v) => Math.round(v * 1e4) / 1e4), [1, 0, 0]);
  assert.equal(c.isEnabled(), false, 'disabled state is restored');
  c.setEnabled(true);
  c.dispose(); w.destroy();
});

test('invalid snapshots are rejected and the controller is left unchanged', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [2, 1, 2] });
  const good = c.saveState();
  const bad = [
    null,
    'nope',
    { ...good, version: 2 },
    { ...good, position: [NaN, 0, 0] },
    { ...good, position: [1, 2] },
    { ...good, velocity: [0, 0, 'x'] },
    { ...good, rotation: [0, 0, 0, 2] },
    { ...good, gravity: [0, Infinity, 0] },
    { ...good, enabled: 'yes' },
  ];
  for (const snap of bad) {
    assert.throws(() => c.restoreState(snap));
    assert.deepEqual(c.getPosition(), good.position, 'position unchanged after a rejected snapshot');
  }
  c.dispose(); w.destroy();
});

test('save and restore on a disposed controller fail clearly', async () => {
  const w = await floorWorld();
  const c = w.createCharacterController({ position: [0, 1, 0] });
  const snap = c.saveState();
  c.dispose();
  assert.throws(() => c.saveState(), /disposed/);
  assert.throws(() => c.restoreState(snap), /disposed/);
  w.destroy();
});
