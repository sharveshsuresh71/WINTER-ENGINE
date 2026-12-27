// Player controls, follow camera and the gameplay runtime, tested with a stub PlaySession.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyboardInput, worldDirection, orbitPosition, smoothFollow } from "../desktop-electron/player/controls.js";
import { GameRuntime, MAX_STEP_SECONDS } from "../desktop-electron/player/runtime.js";

test("keys map to forward, back, left, right and jump, with arrow keys as well as WASD", () => {
  const k = new KeyboardInput();
  k.keyDown("KeyW");
  k.keyDown("ArrowRight");
  assert.deepEqual(k.sample(), { forward: 1, right: 1, jump: false });
  k.clear();
  k.keyDown("KeyS");
  k.keyDown("KeyA");
  assert.deepEqual(k.sample(), { forward: -1, right: -1, jump: false });
  assert.equal(k.keyDown("KeyQ"), false, "unbound keys are ignored");
});

test("opposite keys cancel, and a jump is taken once per press, not on key repeat", () => {
  const k = new KeyboardInput();
  k.keyDown("KeyW");
  k.keyDown("KeyS");
  assert.equal(k.sample().forward, 0);
  k.keyDown("Space");
  assert.equal(k.sample().jump, true);
  k.keyDown("Space"); // repeat while held
  assert.equal(k.sample().jump, false);
  k.keyUp("Space");
  k.keyDown("Space");
  assert.equal(k.sample().jump, true);
});

test("clear forgets held keys and a queued jump, so nothing sticks after the window loses focus", () => {
  const k = new KeyboardInput();
  k.keyDown("KeyW");
  k.keyDown("Space");
  k.clear();
  assert.deepEqual(k.sample(), { forward: 0, right: 0, jump: false });
});

test("the world direction matches the engine convention: forward is away from the camera", () => {
  const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.ok(close(worldDirection(1, 0, 0), [0, -1]));
  assert.ok(close(worldDirection(0, 1, 0), [1, 0]));
  // Turning the camera by a quarter turn turns the movement with it.
  assert.ok(close(worldDirection(1, 0, Math.PI / 2), [-1, 0]));
  // Camera orbit and movement agree: the camera sits behind the character along -forward.
  const cam = orbitPosition([0, 0, 0], 0.3, 0.2, 5);
  const fwd = worldDirection(1, 0, 0.3);
  assert.ok(cam[0] * fwd[0] + cam[2] * fwd[1] < 0, "camera is behind the forward direction");
});

test("the follow camera eases toward its target and does not depend on the frame rate", () => {
  const once = smoothFollow([0, 0, 0], [10, 0, 0], 8, 0.1);
  const twice = smoothFollow(smoothFollow([0, 0, 0], [10, 0, 0], 8, 0.05), [10, 0, 0], 8, 0.05);
  assert.ok(Math.abs(once[0] - twice[0]) < 1e-9, "two half steps equal one full step");
  assert.ok(once[0] > 0 && once[0] < 10);
  assert.deepEqual(smoothFollow([1, 2, 3], [9, 9, 9], 0, 1), [1, 2, 3]);
});

// A stub engine session: records each step, reports grounded and the character pose, and emits events.
function stubSession({ character = true } = {}) {
  const listeners = new Set();
  const session = {
    steps: [],
    grounded: false,
    characterEntityId: character ? 7 : null,
    overrides: new Map(),
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(ev) { for (const fn of listeners) fn(ev); },
    step(dt, input) {
      this.steps.push({ dt, input: { direction: [...input.direction], jump: input.jump } });
      this.overrides.set(7, { position: [this.steps.length, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    },
    listenerCount: () => listeners.size,
  };
  return session;
}

test("a frame is split into fixed steps no longer than the engine's maximum", () => {
  const s = stubSession();
  const rt = new GameRuntime(s);
  const n = rt.advance(0.12, {});
  assert.equal(n, s.steps.length);
  assert.ok(s.steps.every((st) => st.dt <= MAX_STEP_SECONDS + 1e-12));
  const total = s.steps.reduce((a, st) => a + st.dt, 0);
  assert.ok(Math.abs(total - 0.12) < 1e-9, "the steps add up to the frame time");
});

test("input becomes a world direction for the camera heading, and a jump reaches the engine once", () => {
  const s = stubSession();
  const rt = new GameRuntime(s);
  rt.setYaw(0);
  rt.advance(0.05, { forward: 1, right: 0, jump: true });
  rt.advance(0.05, { forward: 1, right: 0, jump: false });
  assert.deepEqual(s.steps[0].input.direction, [0, -1]);
  assert.equal(s.steps[0].input.jump, true);
  assert.equal(s.steps[1].input.jump, false);
});

test("a jump pressed in a frame too short to step is kept for the next step", () => {
  const s = stubSession();
  const rt = new GameRuntime(s);
  assert.equal(rt.advance(0, { jump: true }), 0);
  rt.advance(0.02, {});
  assert.equal(s.steps.length, 1);
  assert.equal(s.steps[0].input.jump, true);
});

test("gameplay events are counted, and dispose stops counting", () => {
  const s = stubSession();
  const rt = new GameRuntime(s);
  s.emit({ type: "characterLanded", entityId: 7 });
  s.emit({ type: "characterLeftGround", entityId: 7 });
  s.emit({ type: "characterLanded", entityId: 7 });
  assert.equal(rt.landings, 2);
  assert.equal(rt.leftGround, 1);
  rt.dispose();
  assert.equal(s.listenerCount(), 0);
  s.emit({ type: "characterLanded", entityId: 7 });
  assert.equal(rt.landings, 2);
});

test("the character position comes from the simulated pose; a scene without a character reports none", () => {
  const rt = new GameRuntime(stubSession());
  rt.advance(0.05, {});
  assert.deepEqual(rt.characterPosition, [1, 1, 0]);
  const none = new GameRuntime(stubSession({ character: false }));
  none.advance(0.05, {});
  assert.equal(none.characterPosition, null);
});
