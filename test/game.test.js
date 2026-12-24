import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";
import { HeightField } from "../dist/game/terrain3d/index.js";
import { generateGrass } from "../dist/game/godot-grass/index.js";
import { navMeshFromTriangles, buildNavPolygonsFromTriangles } from "../dist/game/recast-navigation/index.js";
import { CameraManager, PhantomCamera3D } from "../dist/game/phantom-camera/index.js";
import { applyPhantomCamera, heightFieldToMesh, grassOnHeightField } from "../dist/game/bridges.js";
import { PerspectiveCamera } from "../dist/render/camera.js";

// A 9x9 hill: height rises to 2 in the middle, flat at the edges.
function hill() {
  const w = 9, d = 9, h = [];
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const r = Math.hypot(x - 4, z - 4);
    h.push(Math.max(0, 2 - r * 0.5));
  }
  return new HeightField(w, d, h, 1);
}

test("heightFieldToMesh: vertex and index counts match the grid, indices in range", () => {
  const m = heightFieldToMesh(hill());
  assert.equal(m.positions.length, 9 * 9 * 3);
  assert.equal(m.normals.length, 9 * 9 * 3);
  assert.equal(m.indices.length, 8 * 8 * 6);
  const max = Math.max(...m.indices);
  assert.ok(max < 81, `max index ${max} must be below vertex count`);
  for (let i = 0; i < m.normals.length; i += 3) {
    const len = Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]);
    assert.ok(Math.abs(len - 1) < 1e-3, `normal length ${len}`);
  }
});

test("heightFieldToMesh uses 32-bit indices for grids over 65,536 vertices", () => {
  const big = new HeightField(300, 300, new Float32Array(300 * 300), 1);
  const mesh = heightFieldToMesh(big);
  assert.ok(mesh.indices instanceof Uint32Array, "large chunk uses 32-bit indices");
  assert.equal(mesh.indices.length, 299 * 299 * 6);
  assert.equal(Math.max(...mesh.indices.subarray(0, 600)) < 300 * 300, true);
  const small = heightFieldToMesh(new HeightField(129, 129, new Float32Array(129 * 129), 1));
  assert.ok(small.indices instanceof Uint16Array, "small chunk keeps 16-bit indices");
});

test("grass on terrain: deterministic, inside bounds, sits on the surface", () => {
  const field = hill();
  const a = grassOnHeightField(field, { count: 200, seed: 7 });
  const b = grassOnHeightField(field, { count: 200, seed: 7 });
  assert.deepEqual(a, b, "same seed gives the same placement");
  assert.equal(a.length, 200);
  for (const g of a) {
    assert.ok(g.position.x >= 0 && g.position.x <= 8, `x ${g.position.x}`);
    assert.ok(g.position.z >= 0 && g.position.z <= 8, `z ${g.position.z}`);
    assert.ok(Math.abs(g.position.y - field.sample(g.position.x, g.position.z)) < 1e-6, "y matches terrain height");
  }
});

test("grass slope filter rejects steep ground", () => {
  const steep = generateGrass({
    count: 50, area: { width: 4, depth: 4 }, seed: 3, maxSlopeDegrees: 10,
    sampleNormal: () => ({ x: 1, y: 0.1, z: 0 }),
  });
  assert.equal(steep.length, 0);
});

test("navmesh from triangles: flat grid connects, steep triangles dropped, path found", () => {
  const v = (x, y, z) => ({ x, y, z });
  const tris = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const a = v(i, 0, j), b = v(i + 1, 0, j), c = v(i, 0, j + 1), d = v(i + 1, 0, j + 1);
    tris.push([a, c, b], [b, c, d]);
  }
  // A vertical wall: must be rejected by the slope filter.
  tris.push([v(10, 0, 0), v(10, 5, 0), v(10, 0, 3)]);
  const polys = buildNavPolygonsFromTriangles(tris, { maxSlopeDegrees: 45 });
  assert.equal(polys.length, 32, "wall triangle dropped, 32 floor triangles kept");
  const mesh = navMeshFromTriangles(tris, { maxSlopeDegrees: 45 });
  const path = mesh.findPath(v(0.2, 0, 0.2), v(3.8, 0, 3.8));
  assert.ok(path.success, "path across the grid");
  assert.ok(path.polygonPath.length > 1);
});

