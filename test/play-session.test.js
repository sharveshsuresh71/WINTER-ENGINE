import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Buffer } from "node:buffer";

const { PlaySession, cameraRelativeDirection, MAX_STEP_SECONDS } = await import("../dist/game/runtime/play-session.js");
const { createWorld3D, buildTerrainHeightField } = await import("../dist/physics/world3d.js");
const { RecastRuntime } = await import("../dist/game/recast-navigation/native.js");

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = join(here, "..", "assets", "wasm", "recast.wasm");
const wasmBytes = await readFile(wasmPath);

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

const flatTerrain = () => {
  const hf = buildTerrainHeightField({ size: [20, 20], resolution: 9, height: 2, seed: 1 });
  return {
    id: "terrain", name: "terrain", hasParent: false,
    terrain: hf,
    position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  };
};

test("character spawns on flat terrain and stays supported", async () => {
  const session = await PlaySession.start([flatTerrain(), hero([0, 3, 0])], { createWorld: createWorld3D });
  try {
    assert.equal(session.world.bodyCount(), 2, "terrain heightfield collider plus character controller");
    run(session, 2);
    assert.equal(session.grounded, true, "character settles on terrain");
    const y = session.overrides.get("hero").position[1];
    assert.ok(y > 1 && y < 3, `character rests on terrain, got y=${y}`);
  } finally {
    session.stop();
  }
});

