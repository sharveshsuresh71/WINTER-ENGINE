// Phase 2 tests: noise, Poisson-disk, steering, BVH raycast, quality presets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PerlinNoise2D, mulberry32 } from "../dist/game/world/noise.js";
import { poissonDisk2D } from "../dist/game/world/poisson.js";
import { seek, flee, arrive, pursue, evade, avoidCircles, truncate } from "../dist/game/ai/steering.js";
import { TriangleBVH } from "../dist/physics/bvh.js";
import { classifyGpu, resolvePreset, PRESETS } from "../dist/render/quality.js";

test("noise is deterministic per seed and bounded", () => {
  const a = new PerlinNoise2D(42), b = new PerlinNoise2D(42), c = new PerlinNoise2D(7);
  let differs = false;
  for (let i = 0; i < 500; i++) {
    const x = i * 0.37, y = i * 0.11;
    assert.equal(a.noise(x, y), b.noise(x, y));
    if (a.noise(x, y) !== c.noise(x, y)) differs = true;
    assert.ok(Math.abs(a.fbm(x, y)) <= 1.2);
  }
  assert.ok(differs, "different seeds should differ");
});

test("noise is continuous (small step, small change)", () => {
  const n = new PerlinNoise2D(3);
  let maxJump = 0;
  for (let i = 0; i < 1000; i++) {
    const x = i * 0.01;
    maxJump = Math.max(maxJump, Math.abs(n.noise(x + 0.001, 0.5) - n.noise(x, 0.5)));
  }
  assert.ok(maxJump < 0.05, `max jump ${maxJump}`);
});

test("mulberry32 is reproducible", () => {
  const r1 = mulberry32(9), r2 = mulberry32(9);
  for (let i = 0; i < 10; i++) assert.equal(r1(), r2());
});

test("poisson-disk points respect minimum radius and stay in bounds", () => {
  const W = 100, H = 80, R = 6;
  const pts = poissonDisk2D(W, H, R, 11);
  assert.ok(pts.length > 20, `only ${pts.length} points`);
  for (const [x, y] of pts) assert.ok(x >= 0 && x < W && y >= 0 && y < H);
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
      assert.ok(d >= R - 1e-9, `pair too close: ${d}`);
    }
  }
  assert.deepEqual(poissonDisk2D(W, H, R, 11), pts, "same seed gives same points");
});

test("steering: seek, flee, arrive, pursue, evade point the right way", () => {
  const p = { x: 0, y: 0 };
  const s = seek(p, { x: 10, y: 0 }, 5);
  assert.ok(Math.abs(s.x - 5) < 1e-9 && Math.abs(s.y) < 1e-9);
  const f = flee(p, { x: 10, y: 0 }, 5);
  assert.ok(Math.abs(f.x + 5) < 1e-9);
  const near = arrive(p, { x: 1, y: 0 }, 5, 10);
  assert.ok(Math.hypot(near.x, near.y) < 5, "arrive should slow inside slow radius");
  assert.deepEqual(arrive(p, p, 5, 10), { x: 0, y: 0 });
  const pu = pursue(p, { x: 10, y: 0 }, { x: 0, y: 10 }, 5);
  assert.ok(pu.y > 0, "pursuit should lead the moving target");
  const ev = evade(p, { x: 10, y: 0 }, { x: 0, y: 0 }, 5);
  assert.ok(ev.x < 0);
  assert.ok(Math.hypot(...Object.values(truncate({ x: 30, y: 40 }, 5))) <= 5 + 1e-9);
});

test("obstacle avoidance steers sideways when an obstacle is ahead, not when clear", () => {
  const vel = { x: 4, y: 0 };
  const clear = avoidCircles({ x: 0, y: 0 }, vel, [{ x: 0, y: 10, r: 1 }], 8, 0.5);
  assert.deepEqual(clear, { x: 0, y: 0 });
  const blocked = avoidCircles({ x: 0, y: 0 }, vel, [{ x: 5, y: 0.5, r: 1 }], 8, 0.5);
  assert.ok(Math.abs(blocked.x) < 1e-9 && Math.abs(blocked.y) > 0, "should steer perpendicular");
});

test("BVH closest hit matches brute force on random triangles", () => {
  const rnd = mulberry32(5);
  const triCount = 300;
  const positions = new Float32Array(triCount * 9);
  for (let i = 0; i < positions.length; i++) positions[i] = rnd() * 20 - 10;
  const indices = new Uint32Array(triCount * 3);
  for (let i = 0; i < triCount * 3; i++) indices[i] = i;
  const bvh = new TriangleBVH(positions, indices, 4);
  assert.ok(bvh.nodeCount > 1);

  const brute = (o, d) => {
    let best = null;
    for (let t = 0; t < triCount; t++) {
      const v = (k) => indices[t * 3 + k] * 3;
      const a = v(0), b = v(1), c = v(2);
      const e1 = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
      const e2 = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
      const cr = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
      const dt = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
      const h = cr(d, e2), det = dt(e1, h);
      if (Math.abs(det) < 1e-12) continue;
      const f = 1 / det, s = [0, 1, 2].map((k) => o[k] - positions[a + k]);
      const u = f * dt(s, h); if (u < 0 || u > 1) continue;
      const q = cr(s, e1), vv = f * dt(d, q); if (vv < 0 || u + vv > 1) continue;
      const tt = f * dt(e2, q);
      if (tt >= 0 && (best === null || tt < best.t)) best = { t: tt, triangle: t };
    }
    return best;
  };

  let hits = 0;
  for (let i = 0; i < 200; i++) {
    const o = [rnd() * 30 - 15, rnd() * 30 - 15, rnd() * 30 - 15];
    const d = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
    const got = bvh.raycast(o[0], o[1], o[2], d[0], d[1], d[2]);
    const want = brute(o, d);
    if (want) hits++;
    if (want === null) assert.equal(got, null);
    else {
      assert.ok(got, "BVH missed a hit brute force found");
      assert.ok(Math.abs(got.t - want.t) < 1e-6, `t mismatch ${got.t} vs ${want.t}`);
    }
  }
  assert.ok(hits > 10, "test should exercise real hits");
});

test("BVH rejects malformed index buffers", () => {
  assert.throws(() => new TriangleBVH(new Float32Array(9), new Uint32Array([0, 1])), /multiple of 3/);
});

test("quality classification and presets", () => {
  assert.equal(classifyGpu({ renderer: "Google SwiftShader", maxTextureSize: 16384 }).tier, "low");
  assert.equal(classifyGpu({ renderer: "NVIDIA GeForce RTX 3050 6GB", maxTextureSize: 16384 }).tier, "medium");
  assert.equal(classifyGpu({ renderer: "NVIDIA GeForce RTX 3060", maxTextureSize: 16384 }).tier, "high");
  assert.equal(classifyGpu({ renderer: "NVIDIA GeForce RTX 4080", maxTextureSize: 16384 }).tier, "ultra");
  assert.equal(classifyGpu({ renderer: "Intel UHD 620", maxTextureSize: 16384 }).tier, "medium");
  const { preset, reason } = resolvePreset({ renderer: "RTX 3050", maxTextureSize: 16384 }, "ultra");
  assert.equal(preset, PRESETS.ultra);
  assert.match(reason, /override/);
  assert.ok(PRESETS.low.shadowMapSize === 0 && PRESETS.high.shadows);
});
