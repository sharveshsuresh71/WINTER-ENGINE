// Streaming world runtime tests: host-call deduplication, async load tracking, failure recovery
// with deterministic backoff and a retry budget, LOD selection with per-chunk hysteresis, level
// transitions, dispose cleanup, budget invariants under repeated streaming, and determinism.
// The decision core (TerrainChunkStreamer) has its own suite in world-chunk-stream.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";

const { StreamingWorld } = await import("../dist/game/world/streaming-world.js");

const OPTS = { chunkSize: 10, loadRadius: 25, unloadRadius: 40, maxResident: 8 };
const flush = () => new Promise((r) => setTimeout(r, 0));

function recordingHost() {
  const calls = { loads: [], unloads: [], lodChanges: [] };
  const host = {
    loadChunk(coord, lod) { calls.loads.push({ coord: { ...coord }, lod }); },
    unloadChunk(coord) { calls.unloads.push({ ...coord }); },
    setChunkLod(coord, lod) { calls.lodChanges.push({ coord: { ...coord }, lod }); },
  };
  return { host, calls };
}

test("loads and unloads reach the host exactly once per lifecycle", () => {
  const { host, calls } = recordingHost();
  const world = new StreamingWorld(host, OPTS);
  const first = world.update({ x: 0, z: 0 });
  assert.ok(first.loads.length > 0, "chunks around the viewer load");
  assert.equal(calls.loads.length, first.loads.length);
  // A second update at the same position changes nothing.
  const second = world.update({ x: 0, z: 0 });
  assert.equal(second.loads.length, 0);
  assert.equal(calls.loads.length, first.loads.length, "no duplicate load calls while resident");
  for (const c of first.loads) assert.ok(world.isStreamed(c), "a sync host streams immediately");
  // Teleport far away: the old chunks unload once and stay unloaded.
  world.update({ x: 500, z: 500 });
  const unloadsAfterTeleport = calls.unloads.length;
  assert.ok(unloadsAfterTeleport > 0, "left-behind chunks unload");
  world.update({ x: 500, z: 500 });
  assert.equal(calls.unloads.length, unloadsAfterTeleport, "no duplicate unload calls");
  assert.equal(world.diagnostics().resident, world.streamer.residentCount);
  world.dispose();
});

test("async loads are tracked: pending until the promise settles, never re-attempted in flight", async () => {
  const gates = [];
  const host = {
    loadChunk() { return new Promise((res, rej) => gates.push({ res, rej })); },
    unloadChunk() {},
  };
  const world = new StreamingWorld(host, OPTS);
  const step = world.update({ x: 0, z: 0 });
  assert.ok(step.loads.length > 0);
  assert.ok(world.diagnostics().pending > 0, "loads are in flight");
  assert.equal(world.diagnostics().streamed, 0);
  assert.ok(!world.isStreamed(step.loads[0]));
  const loadCallsBefore = world.diagnostics().loadCalls;
  world.update({ x: 0, z: 0 });
  assert.equal(world.diagnostics().loadCalls, loadCallsBefore, "an in-flight load is not re-attempted");
  for (const g of gates.splice(0)) g.res();
  await flush();
  assert.ok(world.diagnostics().streamed > 0, "settled promises mark chunks streamed");
  assert.ok(world.isStreamed(step.loads[0]));
  world.dispose();
});

test("a throwing load retries with deterministic backoff and stops after the budget", () => {
  const attempts = new Map();
  const host = {
    loadChunk(coord) {
      const k = `${coord.x},${coord.z}`;
      attempts.set(k, (attempts.get(k) ?? 0) + 1);
      throw new Error("simulated load failure");
    },
    unloadChunk() {},
  };
  const world = new StreamingWorld(host, { ...OPTS, maxLoadAttempts: 2 });
  const first = world.update({ x: 0, z: 0 });
  assert.equal(world.diagnostics().loadCalls, first.loads.length, "one attempt per chunk");
  assert.equal(world.diagnostics().failed.length, 0, "still retrying, not given up");
  world.update({ x: 0, z: 0 }); // backoff countdown 1 -> 0
  world.update({ x: 0, z: 0 }); // second attempt
  assert.equal(world.diagnostics().loadCalls, first.loads.length * 2);
  world.update({ x: 0, z: 0 });
  world.update({ x: 0, z: 0 });
  world.update({ x: 0, z: 0 }); // budget spent: no attempt
  const d = world.diagnostics();
  assert.equal(d.loadCalls, first.loads.length * 2, "no attempts after the budget");
  assert.equal(d.failed.length, first.loads.length, "every exhausted chunk is reported");
  world.dispose();
});

