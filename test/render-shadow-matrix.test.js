// Light view-projection for the directional shadow pass. Pure math, no GPU.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lightViewProjection } from "../dist/render/demo.js";

const project = (m, p) => {
  const out = [0, 0, 0, 0];
  for (let r = 0; r < 4; r++) out[r] = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r] * p[3];
  return [out[0] / out[3], out[1] / out[3], out[2] / out[3]];
};

for (const [name, dir] of [["angled", [0.4, -1, 0.3]], ["straight down", [0, -1, 0]], ["almost straight down", [1e-4, -1, 0]]]) {
  test(`${name} light: the shadow box maps its centre to the middle and its edges to the clip edges`, () => {
    const m = lightViewProjection(dir, [0, 0, 0], 60);
    assert.ok(m.every(Number.isFinite), "all matrix entries are finite");
    const c = project(m, [0, 0, 0, 1]);
    assert.ok(Math.abs(c[0]) < 1e-6 && Math.abs(c[1]) < 1e-6, `centre maps to the middle (${c[0].toFixed(4)}, ${c[1].toFixed(4)})`);
    // Scale must be non-zero: a degenerate matrix would map every point to the same place.
    const e = project(m, [60, 0, 0, 1]);
    const f = project(m, [0, 0, 60, 1]);
    assert.ok(Math.hypot(e[0], e[1]) > 0.5 || Math.hypot(f[0], f[1]) > 0.5, "box edges spread across clip space");
  });
}
