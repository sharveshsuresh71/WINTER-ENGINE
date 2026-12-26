// Phase 4 step 2: Play session character API. Stable entity ids, typed gameplay events, listener
// cleanup on Stop, and no leaked physics after repeated Play/Stop. Real Jolt through createWorld3D.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld3D } from '../dist/physics/world3d.js';
import { PlaySession } from '../dist/game/runtime/play-session.js';

const floor = {
  id: 'floor', name: 'Floor', hasParent: false,
  body: { motion: 'static', shape: 'box', halfExtents: [20, 0.5, 20] },
  position: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
};
const hero = {
  id: 'hero', name: 'Hero', hasParent: false,
  character: { radius: 0.3, halfHeight: 0.6, moveSpeed: 4, jumpSpeed: 5 },
  position: [0, 3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
};

const worlds = [];
const factory = async (options) => { const w = await createWorld3D(options); worlds.push(w); return w; };
const start = () => PlaySession.start([floor, hero], { createWorld: factory });
const stepFor = (s, seconds, input) => { for (let i = 0; i < Math.round(seconds * 60); i++) s.step(1 / 60, input); };

test('events report stable entity ids: the hero lands on the floor, with the floor named', async () => {
  const s = await start();
  const events = [];
  s.onEvent((e) => events.push(e));
  stepFor(s, 1);
  const landed = events.find((e) => e.type === 'characterLanded');
  assert.ok(landed, 'a landing event is delivered');
  assert.equal(landed.entityId, 'hero');
  const contact = events.find((e) => e.type === 'characterContact' && e.entityId === 'hero');
  assert.ok(contact, 'a contact event is delivered');
  assert.equal(contact.otherId, 'floor', 'the contact names the floor entity, not a physics handle');
  s.stop();
});

test('a jump reports leaving the ground and landing again, under the same id', async () => {
  const s = await start();
  const events = [];
  s.onEvent((e) => events.push(e));
  stepFor(s, 1);
  events.length = 0;
  assert.equal(s.jump(), true);
  stepFor(s, 2);
  assert.ok(events.some((e) => e.type === 'characterLeftGround' && e.entityId === 'hero'));
  assert.ok(events.some((e) => e.type === 'characterLanded' && e.entityId === 'hero'));
  s.stop();
});

test('unsubscribe stops delivery; a listener that throws does not stop the simulation', async () => {
  const s = await start();
  let calls = 0;
  const off = s.onEvent(() => { calls++; });
  stepFor(s, 1);
  const seen = calls;
  assert.ok(seen > 0);
  off();
  s.jump();
  stepFor(s, 1);
  assert.equal(calls, seen, 'no calls after unsubscribing');
  s.onEvent(() => { throw new Error('game code failure'); });
  s.jump();
  stepFor(s, 1);
  assert.ok(s.listenerErrors > 0, 'listener failures are counted');
  assert.equal(s.active, true, 'the session keeps running');
  s.stop();
});

test('stop() removes every listener and rejects new subscriptions until restarted', async () => {
  const s = await start();
  s.onEvent(() => {});
  s.stop();
  assert.throws(() => s.onEvent(() => {}), /not active/);
  assert.equal(s.active, false);
});

test('onEvent rejects non-functions', async () => {
  const s = await start();
  assert.throws(() => s.onEvent('not a function'), TypeError);
  s.stop();
});

test('Play/Stop: 50 cycles keep the same entity id and leave no controllers or bodies behind', async () => {
  const ids = new Set();
  const before = worlds.length;
  for (let cycle = 0; cycle < 50; cycle++) {
    const s = await start();
    const events = [];
    s.onEvent((e) => events.push(e));
    stepFor(s, 1);   // long enough to fall from y=3 and land, so the cycle produces events
    assert.ok(events.some((e) => e.type === 'characterLanded'), `cycle ${cycle}: the hero lands`);
    for (const e of events) ids.add(e.entityId);
    assert.equal(s.characterEntityId, 'hero', `cycle ${cycle}: character id is stable`);
    s.stop();
    assert.equal(s.world, null, `cycle ${cycle}: world released`);
  }
  assert.deepEqual([...ids], ['hero'], 'events always name the scene entity, never a physics handle');
  const mine = worlds.slice(before);
  assert.equal(mine.length, 50);
  for (const w of mine) {
    const m = w.memoryStats();
    assert.equal(m.controllers, 0, 'no controller left after stop');
    assert.equal(m.bodies, 0, 'no body left after stop');
  }
});
