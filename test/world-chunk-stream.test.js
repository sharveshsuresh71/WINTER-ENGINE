// Terrain chunk streaming: the same viewer path always produces the same load/unload decisions, the
// hysteresis band stops a chunk on the load boundary from thrashing, and the resident set never
// exceeds the budget. All assertions are on pure geometry — no GPU, no clock, no randomness.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TerrainChunkStreamer, chunkKey } from "../dist/game/world/chunk-stream.js";

const key = (c) => chunkKey(c);
// Both sides are sorted the same way (lexicographic on "x,z") so the comparison is order-independent.
const setOf = (list) => list.map(key).sort();
const expected = (...coords) => coords.map(key).sort();

// chunkSize 10 with the viewer at (5,5), the centre of chunk (0,0), makes the geometry exact:
// a chunk centre is (cx*10+5, cz*10+5), so the squared distance from the viewer is 100*(cx^2+cz^2).
// With loadRadius 10 the wanted set is exactly {(0,0),(1,0),(-1,0),(0,1),(0,-1)}; with
// unloadRadius 20 a chunk stays resident until cx^2+cz^2 > 4.
const wide = () => new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 100 });

test("the first update loads the chunks around the viewer and unloads nothing", () => {
  const s = wide();
  const step = s.update({ x: 5, z: 5 });
  // With the viewer at the centre of chunk (0,0) the squared distance to a chunk centre is
  // 100*(cx^2+cz^2), so loadRadius 10 admits exactly the five chunks with cx^2+cz^2 <= 1.
  assert.deepEqual(setOf(step.loads), expected({ x: 0, z: 0 }, { x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }));
  assert.deepEqual(step.unloads, []);
  assert.equal(s.residentCount, 5);
  assert.equal(s.isResident({ x: 0, z: 0 }), true);
  assert.equal(s.isResident({ x: 5, z: 5 }), false, "a far chunk is not loaded");
});

test("the under-viewer chunk is loaded first", () => {
  const s = wide();
  const step = s.update({ x: 5, z: 5 });
  assert.deepEqual(step.loads[0], { x: 0, z: 0 }, "the chunk under the viewer sorts ahead of the rest");
});

test("a repeated update with the same viewer changes nothing", () => {
  const s = wide();
  s.update({ x: 5, z: 5 });
  const again = s.update({ x: 5, z: 5 });
  assert.deepEqual(again.loads, []);
  assert.deepEqual(again.unloads, []);
  assert.equal(s.residentCount, 5);
});

test("a chunk in the hysteresis band stays resident even though it is outside the load radius", () => {
  const s = wide();
  s.update({ x: 5, z: 5 });
  // Viewer at (14,5) is inside chunk (1,0). Chunk (-1,0) is now 19 units away — beyond loadRadius
  // (10) but still inside unloadRadius (20) — so it must stay rather than be dropped and re-added.
  const step = s.update({ x: 14, z: 5 });
  assert.equal(s.isResident({ x: -1, z: 0 }), true, "far-but-not-out-of-range chunk is kept");
  assert.equal(s.isResident({ x: 0, z: 1 }), true);
  assert.deepEqual(step.unloads, [], "nothing leaves while every resident chunk is inside the unload radius");
  // Nothing new is inside the load radius from here, so nothing loads either: the stream is stable.
  assert.deepEqual(step.loads, []);
});

test("a chunk that passes beyond the unload radius is dropped, and the new ones load", () => {
  const s = wide();
  s.update({ x: 5, z: 5 });
  // Viewer at (26,5): chunk (0,0) is 21 units away, past unloadRadius 20, so it and the other
  // left-behind chunks are released, while chunk (3,0) comes inside the load radius.
  const step = s.update({ x: 26, z: 5 });
  assert.deepEqual(setOf(step.unloads), expected({ x: 0, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }));
  // (2,0) was never resident — the first update only admitted cx^2+cz^2 <= 1 — so it loads too.
  assert.deepEqual(setOf(step.loads), expected({ x: 2, z: 0 }, { x: 3, z: 0 }));
  assert.equal(s.isResident({ x: 0, z: 0 }), false);
  assert.equal(s.isResident({ x: 2, z: 0 }), true, "the chunk under the viewer stays");
  assert.equal(s.residentCount, 3);
});

test("a chunk crossing the load boundary is not reloaded, so the stream does not thrash", () => {
  // Chunk (2,0) has its centre at x=25. With loadRadius 12 the boundary sits at viewer x=13: at
  // x=13.1 the chunk is 11.9 away (inside), at x=12.9 it is 12.1 away (outside but well inside
  // unloadRadius 20). Walking the viewer back and forth across x=13 must load it once and never
  // unload-and-reload it, which is what the hysteresis band exists to prevent.
  const t = new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 12, unloadRadius: 20, maxResident: 100 });
  t.update({ x: 5, z: 5 });
  const inRange = t.update({ x: 13.1, z: 5 });
  assert.equal(t.isResident({ x: 2, z: 0 }), true);
  assert.ok(setOf(inRange.loads).includes(key({ x: 2, z: 0 })), "the chunk loads once it is inside the load radius");

  const outOfRange = t.update({ x: 12.9, z: 5 });
  assert.equal(t.isResident({ x: 2, z: 0 }), true, "the chunk survives leaving the load radius");
  assert.deepEqual(outOfRange.unloads, []);

  const back = t.update({ x: 13.1, z: 5 });
  assert.deepEqual(setOf(back.loads), [], "no reload: the chunk never left, so there is nothing to thrash");
});

