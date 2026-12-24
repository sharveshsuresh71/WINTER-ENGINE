import { test } from "node:test";
import assert from "node:assert/strict";

const { PlaySession, cameraRelativeDirection, MAX_STEP_SECONDS } = await import("../dist/game/runtime/play-session.js");
const { createWorld3D } = await import("../dist/physics/world3d.js");

const floor = (id = "floor") => ({
  id, name: id, hasParent: false,
  body: { motion: "static", shape: "box", halfExtents: [20, 0.5, 20] },
  position: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
});
const crate = () => ({
  id: "crate", name: "crate", hasParent: false,
  body: { motion: "dynamic", shape: "box", halfExtents: [0.5, 0.5, 0.5], mass: 1 },
  position: [3, 4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
});
const hero = (position = [0, 2, 0]) => ({
  id: "hero", name: "hero", hasParent: false,
  character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 },
  position, rotation: [0, 0, 0, 1], scale: [1, 1, 1],
});

function run(session, seconds, input = {}) {
  const steps = Math.round(seconds / 0.016);
  for (let i = 0; i < steps; i++) session.step(0.016, input);
}

test("cameraRelativeDirection maps keys to world axes for a camera at yaw", () => {
  const [fx, fz] = cameraRelativeDirection(1, 0, 0);
  assert.ok(Math.abs(fx) < 1e-9 && Math.abs(fz + 1) < 1e-9, "forward at yaw 0 is -z");
  const [rx, rz] = cameraRelativeDirection(0, 1, 0);
  assert.ok(Math.abs(rx - 1) < 1e-9 && Math.abs(rz) < 1e-9, "right at yaw 0 is +x");
  const [sx, sz] = cameraRelativeDirection(0, 0, 1.2);
  assert.ok(Math.abs(sx) < 1e-9 && Math.abs(sz) < 1e-9, "no input means no movement");
});

test("a dynamic box falls onto a static floor and the floor is never overridden", async () => {
  const session = await PlaySession.start([floor(), crate()], { createWorld: createWorld3D });
  try {
    assert.equal(session.bodyCount, 2);
    run(session, 2);
    const pose = session.overrides.get("crate");
    assert.ok(pose, "dynamic body reports a pose");
    assert.ok(pose.position[1] > 0.3 && pose.position[1] < 1.2, `box rests on the floor, got y=${pose.position[1]}`);
    assert.equal(session.overrides.has("floor"), false, "static bodies are not reported");
  } finally {
    session.stop();
  }
});

test("character walks in the commanded direction and reports grounded", async () => {
  const session = await PlaySession.start([floor(), hero()], { createWorld: createWorld3D });
  try {
    run(session, 1);
    assert.equal(session.grounded, true, "character settles on the floor");
    const start = session.overrides.get("hero").position;
    run(session, 1, { direction: [0, -1] });
    const end = session.overrides.get("hero").position;
    assert.ok(end[2] < start[2] - 2.5, `moved toward -z at about 4 m/s (dz=${end[2] - start[2]})`);
    assert.ok(Math.abs(end[0] - start[0]) < 0.2, "no sideways drift");
    assert.equal(session.characterEntityId, "hero");
  } finally {
    session.stop();
  }
});

test("character jumps only from the ground and lands again", async () => {
  const session = await PlaySession.start([floor(), hero()], { createWorld: createWorld3D });
  try {
    run(session, 1);
    const grounded = session.overrides.get("hero").position[1];
    assert.equal(session.jump(), true, "jump starts when grounded");
    let peak = grounded;
    for (let i = 0; i < 60; i++) {
      session.step(0.016);
      peak = Math.max(peak, session.overrides.get("hero").position[1]);
    }
    assert.ok(peak > grounded + 0.5, `rose above ground (peak ${peak}, ground ${grounded})`);
    run(session, 2);
    assert.equal(session.grounded, true, "landed");
    assert.ok(Math.abs(session.overrides.get("hero").position[1] - grounded) < 0.1);
  } finally {
    session.stop();
  }
});

test("step clamps oversized time steps to MAX_STEP_SECONDS", async () => {
  const session = await PlaySession.start([floor(), crate()], { createWorld: createWorld3D });
  try {
    assert.equal(session.overrides.get("crate"), undefined);
    session.step(10);
    const after = session.overrides.get("crate").position[1];
    assert.equal(MAX_STEP_SECONDS, 0.05);
    assert.ok(after > 3.9 && after < 4.0, `one clamped step barely moves the box (y=${after})`);
  } finally {
    session.stop();
  }
});

test("stop destroys the world, is idempotent, and later steps throw", async () => {
  const session = await PlaySession.start([floor(), hero()], { createWorld: createWorld3D });
  session.stop();
  session.stop();
  assert.equal(session.active, false);
  assert.equal(session.world, null);
  assert.equal(session.overrides.size, 0);
  assert.throws(() => session.step(0.016), /not active/);
});

test("start rejects two characters and any entity that has a parent", async () => {
  await assert.rejects(
    PlaySession.start([hero(), { ...hero(), id: "hero2", name: "hero2" }], { createWorld: createWorld3D }),
    /only one player character/,
  );
  await assert.rejects(
    PlaySession.start([{ ...crate(), hasParent: true }], { createWorld: createWorld3D }),
    /has a parent/,
  );
});

test("a failing entity destroys the world it created and rethrows", async () => {
  let created = null;
  const factory = async (opts) => {
    const world = await createWorld3D(opts);
    created = world;
    return world;
  };
  const bad = { ...hero(), character: { radius: 0, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 } };
  await assert.rejects(PlaySession.start([floor(), bad], { createWorld: factory }));
  assert.ok(created, "the world was created");
  assert.throws(() => created.createCharacterController(), /destroy|disposed|dead|alive|closed/i);
});

test("character turns to face its direction of travel and keeps heading when still", async () => {
  const session = await PlaySession.start([floor(), hero()], { createWorld: createWorld3D });
  try {
    run(session, 1);
    run(session, 0.5, { direction: [0, -1] });
    const q = session.overrides.get("hero").rotation;
    // Facing -z is a 180 degree yaw: y component near 1.
    assert.ok(Math.abs(q[1] - 1) < 0.05, `faces -z (quat ${q.map((v) => v.toFixed(2))})`);
    run(session, 0.5);
    const still = session.overrides.get("hero").rotation;
    assert.ok(Math.abs(still[1] - q[1]) < 1e-6, "standing still keeps the heading");
  } finally {
    session.stop();
  }
});

test("character starts with the yaw it was authored with", async () => {
  // A 90 degree yaw authored on the entity: quaternion (0, sin 45deg, 0, cos 45deg).
  const h = Math.SQRT1_2;
  const session = await PlaySession.start([floor(), { ...hero(), rotation: [0, h, 0, h] }], { createWorld: createWorld3D });
  try {
    run(session, 0.2);
    const q = session.overrides.get("hero").rotation;
    assert.ok(Math.abs(q[1] - h) < 0.05 && Math.abs(q[3] - h) < 0.05, `starts at 90 degrees (${q.map((v) => v.toFixed(2))})`);
  } finally {
    session.stop();
  }
});