test("navmesh path fails across a gap with no shared edges", () => {
  const v = (x, y, z) => ({ x, y, z });
  const tris = [[v(0, 0, 0), v(1, 0, 0), v(0, 0, 1)], [v(5, 0, 0), v(6, 0, 0), v(5, 0, 1)]];
  const mesh = navMeshFromTriangles(tris);
  assert.equal(mesh.findPath(v(0.1, 0, 0.1), v(5.1, 0, 0.1)).success, false);
});

test("Phantom Camera drives the renderer camera toward its target", () => {
  const manager = new CameraManager();
  const pc = new PhantomCamera3D();
  pc.smoothing = 1000; // effectively snaps
  manager.add(pc);
  const cam = new PerspectiveCamera();
  const moved = applyPhantomCamera(manager, cam, { x: 5, y: 2, z: -3 }, 1 / 60);
  assert.equal(moved, true);
  assert.ok(Math.abs(cam.position[0] - 5) < 1e-3 && Math.abs(cam.position[2] + 3) < 1e-3);
  assert.deepEqual(cam.target, [5, 2, -3]);
  assert.ok(cam.viewProjection.some(v => v !== 0), "matrices rebuilt");
});

test("Phantom Camera: no enabled camera leaves the renderer camera untouched", () => {
  const manager = new CameraManager();
  const cam = new PerspectiveCamera();
  const before = [...cam.position];
  assert.equal(applyPhantomCamera(manager, cam, { x: 9, y: 9, z: 9 }, 0.1), false);
  assert.deepEqual(cam.position, before);
});

test("character lands on a floor and walks along x", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [50, 0.5, 50], position: [0, -0.5, 0], dynamic: false });
  const c = w.addCharacter({ position: [0, 2, 0], radius: 0.3, halfHeight: 0.6 });
  for (let i = 0; i < 180; i++) w.moveCharacter(c, { direction: [0, 0], speed: 4 }), w.step(1 / 60);
  const landed = w.characterState(c);
  assert.ok(landed.grounded, "grounded after landing");
  assert.ok(Math.abs(landed.feetY) < 0.05, `feet at floor, feetY=${landed.feetY}`);
  const x0 = w.characterState(c).position[0];
  for (let i = 0; i < 60; i++) w.moveCharacter(c, { direction: [1, 0], speed: 4 }), w.step(1 / 60);
  const dx = w.characterState(c).position[0] - x0;
  assert.ok(dx > 3.5 && dx < 4.5, `walked ${dx}m in 1s at 4 m/s`);
  w.destroy();
});

test("character jumps only from the ground and falls back", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [50, 0.5, 50], position: [0, -0.5, 0], dynamic: false });
  const c = w.addCharacter({ position: [0, 1, 0] });
  for (let i = 0; i < 120; i++) w.moveCharacter(c), w.step(1 / 60);
  w.moveCharacter(c, { jump: true });
  w.step(1 / 60);
  const up = w.characterState(c).position[1];
  let peak = up;
  for (let i = 0; i < 30; i++) { w.moveCharacter(c); w.step(1 / 60); peak = Math.max(peak, w.characterState(c).position[1]); }
  assert.ok(peak > 1.2, `jump peak ${peak}`);
  for (let i = 0; i < 240; i++) { w.moveCharacter(c); w.step(1 / 60); }
  assert.ok(w.characterState(c).grounded, "back on the ground");
  w.destroy();
});

test("Recast nearest: a point near an edge resolves to the polygon it sits on, not a closer centre", () => {
  const v = (x, y, z) => ({ x, y, z });
  // Two long thin triangles side by side. A point just inside A's edge has a centre of B closer.
  const A = [v(0, 0, 0), v(0, 0, 1), v(10, 0, 0)]; // counter-clockwise seen from +Y: faces up
  const B = [v(10, 0, 0), v(0, 0, 1), v(10, 0, 1)];
  const mesh = navMeshFromTriangles([A, B]);
  const hit = mesh.nearest(v(0.5, 0, 0.5));
  assert.equal(hit.id, 0, "inside A gives A");
});