test("the resident set never exceeds the budget, and the nearest chunks win", () => {
  const s = new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 3 });
  const step = s.update({ x: 5, z: 5 });
  assert.equal(s.residentCount, 3);
  assert.equal(step.loads.length, 3);
  assert.equal(s.isResident({ x: 0, z: 0 }), true, "the under-viewer chunk is loaded first");
});

test("a budget of one still keeps the viewer standing on loaded ground", () => {
  const s = new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 1 });
  const step = s.update({ x: 5, z: 5 });
  assert.deepEqual(step.loads, [{ x: 0, z: 0 }]);
  assert.equal(s.residentCount, 1);
  const again = s.update({ x: 5, z: 5 });
  assert.deepEqual(again.loads, [], "the single resident chunk is already the wanted one");
});

test("moving far away unloads the chunks left behind and loads the new ones", () => {
  const s = new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 1 });
  s.update({ x: 5, z: 5 });
  const moved = s.update({ x: 105, z: 5 });
  assert.deepEqual(setOf(moved.unloads), [key({ x: 0, z: 0 })], "the old chunk is beyond the unload radius");
  assert.deepEqual(setOf(moved.loads), [key({ x: 10, z: 0 })]);
  assert.equal(s.residentCount, 1);
  assert.equal(s.isResident({ x: 0, z: 0 }), false);
  assert.equal(s.isResident({ x: 10, z: 0 }), true);
});

test("resident() is sorted by z then x, and matches the resident set", () => {
  const s = new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 100 });
  s.update({ x: 5, z: 5 });
  const resident = s.resident();
  assert.equal(resident.length, 5);
  const sorted = [...resident].sort((a, b) => (a.z !== b.z ? a.z - b.z : a.x - b.x));
  assert.deepEqual(resident, sorted);
  for (const c of resident) assert.equal(s.isResident(c), true);
});

test("the same viewer path produces identical decisions on two independent streamers", () => {
  const path = [{ x: 5, z: 5 }, { x: 14, z: 5 }, { x: 14.4, z: 5 }, { x: 40, z: 5 }, { x: 5, z: 5 }];
  const a = wide();
  const b = wide();
  const sa = path.map((p) => a.update(p));
  const sb = path.map((p) => b.update(p));
  assert.deepEqual(sa, sb);
  assert.deepEqual(a.resident(), b.resident());
});

test("a viewer walking a straight line loads and unloads continuously, never exceeding the budget", () => {
  const s = new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 6 });
  let maxResidentSeen = 0;
  for (let i = 0; i <= 60; i++) {
    const step = s.update({ x: i * 1.7, z: 5 });
    assert.ok(step.loads.length >= 0 && step.unloads.length >= 0);
    maxResidentSeen = Math.max(maxResidentSeen, s.residentCount);
    assert.ok(s.residentCount <= 6, `budget exceeded at step ${i}: ${s.residentCount}`);
  }
  assert.ok(maxResidentSeen > 1, "the stream actually loaded more than one chunk along the way");
  assert.equal(s.isResident({ x: Math.floor((60 * 1.7) / 10), z: 0 }), true, "the chunk under the final viewer position is resident");
});

test("invalid configuration is refused with a clear reason", () => {
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: 0, loadRadius: 10, unloadRadius: 20, maxResident: 5 }), /chunkSize must be > 0/);
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: -5, loadRadius: 10, unloadRadius: 20, maxResident: 5 }), /chunkSize must be > 0/);
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 0, unloadRadius: 20, maxResident: 5 }), /loadRadius must be > 0/);
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 20, unloadRadius: 20, maxResident: 5 }), /unloadRadius must exceed loadRadius/);
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 20, unloadRadius: 10, maxResident: 5 }), /unloadRadius must exceed loadRadius/);
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 0 }), /maxResident must be an integer >= 1/);
  assert.throws(() => new TerrainChunkStreamer({ chunkSize: 10, loadRadius: 10, unloadRadius: 20, maxResident: 1.5 }), /maxResident must be an integer >= 1/);
});

test("a non-finite viewer position is refused rather than silently producing decisions", () => {
  const s = wide();
  assert.throws(() => s.update({ x: Number.NaN, z: 5 }), /viewer position must be finite/);
  assert.throws(() => s.update({ x: 5, z: Number.POSITIVE_INFINITY }), /viewer position must be finite/);
  assert.equal(s.residentCount, 0, "the refused update changed nothing");
});