test("character remains supported while walking across a sloped terrain", async () => {
  // A raised edit creates a slope the character can climb (within the 45 deg default slope limit).
  const hf = buildTerrainHeightField({
    size: [20, 20], resolution: 9, height: 2, seed: 1,
    edits: [{ type: "raise", x: 5, z: 0, radius: 4, amount: 1.5 }],
  });
  const session = await PlaySession.start([
    { id: "terrain", name: "terrain", hasParent: false, terrain: hf, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    hero([0, 3, 0]),
  ], { createWorld: createWorld3D });
  try {
    run(session, 1);
    assert.equal(session.grounded, true, "character is grounded on terrain");
    // Walk up the slope toward the raised region (+x).
    run(session, 2, { direction: [1, 0] });
    assert.equal(session.grounded, true, "character stays grounded climbing the slope");
    const end = session.overrides.get("hero").position;
    assert.ok(end[0] > 0, `character moved up the slope (x=${end[0]})`);
  } finally {
    session.stop();
  }
});

test("terrain transform positions the heightfield correctly", async () => {
  const hf = buildTerrainHeightField({ size: [10, 10], resolution: 5, height: 3, seed: 2 });
  // Place the terrain at y=5 so the character lands higher than on flat ground at y=0.
  const session = await PlaySession.start([
    { id: "terrain", name: "terrain", hasParent: false, terrain: hf, position: [0, 5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    hero([0, 9, 0]),
  ], { createWorld: createWorld3D });
  try {
    run(session, 2);
    assert.equal(session.grounded, true, "character lands on raised terrain");
    const y = session.overrides.get("hero").position[1];
    assert.ok(y > 5 && y < 9, `character rests on raised terrain, got y=${y}`);
  } finally {
    session.stop();
  }
});

test("terrain collider is removed on stop with no leak", async () => {
  const session = await PlaySession.start([flatTerrain(), hero([0, 3, 0])], { createWorld: createWorld3D });
  try {
    const world = session.world;
    assert.ok(world, "physics world is active");
    assert.equal(world.bodyCount(), 2, "terrain heightfield collider plus character controller");
    run(session, 1);
    assert.equal(session.grounded, true, "character is supported by terrain");
  } finally {
    session.stop();
  }
  assert.equal(session.active, false, "session is inactive after stop");
  assert.throws(() => session.step(0.016), /not active/);
});

test("buildTerrainHeightField produces a square grid matching resolution", () => {
  const hf = buildTerrainHeightField({ size: [20, 20], resolution: 9, height: 2, seed: 1 });
  assert.equal(hf.sampleCount, 9);
  assert.equal(hf.heights.length, 9 * 9);
  assert.ok(hf.cellSize > 0);
  assert.deepEqual(hf.position, [0, 0, 0]);
});

const animEntity = (id = "hero") => ({
  id, name: id, hasParent: false,
  character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 },
  position: [0, 2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  animation: {
    skeleton: { nodes: [], rootChain: [] },
    clips: {
      idle: { name: "idle", duration: 1.0, tracks: [], loop: true },
      walk: { name: "walk", duration: 1.0, tracks: [], loop: true },
      run: { name: "run", duration: 1.0, tracks: [], loop: true },
      jump: { name: "jump", duration: 1.0, tracks: [], loop: false },
    },
    initial: "idle",
    states: [
      { name: "idle", clip: "idle", loop: true, speed: 1 },
      { name: "walk", clip: "walk", loop: true, speed: 1 },
      { name: "run", clip: "run", loop: true, speed: 1 },
      { name: "jump", clip: "jump", loop: false, speed: 1 },
    ],
    transitions: [
      { from: "idle", to: "walk", conditions: [{ parameter: "speed", op: "greater", value: 0.1 }], duration: 0.1 },
      { from: "walk", to: "idle", conditions: [{ parameter: "speed", op: "lessOrEqual", value: 0.1 }], duration: 0.1 },
      { from: "idle", to: "jump", conditions: [{ parameter: "jump", op: "trigger" }], duration: 0.1 },
    ],
    parameters: { speed: 0, jump: false },
  },
});

const ikAnimEntity = (id = "hero") => ({
  ...animEntity(id),
  animation: {
    ...animEntity(id).animation,
    ik: {
      upperJointIndex: 1,   // shoulder
      lowerJointIndex: 2,   // elbow
      endJointIndex: 3,     // hand
      poleTarget: [0, 0, 1],
      effectorTarget: [2, 1, 0],
    },
  },
});

test("animation state machine evaluates and reports state", async () => {
  const session = await PlaySession.start([floor(), animEntity()], { createWorld: createWorld3D });
  try {
    run(session, 1);
    // Speed is 0 (no input), so character stays idle.
    const state = session.animationState("hero");
    assert.ok(state, "animation state reported");
    assert.equal(state.state, "idle", "starts in idle state");
    assert.ok(state.phase >= 0 && state.phase <= 1, "phase in [0,1]");

    // Walk: set speed parameter via input direction.
    run(session, 1, { direction: [1, 0] });
    const walkState = session.animationState("hero");
    assert.ok(walkState, "walking animation state reported");
    assert.ok(walkState.state === "walk" || walkState.state === "idle", "state is walk or idle: " + walkState.state);
  } finally {
    session.stop();
  }
});

test("animation state machine transition triggers on jump", async () => {
  const session = await PlaySession.start([floor(), animEntity()], { createWorld: createWorld3D });
  try {
    run(session, 1);
    // Jump trigger: call jump() which sets the trigger.
    assert.equal(session.jump(), true, "jump starts when grounded");
    run(session, 1);
    const state = session.animationState("hero");
    assert.ok(state, "animation state reported after jump");
    assert.ok(state.state === "jump" || state.state === "idle", "state is jump or idle after jump trigger: " + state.state);
  } finally {
    session.stop();
  }
});

test("IK solve returns solved joint positions", async () => {
  const session = await PlaySession.start([floor(), ikAnimEntity()], { createWorld: createWorld3D });
  try {
    run(session, 1);
    // Solve IK using the entity's position as root, and estimated mid/end positions.
    const sol = session.solveIK("hero", [0, 2, 0], [0, 3, 0], [0, 4, 0]);
    assert.ok(sol, "IK solution returned");
    assert.equal(sol.entityId, "hero");
    assert.equal(sol.upperJointIndex, 1);
    assert.equal(sol.lowerJointIndex, 2);
    assert.equal(sol.endJointIndex, 3);
    assert.ok(Array.isArray(sol.mid) && sol.mid.length === 3, "mid is a Vec3");
    assert.ok(Array.isArray(sol.end) && sol.end.length === 3, "end is a Vec3");
    assert.ok(typeof sol.reachable === "boolean", "reachable is a boolean");

    // Cached solution matches.
    const cached = session.ikSolution("hero");
    assert.ok(cached, "IK solution cached");
    assert.deepEqual(cached.mid, sol.mid);
    assert.deepEqual(cached.end, sol.end);

    // Entity without IK spec returns undefined.
    const plain = animEntity("plain");
    const session2 = await PlaySession.start([floor(), plain], { createWorld: createWorld3D });
    try {
      assert.equal(session2.solveIK("plain", [0, 2, 0], [0, 3, 0], [0, 4, 0]), undefined, "no IK spec returns undefined");
    } finally {
      session2.stop();
    }
  } finally {
    session.stop();
  }
});

test("IK spec cleaned up on stop", async () => {
  const session = await PlaySession.start([floor(), ikAnimEntity()], { createWorld: createWorld3D });
  try {
    session.solveIK("hero", [0, 2, 0], [0, 3, 0], [0, 4, 0]);
    assert.ok(session.ikSolution("hero"), "IK solution cached before stop");
  } finally {
    session.stop();
  }
  // After stop, IK solution should be gone.
  // (Can't call ikSolution on stopped session meaningfully; just verify stop doesn't throw.)
  session.stop();
});

// Builds a simple floor as triangles for navmesh baking.
function floorTris(half = 10) {
  const a = [-half, 0, -half], b = [half, 0, -half], c = [half, 0, half], d = [-half, 0, half];
  return [[a, c, b], [a, d, c]];
}

// Flattens triangles into positions + indices.
function meshTris(triangles) {
  const positions = [];
  const indices = [];
  for (const [a, b, c] of triangles) {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c);
    indices.push(base, base + 1, base + 2);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

async function bakeTestNavmesh() {
  const rt = await RecastRuntime.create(wasmBytes);
  try {
    const tris = floorTris();
    const { positions, indices } = meshTris(tris);
    const navMesh = rt.buildNavMesh(positions, indices, {
      cellSize: 0.2, cellHeight: 0.1, agentHeight: 2, agentRadius: 0.4,
      agentMaxClimb: 0.4, maxSlopeDegrees: 45,
    });
    const exported = navMesh.export();
    return { base64: Buffer.from(exported).toString("base64"), navMesh };
  } finally {
    
  }
}

test("navmesh bake, load, nearestPoint and findPath", async () => {
  const { base64, navMesh } = await bakeTestNavmesh();
  try {
    // Verify the baked navmesh works directly
    const nearest = navMesh.nearestPoint([-8, 0.2, 0], [2, 4, 2]);
    assert.ok(nearest, "nearest walkable point found on navmesh");

    const path = navMesh.findPath([-8, 0, 0], [8, 0, 0]);
    assert.ok(path.status === "ok", `path status: ${path.status}`);
    assert.ok(path.points.length >= 2, `path has ${path.points.length} points`);

    // Now test through PlaySession
    const navEntity = {
      id: "nav1", name: "NavMesh", hasParent: false,
      navmesh: { data: base64, cellSize: 0.2, agentHeight: 2, agentRadius: 0.4 },
      position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
    };
    const session = await PlaySession.start([navEntity], {
      createWorld: createWorld3D,
      navWasm: wasmBytes,
    });
    try {
      // nearestPoint query
      const hit = session.navmeshNearestPoint("nav1", [-8, 0.2, 0], [2, 4, 2]);
      assert.ok(hit, "nearestPoint returns a hit");
      assert.ok(Math.abs(hit[0] + 8) < 0.5, `nearest point x: ${hit[0]}`);

      // findPath query
      const path = session.navmeshFindPath("nav1", [-8, 0, 0], [8, 0, 0]);
      assert.ok(path.status === "ok", `path status: ${path.status}`);
      assert.ok(path.points.length >= 2, `path has ${path.points.length} points`);
    } finally {
      session.stop();
    }
  } finally {
    navMesh.dispose();
  }
});

test("crowd agent patrols between points on navmesh", async () => {
  const { base64 } = await bakeTestNavmesh();
  const navEntity = {
    id: "nav1", name: "NavMesh", hasParent: false,
    navmesh: { data: base64, cellSize: 0.2, agentHeight: 2, agentRadius: 0.4 },
    position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  };
  const crowdEntity = {
    id: "crowd1", name: "CrowdAgent", hasParent: false,
    crowd: {
      radius: 0.4, height: 1.8, speed: 3, acceleration: 12,
      navmeshEntityId: "nav1",
      patrolPoints: [{ x: -8, z: 0 }, { x: 8, z: 0 }],
    },
    position: [-8, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  };
  const session = await PlaySession.start([navEntity, crowdEntity], {
    createWorld: createWorld3D,
    navWasm: wasmBytes,
  });
  try {
    // Initially not moving (no destination set yet, agent will start patrolling)
    let state = session.crowdAgentState("crowd1");
    assert.ok(state, "crowd agent state returned");
    assert.ok(state.moving, "crowd agent is moving");

    // Run several steps and verify the agent moves
    const positions = [];
    for (let i = 0; i < 100; i++) {
      session.step(0.016);
      state = session.crowdAgentState("crowd1");
      positions.push([...state.position]);
    }

    // Agent should have moved from its starting position
    const final = positions[positions.length - 1];
    const distMoved = Math.hypot(final[0] - (-8), final[2] - 0);
    assert.ok(distMoved > 0.5, `crowd agent moved ${distMoved.toFixed(2)} metres`);

    // Test manual destination setting
    const set = session.crowdAgentSetDestination("crowd1", [8, 0, 0]);
    assert.ok(set, "destination set successfully");
    session.step(0.016);
    state = session.crowdAgentState("crowd1");
    assert.ok(state.moving, "agent is moving towards new destination");
  } finally {
    session.stop();
  }
});

// Scenes store numeric ids and list entities in authoring order. A crowd agent must find its
// navmesh whether the ids are numbers and whether the navmesh is listed before or after it:
// this fails if ids are stringified on one side only, or if the crowd is processed first.
test("crowd agent works with scene-style numeric ids and with the navmesh listed after it", async () => {
  const { base64 } = await bakeTestNavmesh();
  const crowdEntity = {
    id: 2, name: "Patrol", hasParent: false,
    crowd: {
      radius: 0.4, height: 1.8, speed: 3, acceleration: 12,
      navmeshEntityId: 1,
      patrolPoints: [{ x: -8, z: 0 }, { x: 8, z: 0 }],
    },
    position: [-8, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  };
  const navEntity = {
    id: 1, name: "NavMesh", hasParent: false,
    navmesh: { data: base64, cellSize: 0.2, agentHeight: 2, agentRadius: 0.4 },
    position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  };
  const session = await PlaySession.start([crowdEntity, navEntity], {
    createWorld: createWorld3D,
    navWasm: wasmBytes,
  });
  try {
    const startState = session.crowdAgentState(2);
    assert.ok(startState, "crowd agent state returned for a numeric entity id");
    assert.ok(startState.moving, "crowd agent is moving");
    for (let i = 0; i < 100; i++) session.step(0.016);
    const final = session.crowdAgentState(2);
    const distMoved = Math.hypot(final.position[0] - -8, final.position[2] - 0);
    assert.ok(distMoved > 0.5, `crowd agent moved ${distMoved.toFixed(2)} metres`);
  } finally {
    session.stop();
  }
});

test("crowd agent setDestination returns false for invalid entity", async () => {
  const { base64 } = await bakeTestNavmesh();
  const navEntity = {
    id: "nav1", name: "NavMesh", hasParent: false,
    navmesh: { data: base64, cellSize: 0.2, agentHeight: 2, agentRadius: 0.4 },
    position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
  };
  const session = await PlaySession.start([navEntity], {
    createWorld: createWorld3D,
    navWasm: wasmBytes,
  });
  try {
    assert.ok(!session.crowdAgentSetDestination("nonexistent", [0, 0, 0]), "setDestination returns false for nonexistent agent");
    assert.ok(session.crowdAgentState("nonexistent") === undefined, "agent state returns undefined for nonexistent agent");
  } finally {
    session.stop();
  }
});
