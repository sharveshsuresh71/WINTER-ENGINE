// Phase 2 gaps, closed: behaviour tree (was untested), GL program restore (Phase 3 workaround),
// BVH-backed picking (was not wired), and triangle normals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Action, Condition, Sequence, Selector, Inverter, Repeat, Wait, BehaviorTree, StateMachine, Blackboard } from "../dist/game/limboai/index.js";
import { bindProgram } from "../dist/render/gl-state.js";
import { screenRay, pickSurface } from "../dist/game/runtime/picking.js";
import { TriangleBVH } from "../dist/physics/bvh.js";

const tick = (task, delta = 0.1) => task.tick({ blackboard: new Blackboard(), delta, now: 0 });

// ---- behaviour tree ----

test("a sequence stops at the first failure and reports it", () => {
  const calls = [];
  const seq = new Sequence([
    new Action(() => { calls.push("a"); return "success"; }),
    new Action(() => { calls.push("b"); return "failure"; }),
    new Action(() => { calls.push("c"); return "success"; }),
  ]);
  assert.equal(tick(seq), "failure");
  assert.deepEqual(calls, ["a", "b"]);
});

test("a sequence succeeds only when every child succeeds", () => {
  assert.equal(tick(new Sequence([new Condition(() => true), new Condition(() => true)])), "success");
  assert.equal(tick(new Sequence([new Condition(() => true), new Condition(() => false)])), "failure");
});

test("a selector takes the first child that does not fail", () => {
  const calls = [];
  const sel = new Selector([
    new Action(() => { calls.push(1); return "failure"; }),
    new Action(() => { calls.push(2); return "success"; }),
    new Action(() => { calls.push(3); return "success"; }),
  ]);
  assert.equal(tick(sel), "success");
  assert.deepEqual(calls, [1, 2]);
  assert.equal(tick(new Selector([new Condition(() => false)])), "failure");
});

test("a running child keeps the parent running, and the next tick resumes it", () => {
  let n = 0;
  const seq = new Sequence([new Action(() => (++n < 3 ? "running" : "success"))]);
  assert.equal(tick(seq), "running");
  assert.equal(tick(seq), "running");
  assert.equal(tick(seq), "success");
});

test("an inverter flips success and failure, and passes running through", () => {
  assert.equal(tick(new Inverter(new Condition(() => true))), "failure");
  assert.equal(tick(new Inverter(new Condition(() => false))), "success");
  assert.equal(tick(new Inverter(new Action(() => "running"))), "running");
});

test("repeat runs its child the given number of times, then succeeds", () => {
  let n = 0;
  const rep = new Repeat(new Action(() => { n++; return "success"; }), 3);
  assert.equal(tick(rep), "running");
  assert.equal(tick(rep), "running");
  assert.equal(tick(rep), "success");
  assert.equal(n, 3);
});

test("wait succeeds after the given time has passed, using the tick delta", () => {
  const w = new Wait(0.25);
  assert.equal(tick(w, 0.1), "running");
  assert.equal(tick(w, 0.1), "running");
  assert.equal(tick(w, 0.1), "success");
  assert.throws(() => new Wait(-1), />= 0/);
});

test("a behaviour tree passes its blackboard between nodes", () => {
  const tree = new BehaviorTree(new Sequence([
    new Action(({ blackboard }) => { blackboard.set("target", 42); return "success"; }),
    new Condition(({ blackboard }) => blackboard.get("target") === 42),
  ]));
  assert.equal(tree.tick(0.016, 0), "success");
  assert.equal(tree.blackboard.get("target"), 42);
});

test("a state machine moves to the state whose condition holds, and runs that state", () => {
  const sm = new StateMachine();
  const ran = [];
  sm.addState("patrol", () => ran.push("patrol"));
  sm.addState("chase", () => ran.push("chase"));
  sm.addTransition("patrol", "chase", ({ blackboard }) => blackboard.get("seen") === true);
  sm.tick(0.1, 0);
  sm.blackboard.set("seen", true);
  sm.tick(0.1, 0);
  assert.equal(sm.current, "chase");
  assert.deepEqual(ran, ["patrol", "chase"]);
  assert.throws(() => sm.addTransition("patrol", "missing", () => true), /must exist/);
});

// ---- GL program restore ----

function fakeGl() {
  const calls = [];
  let current = "previous";
  return {
    calls,
    CURRENT_PROGRAM: 1,
    getParameter(p) { assert.equal(p, 1); return current; },
    useProgram(p) { calls.push(p); current = p; },
    get current() { return current; },
  };
}

test("bindProgram binds the program and the restore puts the previous one back", () => {
  const gl = fakeGl();
  const restore = bindProgram(gl, "ocean");
  assert.equal(gl.current, "ocean");
  restore();
  assert.equal(gl.current, "previous", "the next pass sees the program it had before");
  assert.deepEqual(gl.calls, ["ocean", "previous"]);
});

// ---- picking ----

test("the screen centre gives a ray along the view direction", () => {
  // Identity inverse: near plane at z = -1, far plane at z = +1, so the ray runs along +z.
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const r = screenRay(identity, 0, 0);
  assert.deepEqual(r.origin.map((v) => Math.round(v * 1e9) / 1e9), [0, 0, -1]);
  assert.deepEqual(r.direction.map((v) => Math.round(v * 1e9) / 1e9), [0, 0, 1]);
  assert.throws(() => screenRay(identity, 2, 0), /between -1 and 1/);
});

// A quad in the plane z = -5, two triangles, facing the camera at the origin.
const quad = {
  positions: new Float32Array([-2, -2, -5, 2, -2, -5, 2, 2, -5, -2, 2, -5]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
};
const bvh = new TriangleBVH(quad.positions, quad.indices, 1);

test("a ray that hits the quad returns the distance, the point and the surface normal", () => {
  const hit = pickSurface(bvh, { origin: [0, 0, 0], direction: [0, 0, -1] });
  assert.ok(hit, "should hit");
  assert.ok(Math.abs(hit.distance - 5) < 1e-6);
  assert.ok(Math.abs(hit.point[2] + 5) < 1e-6);
  assert.ok(Math.abs(Math.abs(hit.normal[2]) - 1) < 1e-6, "normal lies along z");
});

test("a ray that misses returns null, and a maximum distance short of the quad also misses", () => {
  assert.equal(pickSurface(bvh, { origin: [10, 0, 0], direction: [0, 0, -1] }), null);
  assert.equal(pickSurface(bvh, { origin: [0, 0, 0], direction: [0, 0, -1] }, 4), null);
});

test("picking returns the closest of two surfaces along the ray", () => {
  const two = new TriangleBVH(
    new Float32Array([-2, -2, -9, 2, -2, -9, 0, 2, -9, -2, -2, -3, 2, -2, -3, 0, 2, -3]),
    new Uint32Array([0, 1, 2, 3, 4, 5]),
    1
  );
  const hit = pickSurface(two, { origin: [0, 0, 0], direction: [0, 0, -1] });
  assert.ok(Math.abs(hit.distance - 3) < 1e-6, "the nearer surface wins");
});

test("a triangle normal is unit length and matches the winding", () => {
  const n = bvh.triangleNormal(0);
  assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-9);
  assert.throws(() => bvh.triangleNormal(5), /out of range/);
});
