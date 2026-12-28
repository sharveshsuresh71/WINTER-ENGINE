// Runtime physics error collection (batch 3, item 31): the bounded error log, the world's refusal
// to step after a failed simulation, and the PlaySession's error report. The log policy is tested
// on its own; the stop-after-failure behaviour is tested through a stub world factory — the seam
// PlaySession.start injects — and the real world is checked for a clean, empty error list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D, createPhysicsErrorLog } from "../dist/physics/world3d.js";
import { PlaySession } from "../dist/game/runtime/play-session.js";

test("the error log keeps the newest entries and is bounded", () => {
  const log = createPhysicsErrorLog(3);
  for (let i = 0; i < 5; i++) log.record(new Error(`e${i}`), i, "step");
  const list = log.list();
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((e) => e.message), ["e2", "e3", "e4"]);
  assert.equal(log.count(), 3);
  log.clear();
  assert.equal(log.count(), 0);
  assert.deepEqual(log.list(), []);
});

test("the error log records non-Error values, the step and the phase", () => {
  const log = createPhysicsErrorLog();
  const entry = log.record("plain string failure", 7, "step");
  assert.equal(entry.message, "plain string failure");
  assert.equal(entry.step, 7);
  assert.equal(entry.phase, "step");
  assert.ok(Date.parse(entry.at) > 0, "the entry carries a timestamp");
  const err = new Error("with stack");
  const listed = log.record(err, 1, "step");
  assert.ok(listed.stack && listed.stack.includes("Error"), "Error stacks are kept");
  // The list hands out copies; mutating one does not corrupt the log.
  listed.message = "changed";
  assert.equal(log.list()[1].message, "with stack");
});

test("a real world starts with no collected errors and steps cleanly", async () => {
  const world = await createWorld3D();
  assert.deepEqual(world.errors(), []);
  assert.equal(world.failed(), false);
  world.addBody({ shape: "box", halfExtents: [10, 0.5, 10], motion: "static", position: [0, 0, 0] });
  const body = world.addBody({ shape: "sphere", radius: 0.5, motion: "dynamic", position: [0, 5, 0] });
  world.step(1);
  assert.deepEqual(world.errors(), []);
  assert.equal(world.failed(), false);
  assert.ok(world.getPose(body).position[1] < 5, "the ball fell");
  world.clearErrors();
  assert.deepEqual(world.errors(), []);
  world.destroy();
});

// A stub world that fails on the Nth step the way a WASM fault would: it throws once, then refuses
// every later step. PlaySession must report the failure, keep the collected list and stop stepping.
function stubWorldFactory(failAtStep) {
  let steps = 0;
  let failed = false;
  const errors = [];
  const world = {
    fixedTimestep: 1 / 60,
    addBody: () => 1,
    removeBody: () => {},
    getPose: () => ({ position: [0, 0, 0], rotation: [0, 0, 0, 1] }),
    setPose: () => {},
    setLinearVelocity: () => {},
    raycast: () => null,
    step() {
      steps++;
      if (steps === failAtStep) {
        failed = true;
        errors.push({ at: new Date().toISOString(), step: steps, phase: "step", message: "injected WASM fault" });
        throw new Error("injected WASM fault");
      }
      if (failed) throw new Error("physics simulation failed; the world is stopped and will not step again");
      return 1;
    },
    drainEvents: () => [],
    eventStats: () => ({ queued: 0, dropped: 0, droppedCritical: 0 }),
    errors: () => errors.slice(),
    failed: () => failed,
    clearErrors: () => { errors.length = 0; },
    destroy: () => {},
    bodyCount: () => 1,
    memoryStats: () => ({ wasmHeapBytes: 0, bodies: 1, controllers: 0 }),
    createCharacterController: () => { throw new Error("characters are not needed here"); },
    addCharacter: () => 1,
    moveCharacter: () => {},
    characterState: () => ({ position: [0, 0, 0], velocity: [0, 0, 0], feetY: 0, grounded: false }),
    debugCharacter: () => ({}),
    debugCharacters: () => [],
    debugBodies: () => [],
    addHeightField: () => 1,
    addConstraint: () => 1,
    removeConstraint: () => {},
    constraintCount: () => 0,
    debugConstraints: () => [],
  };
  return { createWorld: async () => world };
}

const BALL = {
  id: 1, name: "Ball", hasParent: false,
  body: { motion: "dynamic", shape: "sphere", radius: 0.5 },
  position: [0, 5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
};

test("a failing simulation step is collected, flagged and rethrown", async () => {
  const s = await PlaySession.start([BALL], { createWorld: stubWorldFactory(2).createWorld });
  s.step(1 / 60); // step 1: fine
  assert.equal(s.failed, false);
  assert.deepEqual(s.errors, []);
  assert.throws(() => s.step(1 / 60), /injected WASM fault/); // step 2: fails
  assert.equal(s.failed, true);
  assert.equal(s.errors.length, 1);
  assert.match(s.errors[0].message, /injected WASM fault/);
  s.stop();
});

test("after a failure the session reports the error instead of stepping a broken world", async () => {
  const s = await PlaySession.start([BALL], { createWorld: stubWorldFactory(1).createWorld });
  assert.throws(() => s.step(1 / 60), /injected WASM fault/);
  assert.equal(s.failed, true);
  // Every later step is refused by the world; the session passes the refusal through.
  for (let i = 0; i < 3; i++) {
    assert.throws(() => s.step(1 / 60), /stopped|failed/);
  }
  assert.equal(s.failed, true);
  assert.equal(s.errors.length, 1, "the collected list does not grow with refused steps");
  s.stop();
  // The report survives stop(): a caller can still ask what happened to the session.
  assert.equal(s.failed, true);
  assert.equal(s.errors.length, 1);
});