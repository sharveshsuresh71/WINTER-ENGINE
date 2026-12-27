// P0 bounded physics event queue: overflow policy, counters, and real physics under a full queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventQueue } from '../dist/physics/world3d.js';
import { createWorld3D } from '../dist/physics/world3d.js';

const contact = (i) => ({ type: 'contactAdded', a: i, b: i + 1 });
const landed = (c) => ({ type: 'characterLanded', character: c });
const left = (c) => ({ type: 'characterLeftGround', character: c });

test('the queue never holds more than its capacity', () => {
  const q = createEventQueue(3);
  for (let i = 0; i < 10; i++) q.push(contact(i));
  assert.equal(q.stats().queued, 3);
  assert.equal(q.stats().dropped, 7, 'the seven ordinary events beyond capacity are counted as dropped');
  assert.equal(q.stats().droppedCritical, 0);
});

test('ordinary events that overflow are dropped, and the earliest ones are kept', () => {
  const q = createEventQueue(2);
  q.push(contact(1)); q.push(contact(2)); q.push(contact(3));
  assert.deepEqual(q.drain().map(e => e.a), [1, 2]);
});

test('a critical landing event survives a full queue of ordinary contacts', () => {
  const q = createEventQueue(3);
  q.push(contact(1)); q.push(contact(2)); q.push(contact(3));
  q.push(landed(7));
  const out = q.drain();
  assert.equal(out.length, 3);
  assert.ok(out.some(e => e.type === 'characterLanded' && e.character === 7), 'landed event was kept');
  assert.equal(q.stats().droppedCritical, 0, 'no critical event was lost');
  assert.equal(q.stats().dropped, 1, 'one ordinary event made room');
});

test('a critical leave-ground event survives a full queue of ordinary contacts', () => {
  const q = createEventQueue(2);
  q.push(contact(1)); q.push(contact(2));
  q.push(left(4));
  assert.ok(q.drain().some(e => e.type === 'characterLeftGround'));
});

test('a queue full of critical events loses the oldest one and counts it', () => {
  const q = createEventQueue(2);
  q.push(landed(1)); q.push(left(2));
  q.push(landed(3));
  const out = q.drain();
  assert.deepEqual(out.map(e => e.character), [2, 3]);
  assert.equal(q.stats().droppedCritical, 1);
  assert.equal(q.stats().dropped, 1);
});

test('drain empties the queue and the counters keep their totals', () => {
  const q = createEventQueue(1);
  q.push(contact(1)); q.push(contact(2));
  assert.equal(q.drain().length, 1);
  assert.equal(q.stats().queued, 0);
  assert.equal(q.stats().dropped, 1);
  q.push(contact(3));
  assert.equal(q.stats().queued, 1);
});

test('clear drops queued events without touching the counters', () => {
  const q = createEventQueue(1);
  q.push(contact(1)); q.push(contact(2));
  q.clear();
  assert.equal(q.stats().queued, 0);
  assert.equal(q.stats().dropped, 1);
});

test('the capacity must be a positive integer', () => {
  assert.throws(() => createEventQueue(0), RangeError);
  assert.throws(() => createEventQueue(1.5), RangeError);
  assert.throws(() => createEventQueue(-3), RangeError);
});

test('a real world with a small cap stays bounded under a burst of contacts', async () => {
  const w = await createWorld3D({ maxEvents: 4 });
  w.addBody({ shape: 'box', halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  for (let i = 0; i < 30; i++) {
    w.addBody({ shape: 'box', halfExtents: [0.5, 0.5, 0.5], position: [(i % 6) * 1.2 - 3, 2 + Math.floor(i / 6) * 1.2, 0] });
  }
  for (let s = 0; s < 240; s++) w.step(1 / 60);
  const stats = w.eventStats();
  assert.ok(stats.queued <= 4, `queued ${stats.queued} must not exceed the cap of 4`);
  assert.ok(stats.dropped > 0, `a burst of ${30} falling boxes must overflow a cap of 4 (dropped ${stats.dropped})`);
  const drained = w.drainEvents();
  assert.ok(drained.length <= 4);
  assert.equal(w.eventStats().queued, 0, 'draining empties the queue');
  w.destroy();
});

test('a real character landing is delivered even while the queue is saturated', async () => {
  const w = await createWorld3D({ maxEvents: 2 });
  w.addBody({ shape: 'box', halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  // Saturate the queue first with box-on-box contacts.
  for (let i = 0; i < 6; i++) {
    w.addBody({ shape: 'box', halfExtents: [0.5, 0.5, 0.5], position: [i * 1.2 - 3, 1, 0] });
  }
  const hero = w.createCharacterController({ position: [0, 4, 0], radius: 0.3, halfHeight: 0.6 });
  const seen = [];
  for (let s = 0; s < 240; s++) { w.step(1 / 60); seen.push(...w.drainEvents()); }
  assert.ok(seen.some(e => e.type === 'characterLanded' && e.character === hero.handle),
    'the landing must be reported even when contacts were competing for the queue');
  hero.dispose(); w.destroy();
});
