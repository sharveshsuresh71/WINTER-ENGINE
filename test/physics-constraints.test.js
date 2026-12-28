// Hinge and distance constraints on the real Jolt world (compiled dist/ build). No mocks: the bodies
// fall under the world's gravity and the tests read their real poses after stepping the simulation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const stepFor = (w, seconds) => { for (let i = 0; i < Math.round(seconds * 60); i++) w.step(1 / 60); };

test("a hinge keeps a pendulum swinging about its axis: the bob stays at its arm length and in the plane", async () => {
  const w = await createWorld3D();
  const anchor = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 5, 0], dynamic: false });
  // Bob 2 m to the side of the anchor, at the same height. Gravity swings it down.
  const bob = w.addBody({ shape: "sphere", radius: 0.2, position: [2, 5, 0] });
  w.addConstraint({ kind: "hinge", a: anchor, b: bob, anchor: [0, 5, 0], axis: [0, 0, 1] });

  // Track the lowest point over the swing: gravity must carry the bob below its start, then the hinge
  // keeps it on the arc, so it does not reach the floor of the world either.
  let lowest = Infinity;
  for (let i = 0; i < 90; i++) { w.step(1 / 60); lowest = Math.min(lowest, w.getPose(bob).position[1]); }
  assert.ok(lowest < 4.5, `the bob swung down (lowest y=${lowest.toFixed(3)}), so gravity acts through the hinge`);
  const p = w.getPose(bob).position;
  // The hinge is an axis: the bob cannot leave the plane z=0, and its distance to the anchor stays 2 m.
  assert.ok(Math.abs(p[2]) < 0.02, `bob stays in the swing plane (z=${p[2].toFixed(4)})`);
  assert.ok(Math.abs(dist3(p, [0, 5, 0]) - 2) < 0.05, `arm length kept (${dist3(p, [0, 5, 0]).toFixed(3)} m)`);
  w.destroy();
});

test("a hinge's limits stop the swing: the bob does not fall past the limit angle", async () => {
  const w = await createWorld3D();
  const anchor = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 5, 0], dynamic: false });
  const bob = w.addBody({ shape: "sphere", radius: 0.2, position: [2, 5, 0] });
  // Swing about z is limited to [-pi/4, 0] from the start (horizontal), so the bob can only fall to 45 degrees.
  w.addConstraint({ kind: "hinge", a: anchor, b: bob, anchor: [0, 5, 0], axis: [0, 0, 1], limits: [-Math.PI / 4, 0] });
  stepFor(w, 2);
  const p = w.getPose(bob).position;
  const angleBelowHorizontal = Math.atan2(5 - p[1], p[0]);
  assert.ok(angleBelowHorizontal <= Math.PI / 4 + 0.05, `bob stops at 45 degrees (${(angleBelowHorizontal * 180 / Math.PI).toFixed(1)} deg)`);
  assert.ok(angleBelowHorizontal > Math.PI / 4 - 0.15, "bob reaches the limit rather than stopping early");
  w.destroy();
});

test("a distance rope holds the bob within its length, and a free body falls past it (control)", async () => {
  const w = await createWorld3D();
  const anchor = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 10, 0], dynamic: false });
  const roped = w.addBody({ shape: "sphere", radius: 0.2, position: [0, 8, 0] });
  const free = w.addBody({ shape: "sphere", radius: 0.2, position: [3, 8, 0] });
  w.addConstraint({ kind: "distance", a: anchor, b: roped, anchorA: [0, 10, 0], anchorB: [0, 8, 0], minDistance: 0, maxDistance: 2 });
  stepFor(w, 2);
  const r = w.getPose(roped).position;
  const f = w.getPose(free).position;
  assert.ok(dist3(r, [0, 10, 0]) <= 2.05, `rope keeps the bob within 2 m (${dist3(r, [0, 10, 0]).toFixed(3)} m)`);
  assert.ok(f[1] < 0, `control body with no constraint falls (y=${f[1].toFixed(2)})`);
  w.destroy();
});

