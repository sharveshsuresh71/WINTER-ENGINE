// Animation state machine: parameters, conditions, triggers, exit time, crossfades and priorities.
// Pure data in Node, deterministic, no GPU.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AnimationStateMachine } from "../dist/game/runtime/animation-state-machine.js";

const skeleton = { nodes: [{ name: "root", parent: -1, bindPose: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }] };

function clip(name, from, to, duration = 1) {
  return {
    name, duration,
    tracks: [{ node: 0, path: "translation", times: new Float32Array([0, duration]), values: new Float32Array([from, 0, 0, to, 0, 0]) }],
  };
}

const idle = clip("idle", 10, 10);
const walk = clip("walk", 0, 1);
const run = clip("run", 0, 2);
const x = (pose) => pose[0].translation[0];

test("starts in the initial state and samples its clip", () => {
  const sm = new AnimationStateMachine(skeleton, { initial: "walk", states: [{ name: "walk", clip: walk }, { name: "idle", clip: idle }], transitions: [] });
  assert.equal(sm.state, "walk");
  assert.equal(x(sm.update(0.5)), 0.5);
  // The walk clip loops by default: after one full second it is back at the start.
  assert.ok(Math.abs(x(sm.update(0.75)) - 0.25) < 1e-6);
  assert.ok(Math.abs(x(sm.update(0.75)) - 0) < 1e-6, "looped clip wraps at duration");
});

test("a number condition starts a transition and its crossfade blends from the old pose", () => {
  const sm = new AnimationStateMachine(skeleton, {
    initial: "idle",
    states: [{ name: "idle", clip: idle }, { name: "walk", clip: walk }],
    parameters: { speed: 0 },
    transitions: [{ from: "idle", to: "walk", conditions: [{ parameter: "speed", op: "greater", value: 0.1 }], duration: 0.2 }],
  });
  assert.equal(x(sm.update(0.1)), 10, "stays idle while speed is low");
  sm.setParameter("speed", 1);
  assert.equal(x(sm.update(0)), 10, "transition starts at weight 0: outgoing pose is still shown");
  assert.equal(sm.state, "walk");
  assert.equal(sm.snapshot().fadingFrom, "idle");
  const mid = x(sm.update(0.1));
  assert.ok(mid > 0.1 && mid < 10, `blend is between the outgoing pose (10) and incoming (~0.1): ${mid}`);
  assert.ok(Math.abs(mid - (10 * 0.5 + 0.1 * 0.5)) < 1e-4, "smoothstep weight 0.5 at half the fade");
  const done = x(sm.update(0.1));
  assert.ok(Math.abs(done - 0.2) < 1e-6, "after the fade the incoming clip plays on its own");
  assert.equal(sm.snapshot().fadingFrom, undefined);
  assert.deepEqual(sm.transitionLog().map((e) => `${e.from}->${e.to}`), ["idle->walk"]);
});

test("a trigger fires once and is consumed", () => {
  const sm = new AnimationStateMachine(skeleton, {
    initial: "idle",
    states: [{ name: "idle", clip: idle }, { name: "attack", clip: walk }],
    transitions: [
      { from: "idle", to: "attack", conditions: [{ parameter: "attack", op: "trigger" }] },
      { from: "attack", to: "idle", exitTime: 0.5 },
    ],
  });
  sm.setTrigger("attack");
  sm.update(0);
  assert.equal(sm.state, "attack");
  assert.equal(sm.getParameter("attack"), false, "the trigger is consumed by the transition");
  sm.update(0.6); // exitTime 0.5 of the attack clip reached
  assert.equal(sm.state, "idle");
  sm.update(0.1);
  assert.equal(sm.state, "idle", "the consumed trigger does not fire again");
});

