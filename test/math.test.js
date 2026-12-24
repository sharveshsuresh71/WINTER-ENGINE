// The engine's math.ts runs on gl-matrix. These tests compare it with the original hand-written
// functions (kept here as the reference) on random inputs, so the swap cannot change results.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../dist/render/math.js";

let seed = 42;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const vec = () => [rnd() * 20 - 10, rnd() * 20 - 10, rnd() * 20 - 10];
function near(actual, expected, eps = 1e-4) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= eps * Math.max(1, Math.abs(expected[i])),
      `index ${i}: ${actual[i]} vs ${expected[i]}`);
  }
}

// --- reference implementations: the original engine code, unchanged ---
const refMultiply = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const refPerspective = (fovy, aspect, n, f) => { const k = 1 / Math.tan(fovy / 2); const o = new Float32Array(16); o[0] = k / aspect; o[5] = k; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f); return o; };
const refNormalize = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const refModel = (p, rot, s) => { const c = Math.cos(rot) * s, sn = Math.sin(rot) * s; const o = new Float32Array(16); o[0] = c; o[2] = -sn; o[5] = s; o[8] = sn; o[10] = c; o[12] = p[0]; o[13] = p[1]; o[14] = p[2]; o[15] = 1; return o; };
const refTransform = (m, p) => { const x = m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12], y = m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13], z = m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14], w = m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15]; return [x / w, y / w, z / w]; };
const refLookAt = (eye, target, up) => {
  const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const z = refNormalize(sub(eye, target)), x = refNormalize(cross(up, z)), y = cross(z, x);
  const o = new Float32Array(16);
  o[0]=x[0]; o[1]=y[0]; o[2]=z[0]; o[4]=x[1]; o[5]=y[1]; o[6]=z[1]; o[8]=x[2]; o[9]=y[2]; o[10]=z[2];
  o[12]=-dot(x, eye); o[13]=-dot(y, eye); o[14]=-dot(z, eye); o[15]=1; return o;
};

test("identity is the 4x4 identity", () => {
  near(M.identity(), refMultiply(new Float32Array(16).fill(0).map((_, i) => (i % 5 === 0 ? 1 : 0)), new Float32Array(16).fill(0).map((_, i) => (i % 5 === 0 ? 1 : 0))));
  assert.equal(M.identity()[0], 1); assert.equal(M.identity()[5], 1); assert.equal(M.identity()[15], 1); assert.equal(M.identity()[1], 0);
});

test("multiply matches the original column-major product", () => {
  for (let i = 0; i < 50; i++) {
    const a = refPerspective(0.5 + rnd(), 1.5, 0.1, 100);
    const b = refModel(vec(), rnd() * 6, 1 + rnd());
    near(M.multiply(a, b), refMultiply(a, b));
  }
});

test("perspective matches the original projection", () => {
  for (let i = 0; i < 30; i++) {
    const fovy = 0.3 + rnd(), aspect = 0.5 + rnd() * 2, n = 0.05 + rnd(), f = 50 + rnd() * 500;
    near(M.perspective(fovy, aspect, n, f), refPerspective(fovy, aspect, n, f));
  }
});

test("normalize matches the original, and leaves a zero vector at zero", () => {
  for (let i = 0; i < 50; i++) { const v = vec(); near(M.normalize(v), refNormalize(v)); }
  assert.deepEqual(M.normalize([0, 0, 0]), refNormalize([0, 0, 0]));
});

test("lookAt matches the original view matrix", () => {
  for (let i = 0; i < 30; i++) {
    const eye = vec(), target = vec(), up = [0, 1, 0];
    near(M.lookAt(eye, target, up), refLookAt(eye, target, up), 1e-3);
  }
});

test("modelMatrix matches the original translation, Y rotation and scale", () => {
  for (let i = 0; i < 30; i++) {
    const p = vec(), rot = rnd() * 6.28, s = 0.2 + rnd() * 3;
    near(M.modelMatrix(p, rot, s), refModel(p, rot, s));
  }
});

test("transformPoint matches the original point transform", () => {
  for (let i = 0; i < 50; i++) {
    const m = refModel(vec(), rnd() * 6, 1 + rnd());
    const p = vec();
    near(M.transformPoint(m, p), refTransform(m, p));
  }
});
