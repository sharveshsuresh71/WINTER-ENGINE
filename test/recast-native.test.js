import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { RecastRuntime, NavError } from '../dist/game/recast-navigation/native.js';

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = join(here, '..', 'assets', 'wasm', 'recast.wasm');

// Builds a closed box as triangles, outward-facing (normals point away from the box centre).
function boxTris(p, minX, minY, minZ, maxX, maxY, maxZ) {
  const v = [
    [minX, minY, minZ], [maxX, minY, minZ], [maxX, maxY, minZ], [minX, maxY, minZ],
    [minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ],
  ];
  const quads = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  const center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  for (const [a, b, c, d] of quads) {
    for (const tri of [[a, b, c], [a, c, d]]) orientOutward(p, v, tri, center);
  }
  return v;
}

// Appends the triangle (indices into `v`) to the flat list `p`, flipping it so its normal faces away from `center`.
function orientOutward(p, v, tri, center) {
  let [a, b, c] = tri.map((i) => v[i]);
  const n = cross(sub(b, a), sub(c, a));
  const mid = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
  const out = dot(n, sub(mid, center)) >= 0;
  const ids = out ? tri : [tri[0], tri[2], tri[1]];
  p.push(...ids);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Flattens a list of triangles given as points into positions + indices.
function mesh(triangles) {
  const positions = [];
  const indices = [];
  for (const [a, b, c] of triangles) {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c);
    indices.push(base, base + 1, base + 2);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

// Ground: a 20x20 floor at y=0 split into two triangles, facing up.
function floorTris(half = 10) {
  const a = [-half, 0, -half], b = [half, 0, -half], c = [half, 0, half], d = [-half, 0, half];
  return [[a, c, b], [a, d, c]];
}

// Vertical geometry -> triangle list with each triangle as [p0,p1,p2] points (points taken from box vertices).
function boxAsPoints(minX, minY, minZ, maxX, maxY, maxZ) {
  const p = [];
  const v = boxTris(p, minX, minY, minZ, maxX, maxY, maxZ);
  const out = [];
  for (let i = 0; i < p.length; i += 3) out.push([v[p[i]], v[p[i + 1]], v[p[i + 2]]]);
  return out;
}

const PARAMS = {
  cellSize: 0.2,
  cellHeight: 0.1,
  agentHeight: 2,
  agentRadius: 0.4,
  agentMaxClimb: 0.4,
  maxSlopeDegrees: 45,
};

async function runtime() {
  return RecastRuntime.create(await readFile(wasmPath));
}

test('navmesh is built from real geometry and a point on the floor is found', async () => {
  const rt = await runtime();
  const tris = [...floorTris().map((t) => t), ...boxAsPoints(-0.5, 0, -6, 0.5, 2, 6)];
  const { positions, indices } = mesh(tris);
  const nav = rt.buildNavMesh(positions, indices, PARAMS);
  const p = nav.nearestPoint([-8, 0.2, 0], [2, 4, 2]);
  assert.ok(p, 'a walkable point must exist on the floor');
  assert.ok(Math.abs(p[0] + 8) < 0.5 && Math.abs(p[1]) < 0.5, `nearest point ${p}`);
  nav.dispose();
});

test('the path goes around a wall that blocks the straight line', async () => {
  const rt = await runtime();
  const tris = [...floorTris(), ...boxAsPoints(-0.5, 0, -6, 0.5, 2, 6)];
  const { positions, indices } = mesh(tris);
  const nav = rt.buildNavMesh(positions, indices, PARAMS);
  const result = nav.findPath([-8, 0, 0], [8, 0, 0]);
  assert.equal(result.status, 'ok', `status ${result.status}`);
  assert.ok(result.points.length >= 3, 'a detour needs an intermediate waypoint');
  // The straight line crosses x=0 at z=0, inside the wall. A valid route crosses x=0 beyond the wall's end (|z| > 6).
  const crossing = result.points.filter((p, i) => i > 0 && (result.points[i - 1][0] < 0) !== (p[0] < 0));
  assert.ok(crossing.length > 0, 'the route must cross the wall line');
  for (const [, , z] of crossing) assert.ok(Math.abs(z) > 5.5, `crossing at z=${z} goes through the wall`);
  nav.dispose();
});

test('an unreachable goal (on a raised block the agent cannot climb) is reported, not guessed', async () => {
  const rt = await runtime();
  // A 2 m block on the floor: its top is walkable but is one step above the agent's climb limit.
  const tris = [...floorTris(), ...boxAsPoints(-1, 0, -1, 1, 2, 1)];
  const { positions, indices } = mesh(tris);
  const nav = rt.buildNavMesh(positions, indices, PARAMS);
  const result = nav.findPath([-6, 0, 0], [0, 2, 0]);
  assert.equal(result.status, 'unreachable');
  assert.equal(result.complete, false);
  assert.deepEqual(result.points, []);
  nav.dispose();
});

test('a start point far from any walkable surface is reported as off-mesh', async () => {
  const rt = await runtime();
  const { positions, indices } = mesh(floorTris());
  const nav = rt.buildNavMesh(positions, indices, PARAMS);
  const result = nav.findPath([200, 0, 200], [0, 0, 0]);
  assert.equal(result.status, 'off-mesh');
  assert.equal(nav.nearestPoint([200, 0, 200]), null);
  nav.dispose();
});

test('export and load round-trip gives the same query results', async () => {
  const rt = await runtime();
  const tris = [...floorTris(), ...boxAsPoints(-0.5, 0, -6, 0.5, 2, 6)];
  const { positions, indices } = mesh(tris);
  const nav = rt.buildNavMesh(positions, indices, PARAMS);
  const before = nav.findPath([-8, 0, 0], [8, 0, 0]);
  const bytes = nav.export();
  assert.ok(bytes.byteLength > 100);
  const loaded = rt.loadNavMesh(bytes);
  const after = loaded.findPath([-8, 0, 0], [8, 0, 0]);
  assert.equal(after.status, before.status);
  assert.equal(after.points.length, before.points.length);
  for (let i = 0; i < before.points.length; i++) {
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(before.points[i][k] - after.points[i][k]) < 1e-5);
  }
  nav.dispose();
  loaded.dispose();
});

test('invalid geometry and invalid files are rejected with a reason', async () => {
  const rt = await runtime();
  const { positions } = mesh(floorTris());
  assert.throws(() => rt.buildNavMesh(positions, new Uint32Array([0, 1, 99]), PARAMS), NavError);
  assert.throws(() => rt.buildNavMesh(positions, new Uint32Array([]), PARAMS), NavError);
  assert.throws(() => rt.buildNavMesh(positions, new Uint32Array([0, 1, 2]), { ...PARAMS, cellSize: 0 }), NavError);
  assert.throws(() => rt.buildNavMesh(positions, new Uint32Array([0, 1, 2]), { ...PARAMS, cellSize: NaN }), NavError);
  assert.throws(() => rt.loadNavMesh(new Uint8Array(64)), /not a WINTER navmesh file/);
});

test('a flat-ceiling-only geometry (no walkable floor) reports no walkable area', async () => {
  const rt = await runtime();
  // Downward-facing triangles only: nothing is walkable.
  const down = [[[-5, 0, -5], [5, 0, -5], [-5, 0, 5]]];  // normal points down (-y)
  const { positions, indices } = mesh(down);
  assert.throws(() => rt.buildNavMesh(positions, indices, PARAMS), /no walkable area/);
});