test("a rejected async load fails like a throwing one", async () => {
  const host = { loadChunk: () => Promise.reject(new Error("nope")), unloadChunk() {} };
  const world = new StreamingWorld(host, { ...OPTS, maxLoadAttempts: 1 });
  const step = world.update({ x: 0, z: 0 });
  await flush();
  const d = world.diagnostics();
  assert.equal(d.streamed, 0);
  assert.equal(d.failed.length, step.loads.length, "maxLoadAttempts 1: failures are final immediately");
  world.dispose();
});

test("LOD levels follow viewer distance and hysteresis holds across boundary jitter", () => {
  const { host, calls } = recordingHost();
  // loadRadius 40 covers ~50 chunks; the budget of 64 keeps every wanted chunk resident, so the
  // chunk under test is never evicted. Thresholds [15, 30]: level 1 for distances in [15, 30).
  const opts = { chunkSize: 10, loadRadius: 40, unloadRadius: 55, maxResident: 64, lodThresholds: [15, 30] };
  const world = new StreamingWorld(host, opts);
  world.update({ x: 52, z: 5 }); // chunk (3,0) centre (35,5): distance 17 -> level 1
  assert.equal(world.lodOf({ x: 3, z: 0 }), 1);
  assert.equal(world.lodOf({ x: 5, z: 0 }), 0, "the chunk under the viewer stays finest");
  for (let i = 0; i < 6; i++) {
    // Chunk (3,0) distance alternates 14/16 around the boundary 15 — inside the 10% hysteresis
    // band [13.5, 16.5], so the level must hold instead of flickering.
    world.update({ x: i % 2 === 0 ? 21 : 19, z: 5 });
  }
  assert.equal(world.lodOf({ x: 3, z: 0 }), 1, "jitter inside the hysteresis band holds the level");
  world.update({ x: 25, z: 5 }); // distance 10: outside the band -> level 0
  assert.equal(world.lodOf({ x: 3, z: 0 }), 0);
  assert.ok(calls.lodChanges.some((c) => c.coord.x === 3 && c.coord.z === 0 && c.lod === 0), "the host is told about level changes");
  world.dispose();
});

test("dispose unloads every resident chunk and refuses further updates", () => {
  const { host, calls } = recordingHost();
  const world = new StreamingWorld(host, OPTS);
  const step = world.update({ x: 0, z: 0 });
  world.dispose();
  assert.equal(calls.unloads.length, step.loads.length, "every resident chunk is unloaded once");
  assert.equal(world.diagnostics().resident, 0);
  assert.throws(() => world.update({ x: 0, z: 0 }), /disposed/);
  world.dispose(); // repeat is safe
});

test("repeated streaming never exceeds the budget and pairs every load with an unload", () => {
  const { host, calls } = recordingHost();
  const world = new StreamingWorld(host, OPTS);
  const loadedOnce = new Set();
  for (let i = 0; i <= 200; i++) {
    world.update({ x: i * 2.5, z: 0 });
    // The streamer's contract: the budget holds, plus at most the under-viewer chunk, which is
    // always wanted and never evicted (it loads even when the budget is full, and the next
    // update's eviction pass brings the set back to the budget).
    assert.ok(world.diagnostics().resident <= OPTS.maxResident + 1, "budget holds at every step");
    assert.equal(world.diagnostics().resident, world.streamer.residentCount, "the controller mirrors the streamer's resident set");
  }
  for (const call of calls.loads) {
    const k = `${call.coord.x},${call.coord.z}`;
    assert.ok(!loadedOnce.has(k), `chunk ${k} loaded twice on a one-way walk`);
    loadedOnce.add(k);
  }
  const d = world.diagnostics();
  assert.equal(d.unloadCalls, d.loadCalls - d.resident, "every load except the resident set was unloaded");
  world.dispose();
});

test("the same viewer path produces an identical host call sequence on two worlds", () => {
  const build = () => {
    const { host, calls } = recordingHost();
    return { calls, world: new StreamingWorld(host, { ...OPTS, lodThresholds: [30, 60] }) };
  };
  const a = build();
  const b = build();
  for (let i = 0; i <= 40; i++) {
    const p = { x: i * 3, z: Math.sin(i / 5) * 8 };
    a.world.update(p);
    b.world.update(p);
  }
  a.world.update({ x: 300, z: 300 });
  b.world.update({ x: 300, z: 300 });
  a.world.dispose();
  b.world.dispose();
  assert.ok(a.calls.loads.length > 10, "the walk exercised real streaming");
  assert.deepEqual(a.calls, b.calls);
});

test("descending LOD thresholds are refused with a clear reason", () => {
  const { host } = recordingHost();
  assert.throws(() => new StreamingWorld(host, { ...OPTS, lodThresholds: [60, 30] }), /ascending/);
});
