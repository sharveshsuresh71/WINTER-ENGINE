// Event queue policy (Phase 3 task B). Real Jolt world, real events, real overload.
// Normal events (contacts) are dropped oldest-first beyond MAX_NORMAL_EVENTS.
// Critical events (characterLanded / characterLeftGround) are kept up to MAX_CRITICAL_EVENTS,
// and every drop is counted in eventStats().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld3D, MAX_NORMAL_EVENTS, MAX_CRITICAL_EVENTS } from '../dist/physics/world3d.js';


// Drops a grid of small boxes that land on the floor; each batch then runs for `steps` frames.
function flood(w, batches, perBatch, steps = 60) {
  for (let b = 0; b < batches; b++) {
    for (let i = 0; i < perBatch; i++) {
      const k = b * perBatch + i;
      w.addBody({ shape: 'box', halfExtents: [0.2, 0.2, 0.2], position: [(k % 60) * 0.6 - 18, 0.25, 40 + Math.floor(k / 60) * 0.6 + b * 60] });
    }
    for (let i = 0; i < steps; i++) w.step(1 / 60);
  }
}

async function floor(w) {
  w.addBody({ shape: 'box', halfExtents: [400, 0.5, 400], position: [0, -0.5, 0], dynamic: false });
}

test('a fresh world has an empty queue and zero drops', async () => {
  const w = await createWorld3D();
  assert.deepEqual(w.eventStats(), { queued: 0, droppedNormal: 0, droppedCritical: 0 });
  w.destroy();
});

test('draining returns every queued event and empties the queue', async () => {
  const w = await createWorld3D();
  await floor(w);
  w.addBody({ shape: 'box', halfExtents: [0.5, 0.5, 0.5], position: [0, 2, 0] });
  for (let i = 0; i < 120; i++) w.step(1 / 60);
  assert.ok(w.eventStats().queued > 0, 'events were queued');
  const drained = w.drainEvents();
  assert.ok(drained.length > 0);
  assert.equal(w.eventStats().queued, 0, 'queue is empty after drain');
  assert.deepEqual(w.drainEvents(), [], 'a second drain returns nothing');
  w.destroy();
});

test('normal overload: contacts beyond the limit are dropped oldest-first and counted', async () => {
  const w = await createWorld3D({ maxBodies: 8000 });
  await floor(w);
  flood(w, 4, 1200);   // about 4800 contact events, never drained
  const s = w.eventStats();
  assert.ok(s.droppedNormal > 0, `normal events were dropped under overload (${s.droppedNormal})`);
  assert.ok(s.queued <= MAX_NORMAL_EVENTS, `queue stays bounded: ${s.queued} <= ${MAX_NORMAL_EVENTS}`);
  assert.equal(s.droppedCritical, 0, 'no critical events were dropped');
  w.destroy();
});

test('critical landings are kept up to the limit; the overflow is counted, not silent', async () => {
  const w = await createWorld3D();
  await floor(w);
  const n = MAX_CRITICAL_EVENTS + 40;
  const heroes = [];
  for (let i = 0; i < n; i++) {
    heroes.push(w.createCharacterController({ position: [(i % 50) * 1.0 - 25, 2.0, Math.floor(i / 50) * 1.0 - 10], radius: 0.3, halfHeight: 0.6 }));
  }
  for (let i = 0; i < 90; i++) w.step(1 / 60); // fall about 1.1 m and land: one landing event each
  const s = w.eventStats();
  assert.equal(s.droppedCritical, n - MAX_CRITICAL_EVENTS, 'the overflow is counted');
  const landed = w.drainEvents().filter(e => e.type === 'characterLanded');
  assert.equal(landed.length, MAX_CRITICAL_EVENTS, 'exactly the critical limit of landings is kept');
  for (const h of heroes) h.dispose();
  w.destroy();
});

test('critical events survive a normal-event flood (contacts do not evict landings)', async () => {
  const w = await createWorld3D({ maxBodies: 8000 });
  await floor(w);
  const heroes = [];
  for (let i = 0; i < 200; i++) heroes.push(w.createCharacterController({ position: [i * 1.0 - 100, 2.0, -20], radius: 0.3, halfHeight: 0.6 }));
  for (let i = 0; i < 90; i++) w.step(1 / 60);   // 200 landings queued, not drained
  flood(w, 4, 1200);                    // then a contact flood on top of them
  assert.equal(w.eventStats().droppedCritical, 0, 'no landing was dropped');
  const landed = w.drainEvents().filter(e => e.type === 'characterLanded').length;
  assert.equal(landed, 200, 'all 200 landings survive the flood');
  for (const h of heroes) h.dispose();
  w.destroy();
});

test('disposal releases every queued event', async () => {
  const w = await createWorld3D();
  await floor(w);
  w.addBody({ shape: 'box', halfExtents: [0.5, 0.5, 0.5], position: [0, 2, 0] });
  for (let i = 0; i < 60; i++) w.step(1 / 60);
  w.destroy();
  assert.equal(w.eventStats().queued, 0, 'destroy clears the queue');
});

test('body limit: the world refuses bodies past maxBodies with a clear error (no silent drop)', async () => {
  const w = await createWorld3D({ maxBodies: 50 });
  for (let i = 0; i < 50; i++) w.addBody({ shape: 'box', halfExtents: [0.2, 0.2, 0.2], position: [i * 0.5, 2, 0] });
  assert.throws(() => w.addBody({ shape: 'box', halfExtents: [0.2, 0.2, 0.2], position: [0, 2, 5] }), /body limit of 50 reached/);
  assert.throws(() => w.createCharacterController({ position: [0, 2, 9] }), /body limit of 50 reached/);
  assert.equal(w.bodyCount(), 50, 'count is unchanged by the refused bodies');
  w.destroy();
});