test("removing a constraint restores free motion: the rope bob falls past its old length", async () => {
  const w = await createWorld3D();
  const anchor = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 10, 0], dynamic: false });
  const bob = w.addBody({ shape: "sphere", radius: 0.2, position: [0, 8, 0] });
  const c = w.addConstraint({ kind: "distance", a: anchor, b: bob, anchorA: [0, 10, 0], anchorB: [0, 8, 0], minDistance: 0, maxDistance: 2 });
  assert.equal(w.constraintCount(), 1);
  stepFor(w, 0.5);
  w.removeConstraint(c);
  assert.equal(w.constraintCount(), 0);
  stepFor(w, 1.5);
  const p = w.getPose(bob).position;
  assert.ok(dist3(p, [0, 10, 0]) > 4, `after removal the bob falls freely (${dist3(p, [0, 10, 0]).toFixed(2)} m from the anchor)`);
  w.removeConstraint(c); // removing twice is a no-op
  w.destroy();
});

test("removing a body removes its constraints, so no constraint is left holding a freed body", async () => {
  const w = await createWorld3D();
  const anchor = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 5, 0], dynamic: false });
  const bob = w.addBody({ shape: "sphere", radius: 0.2, position: [2, 5, 0] });
  const other = w.addBody({ shape: "sphere", radius: 0.2, position: [4, 5, 0] });
  w.addConstraint({ kind: "hinge", a: anchor, b: bob, anchor: [0, 5, 0], axis: [0, 0, 1] });
  w.addConstraint({ kind: "distance", a: bob, b: other, anchorA: [2, 5, 0], anchorB: [4, 5, 0], minDistance: 0, maxDistance: 2.5 });
  assert.equal(w.constraintCount(), 2);
  w.removeBody(bob);
  assert.equal(w.constraintCount(), 0, "both constraints that touched the bob were removed");
  stepFor(w, 0.5); // the world keeps stepping cleanly
  w.destroy();
});

test("destroy() with live constraints frees everything without error", async () => {
  const w = await createWorld3D();
  const a = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 5, 0], dynamic: false });
  const b = w.addBody({ shape: "sphere", radius: 0.2, position: [2, 5, 0] });
  w.addConstraint({ kind: "hinge", a, b, anchor: [0, 5, 0], axis: [0, 0, 1] });
  w.destroy();
  w.destroy(); // idempotent
});

test("invalid constraints are refused with a clear message", async () => {
  const w = await createWorld3D();
  const a = w.addBody({ shape: "box", halfExtents: [0.1, 0.1, 0.1], position: [0, 5, 0], dynamic: false });
  const b = w.addBody({ shape: "sphere", radius: 0.2, position: [2, 5, 0] });
  assert.throws(() => w.addConstraint({ kind: "hinge", a, b: a, anchor: [0, 5, 0], axis: [0, 0, 1] }), /two different bodies/);
  assert.throws(() => w.addConstraint({ kind: "hinge", a, b, anchor: [0, 5, 0], axis: [0, 0, 0] }), /must not be the zero vector/);
  assert.throws(() => w.addConstraint({ kind: "hinge", a, b, anchor: [0, 5, 0], axis: [0, 0, 1], limits: [1, -1] }), /min <= max/);
  assert.throws(() => w.addConstraint({ kind: "distance", a, b, anchorA: [0, 5, 0], anchorB: [2, 5, 0], minDistance: 3, maxDistance: 1 }), /must not exceed maxDistance/);
  assert.throws(() => w.addConstraint({ kind: "distance", a, b: 999, anchorA: [0, 5, 0], anchorB: [2, 5, 0] }), /two live bodies/);
  assert.throws(() => w.addConstraint({ kind: "spring", a, b, anchorA: [0, 5, 0], anchorB: [2, 5, 0] }), /unknown constraint kind/);
  assert.equal(w.constraintCount(), 0, "no invalid constraint was kept");
  w.destroy();
});
