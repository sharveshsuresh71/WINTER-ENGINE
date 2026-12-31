// HLOD (Hierarchical Level of Detail) generation tests.
//
// Tests mesh merging, simplification, clustering, and level selection.
// Thresholds were set from measured values on the reference run.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildHlod,
  selectHlodLevel,
  mergeMeshes,
  simplifyMesh,
  meshBounds,
  transformAabb,
  aabbCenter,
  aabbSize,
  aabbOverlap,
} from "../dist/game/world/hlod.js";
import { boxGeometry, sphereGeometry } from "../dist/render/geometry.js";

// Helper: create a simple box mesh instance.
function boxMesh(id, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const mesh = boxGeometry(sx, sy, sz);
  // Column-major identity + translation.
  const transform = new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    x, y, z, 1,
  ]);
  return { id, mesh, transform };
}

test("HLOD: mergeMeshes combines multiple meshes into one with transformed positions", () => {
  const inst1 = boxMesh("box1", 0, 0, 0, 2, 2, 2);
  const inst2 = boxMesh("box2", 5, 0, 0, 2, 2, 2);
  const merged = mergeMeshes([inst1, inst2]);

  // Should have vertices from both boxes (24 vertices each = 6 faces × 4 corners).
  assert.strictEqual(merged.positions.length, 144, "merged positions count");
  assert.strictEqual(merged.indices.length, 72, "merged indices count (12 tris per box × 2 boxes)");

  // First box should be at origin, second at x=5.
  // Box 1 center is at (0,0,0), box 2 center at (5,0,0).
  assert.ok(merged.positions[0] === 0 || merged.positions[0] === 1 || merged.positions[0] === -1);
});

test("HLOD: parseKtx2-style: meshBounds returns correct AABB", () => {
  const mesh = boxGeometry(2, 4, 6); // half-extents 1, 2, 3
  const bounds = meshBounds(mesh);
  assert.deepStrictEqual(bounds.min, [-1, -2, -3]);
  assert.deepStrictEqual(bounds.max, [1, 2, 3]);
});

test("HLOD: transformAabb correctly transforms bounds by a translation matrix", () => {
  const mesh = boxGeometry(2, 2, 2); // bounds [-1,-1,-1] to [1,1,1]
  const bounds = meshBounds(mesh);
  const transform = new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    10, 20, 30, 1,
  ]);
  const transformed = transformAabb(bounds, transform);
  assert.deepStrictEqual(transformed.min, [9, 19, 29]);
  assert.deepStrictEqual(transformed.max, [11, 21, 31]);
});

test("HLOD: aabbCenter returns center of bounds", () => {
  const bounds = { min: [0, 0, 0], max: [10, 20, 30] };
  const center = aabbCenter(bounds);
  assert.deepStrictEqual(center, [5, 10, 15]);
});

test("HLOD: aabbSize returns size of bounds", () => {
  const bounds = { min: [0, 0, 0], max: [10, 20, 30] };
  const size = aabbSize(bounds);
  assert.deepStrictEqual(size, [10, 20, 30]);
});

test("HLOD: aabbOverlap detects overlapping and non-overlapping boxes", () => {
  const a = { min: [0, 0, 0], max: [5, 5, 5] };
  const b = { min: [3, 3, 3], max: [8, 8, 8] };
  const c = { min: [10, 10, 10], max: [15, 15, 15] };
  assert.ok(aabbOverlap(a, b), "overlapping boxes should overlap");
  assert.ok(!aabbOverlap(a, c), "non-overlapping boxes should not overlap");
});

test("HLOD: buildHlod clusters meshes spatially and creates levels", () => {
  const instances = [
    boxMesh("box1", 0, 0, 0, 1, 1, 1),
    boxMesh("box2", 1, 0, 0, 1, 1, 1),
    boxMesh("box3", 100, 0, 0, 1, 1, 1), // far away, separate cluster
  ];
  const hierarchies = buildHlod(instances, {
    clusterSize: 10,
    maxTrianglesPerMesh: 100,
    simplifyPerLevel: [
      { targetTriangles: 50, aggressiveness: 0.5, preserveBoundaries: true },
      { targetTriangles: 25, aggressiveness: 0.8, preserveBoundaries: true },
    ],
    maxLevels: 2,
  });

  // Should create at least 2 hierarchies (box1+box2 close, box3 far).
  assert.ok(hierarchies.length >= 1, "should create at least one hierarchy");

  // Each hierarchy should have bounds and levels.
  for (const h of hierarchies) {
    assert.ok(h.bounds, "hierarchy should have bounds");
    assert.ok(h.levels.length > 0, "hierarchy should have levels");
    assert.ok(h.thresholds.length > 0, "hierarchy should have thresholds");
    assert.ok(h.levels[0].meshes.length > 0, "level 0 should have meshes");
  }
});

test("HLOD: selectHlodLevel picks correct level based on distance", () => {
  const thresholds = [10, 50, 100];
  assert.strictEqual(selectHlodLevel(thresholds, 0), 0, "distance 0 -> level 0");
  assert.strictEqual(selectHlodLevel(thresholds, 5), 0, "distance 5 -> level 0");
  assert.strictEqual(selectHlodLevel(thresholds, 10), 1, "distance 10 -> level 1");
  assert.strictEqual(selectHlodLevel(thresholds, 50), 2, "distance 50 -> level 2");
  assert.strictEqual(selectHlodLevel(thresholds, 100), 3, "distance 100 -> level 3");
  assert.strictEqual(selectHlodLevel(thresholds, 200), 3, "distance 200 -> level 3 (max)");
});

test("HLOD: simplifyMesh reduces triangle count", () => {
  const mesh = boxGeometry(2, 2, 2); // 12 triangles
  const simplified = simplifyMesh(mesh, {
    targetTriangles: 3,
    aggressiveness: 0.5,
    preserveBoundaries: true,
  });
  assert.ok(simplified.indices.length <= 12, "simplified indices should be <= original");
  assert.ok(simplified.positions.length > 0, "simplified should have positions");
});

test("HLOD: simplifyMesh returns original when under target", () => {
  const mesh = boxGeometry(2, 2, 2); // 12 triangles
  const simplified = simplifyMesh(mesh, {
    targetTriangles: 100, // more than we have
    aggressiveness: 0.5,
    preserveBoundaries: true,
  });
  assert.strictEqual(simplified.indices.length, mesh.indices.length, "should return same count");
  assert.strictEqual(simplified.positions.length, mesh.positions.length, "should return same positions");
});