test("exit time holds the transition until the source clip has played far enough", () => {
  const sm = new AnimationStateMachine(skeleton, {
    initial: "walk",
    states: [{ name: "walk", clip: walk }, { name: "idle", clip: idle }],
    transitions: [{ from: "walk", to: "idle", exitTime: 0.75 }],
  });
  sm.update(0.7);
  assert.equal(sm.state, "walk");
  sm.update(0.1);
  assert.equal(sm.state, "idle");
});

test("an any-state transition fires from any state and respects other conditions", () => {
  const sm = new AnimationStateMachine(skeleton, {
    initial: "walk",
    states: [{ name: "walk", clip: walk }, { name: "run", clip: run }, { name: "dead", clip: idle }],
    parameters: { health: 100 },
    transitions: [{ from: "any", to: "dead", conditions: [{ parameter: "health", op: "lessOrEqual", value: 0 }] }],
  });
  sm.update(0.1);
  assert.equal(sm.state, "walk");
  sm.setParameter("health", 0);
  sm.update(0);
  assert.equal(sm.state, "dead");
  assert.equal(sm.snapshot().fadingFrom, undefined, "same state does not retrigger itself");
});

test("higher priority transitions win, and boolean conditions work", () => {
  const sm = new AnimationStateMachine(skeleton, {
    initial: "idle",
    states: [{ name: "idle", clip: idle }, { name: "walk", clip: walk }, { name: "run", clip: run }],
    parameters: { moving: true, sprint: true },
    transitions: [
      { from: "idle", to: "walk", conditions: [{ parameter: "moving", op: "true" }], priority: 1 },
      { from: "idle", to: "run", conditions: [{ parameter: "sprint", op: "true" }], priority: 5 },
    ],
  });
  sm.update(0);
  assert.equal(sm.state, "run");
});

test("bad definitions are rejected with a clear reason", () => {
  assert.throws(() => new AnimationStateMachine(skeleton, { initial: "nope", states: [{ name: "a", clip: idle }], transitions: [] }), /initial state/);
  assert.throws(() => new AnimationStateMachine(skeleton, { initial: "a", states: [{ name: "a", clip: idle }, { name: "a", clip: walk }], transitions: [] }), /more than once/);
  assert.throws(() => new AnimationStateMachine(skeleton, { initial: "a", states: [{ name: "a", clip: idle }], transitions: [{ from: "a", to: "b" }] }), /unknown state "b"/);
  assert.throws(() => new AnimationStateMachine(skeleton, { initial: "a", states: [{ name: "a", clip: idle }], transitions: [{ from: "a", to: "a", exitTime: 2 }] }), /exitTime/);
  assert.throws(() => new AnimationStateMachine(skeleton, { initial: "a", states: [{ name: "a", clip: idle }], transitions: [{ from: "a", to: "a", conditions: [{ parameter: "x", op: "wat" }] }] }), /unknown condition op/);
  assert.throws(() => new AnimationStateMachine(skeleton, { initial: "a", states: [{ name: "a", clip: idle }], transitions: [{ from: "a", to: "a", conditions: [{ parameter: "x", op: "greater" }] }] }), /needs a comparison value/);
  const sm = new AnimationStateMachine(skeleton, { initial: "a", states: [{ name: "a", clip: idle }], transitions: [] });
  assert.throws(() => sm.setParameter("x", NaN), /finite number or a boolean/);
  assert.throws(() => sm.update(-1), /non-negative/);
});

test("play jumps directly or with a fade, and non-looping clips clamp at the end", () => {
  const once = { ...clip("once", 0, 1, 2), loop: false };
  const sm = new AnimationStateMachine(skeleton, { initial: "idle", states: [{ name: "idle", clip: idle }, { name: "once", clip: once, loop: false }], transitions: [] });
  sm.play("once");
  assert.ok(Math.abs(x(sm.update(5)) - 1) < 1e-6, "non-looping clip holds its last frame");
  sm.play("idle", 0.5);
  assert.equal(sm.snapshot().fadingFrom, "once");
  assert.ok(x(sm.update(0.5)) === 10, "after the fade idle is shown");
});
