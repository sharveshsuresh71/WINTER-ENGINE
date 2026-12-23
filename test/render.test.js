// Render logic that runs without a GPU: matrices, frustum planes, culling, geometry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { perspective, lookAt, multiply, transformPoint, modelMatrix, identity } from "../dist/render/math.js";
import { PerspectiveCamera, aabbInFrustum } from "../dist/render/camera.js";
import { boxGeometry, planeGeometry } from "../dist/render/geometry.js";

const near = (a, b, eps = 1e-5) => Math.abs(a - b) < eps;

test("lookAt puts the target straight ahead at -Z in view space", () => {
  const view = lookAt([0, 0, 5], [0, 0, 0], [0, 1, 0]);
  const p = transformPoint(view, [0, 0, 0]);
  assert.ok(near(p[0], 0) && near(p[1], 0) && near(p[2], -5), `got ${p}`);
});

test("perspective maps the near plane to NDC z=-1 and far to +1", () => {
  const proj = perspective(Math.PI / 3, 1, 1, 100);
  assert.ok(near(transformPoint(proj, [0, 0, -1])[2], -1, 1e-4));
  assert.ok(near(transformPoint(proj, [0, 0, -100])[2], 1, 1e-3));
});

test("multiply composes transforms in the right order", () => {
  const t = modelMatrix([2, 0, 0], 0, 1);
  const s = modelMatrix([0, 0, 0], 0, 3);
  const p = transformPoint(multiply(t, s), [1, 0, 0]); // scale first, then translate
  assert.ok(near(p[0], 5), `got ${p}`);
});

test("camera frustum keeps a point in front and rejects one behind", () => {
  const cam = new PerspectiveCamera();
  cam.position = [0, 0, 5]; cam.target = [0, 0, 0]; cam.aspect = 1;
  cam.update();
  assert.ok(aabbInFrustum(cam.planes, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]), "origin should be visible");
  assert.ok(!aabbInFrustum(cam.planes, [-0.5, -0.5, 10], [0.5, 0.5, 11]), "box behind camera should be culled");
  assert.ok(!aabbInFrustum(cam.planes, [-0.5, -0.5, -300], [0.5, 0.5, -299]), "box past far plane should be culled");
  assert.ok(!aabbInFrustum(cam.planes, [50, -0.5, -1], [51, 0.5, 1]), "box far off to the side should be culled");
});

test("box geometry has 24 vertices, 36 indices and correct bounds", () => {
  const g = boxGeometry(2, 4, 6);
  assert.equal(g.positions.length / 3, 24);
  assert.equal(g.indices.length, 36);
  const xs = [...g.positions].filter((_, i) => i % 3 === 0);
  assert.equal(Math.max(...xs), 1);
});

test("plane geometry faces +Y", () => {
  const g = planeGeometry(10);
  assert.deepEqual([...g.normals.slice(0, 3)], [0, 1, 0]);
});

test("identity leaves points unchanged", () => {
  assert.deepEqual(transformPoint(identity(), [1, 2, 3]), [1, 2, 3]);
});
