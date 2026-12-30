// Origin rebasing tests: world-coordinate system, active origin tracking, rebase of objects,
// preservation of relative positions, camera and navigation updates, stable save/export coords.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OriginRebaser } from "../dist/core/origin-rebasing.js";

test("origin starts at zero", () => {
  const rebaser = new OriginRebaser();
  assert.deepEqual(rebaser.getOrigin(), [0, 0, 0]);
  assert.equal(rebaser.rebaseCount, 0);
});

test("setOrigin changes origin without rebasing listeners", () => {
  const rebaser = new OriginRebaser();
  let notified = false;
  rebaser.onRebaseEvent(() => { notified = true; });
  rebaser.setOrigin([100, 0, 0]);
  assert.deepEqual(rebaser.getOrigin(), [100, 0, 0]);
  assert.equal(rebaser.rebaseCount, 0);
  assert.ok(!notified, "setOrigin does not notify listeners");
});

test("rebase shifts origin and notifies listeners", () => {
  const rebaser = new OriginRebaser();
  const notifications = [];
  rebaser.onRebaseEvent((origin) => { notifications.push([...origin]); });
  
  rebaser.rebase([100, 50, -200]);
  assert.deepEqual(rebaser.getOrigin(), [100, 50, -200]);
  assert.equal(rebaser.rebaseCount, 1);
  assert.equal(notifications.length, 1);
  assert.deepEqual(notifications[0], [100, 50, -200]);
});

test("worldToLocal converts world coords to local", () => {
  const rebaser = new OriginRebaser();
  rebaser.rebase([100, 50, -200]);
  
  // World position (150, 60, -190) is 50 units from origin
  const local = rebaser.worldToLocal([150, 60, -190]);
  assert.deepEqual(local, [50, 10, 10]);
});

test("localToWorld converts local coords to world", () => {
  const rebaser = new OriginRebaser();
  rebaser.rebase([100, 50, -200]);
  
  const world = rebaser.localToWorld([50, 10, 10]);
  assert.deepEqual(world, [150, 60, -190]);
});

test("rebase preserves relative positions", () => {
  const rebaser = new OriginRebaser();
  
  // Two objects at world positions
  const obj1World = [1000, 0, 0];
  const obj2World = [1010, 0, 0];
  const relativeBefore = [obj2World[0] - obj1World[0], obj2World[1] - obj1World[1], obj2World[2] - obj1World[2]];
  
  // Rebase origin to obj1
  rebaser.rebase(obj1World);
  
  // After rebase, both objects should be shifted by -origin
  const obj1Local = rebaser.worldToLocal(obj1World);
  const obj2Local = rebaser.worldToLocal(obj2World);
  
  // Both should now be near origin
  assert.ok(Math.abs(obj1Local[0]) < 0.001, "obj1 at origin after rebase");
  assert.ok(Math.abs(obj1Local[1]) < 0.001);
  assert.ok(Math.abs(obj1Local[2]) < 0.001);
  
  // Relative positions preserved
  const relativeAfter = [obj2Local[0] - obj1Local[0], obj2Local[1] - obj1Local[1], obj2Local[2] - obj1Local[2]];
  assert.deepEqual(relativeAfter, relativeBefore);
});

test("multiple rebases accumulate correctly", () => {
  const rebaser = new OriginRebaser();
  
  rebaser.rebase([100, 0, 0]);
  rebaser.rebase([200, 0, 0]);
  rebaser.rebase([300, 0, 0]);
  
  assert.deepEqual(rebaser.getOrigin(), [300, 0, 0]);
  assert.equal(rebaser.rebaseCount, 3);
  
  // World position 350,0,0 should be 50 units from origin
  const local = rebaser.worldToLocal([350, 0, 0]);
  assert.deepEqual(local, [50, 0, 0]);
});

test("serialize and deserialize", () => {
  const rebaser = new OriginRebaser();
  rebaser.rebase([123, 456, 789]);
  
  const serialized = rebaser.serialize();
  assert.deepEqual(serialized.origin, [123, 456, 789]);
  assert.equal(serialized.rebaseCount, 1);
  
  const rebaser2 = new OriginRebaser();
  rebaser2.deserialize(serialized);
  assert.deepEqual(rebaser2.getOrigin(), [123, 456, 789]);
  assert.equal(rebaser2.rebaseCount, 1);
  
  // World position 124,456,789 should be 1 unit from origin
  const local = rebaser2.worldToLocal([124, 456, 789]);
  assert.deepEqual(local, [1, 0, 0]);
});

test("listener cleanup via unsubscribe", () => {
  const rebaser = new OriginRebaser();
  let count = 0;
  const unsubscribe = rebaser.onRebaseEvent(() => { count++; });
  
  rebaser.rebase([10, 0, 0]);
  assert.equal(count, 1);
  
  unsubscribe();
  rebaser.rebase([20, 0, 0]);
  assert.equal(count, 1, "unsubscribed listener not called again");
});

test("200 repeated rebases keep world/local round trips exact and leak no listeners", () => {
  const rebaser = new OriginRebaser();
  let eventCount = 0;
  const unsubscribe = rebaser.onRebaseEvent(() => { eventCount++; });
  for (let i = 1; i <= 200; i++) {
    rebaser.rebase([i * 1e6, 0, 0]); // origin walks out to 2e8
    const w = [i * 1e6 + 5, 2, -3];
    const rt = rebaser.localToWorld(rebaser.worldToLocal(w));
    assert.ok(Math.abs(rt[0] - w[0]) < 1e-3, "round-trip drift at rebase " + i + ": " + rt[0] + " vs " + w[0]);
    assert.equal(rt[1], w[1]);
    assert.equal(rt[2], w[2]);
    // The point of rebasing: local coordinates stay in the high-precision range near zero.
    const loc = rebaser.worldToLocal(w);
    assert.ok(Math.abs(loc[0] - 5) < 1e-3, "local x stays near the entity: " + loc[0]);
  }
  assert.equal(eventCount, 200, "every rebase notified the listener");
  assert.equal(rebaser.rebaseCount, 200);
  assert.deepEqual(rebaser.getOrigin(), [200e6, 0, 0]);
  const saved = rebaser.serialize();
  const restored = new OriginRebaser();
  restored.deserialize(saved);
  assert.deepEqual(restored.getOrigin(), rebaser.getOrigin(), "serialize/deserialize survives 200 rebases");
  unsubscribe();
  rebaser.rebase([201e6, 0, 0]);
  assert.equal(eventCount, 200, "unsubscribed listener got no further events");
});
