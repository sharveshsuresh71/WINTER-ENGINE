// Phase 3: LOD switching uses the preset distances, and the GPU classifier caps RTX 3050 at medium.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lodIndex } from "../dist/game/runtime/lod.js";
import { lodThresholds } from "../dist/render/quality-apply.js";
import { PRESETS, resolvePreset } from "../dist/render/quality.js";

test("lodIndex switches at the thresholds from the preset", () => {
  const t = lodThresholds(PRESETS.medium.lodDistance, 3); // [100, 200]
  assert.deepEqual(t, [100, 200]);
  assert.equal(lodIndex(t, 0), 0);
  assert.equal(lodIndex(t, 99.9), 0);
  assert.equal(lodIndex(t, 100), 1);
  assert.equal(lodIndex(t, 199), 1);
  assert.equal(lodIndex(t, 200), 2);
  assert.equal(lodIndex(t, 5000), 2);
});

test("lodIndex with no thresholds always returns the finest level", () => {
  assert.equal(lodIndex([], 1e9), 0);
  assert.throws(() => lodIndex([10], -1), RangeError);
});

test("a lower preset switches to coarser meshes sooner", () => {
  const low = lodThresholds(PRESETS.low.lodDistance, 3);
  const ultra = lodThresholds(PRESETS.ultra.lodDistance, 3);
  assert.equal(lodIndex(low, 150), 2);
  assert.equal(lodIndex(ultra, 150), 0);
});

test("RTX 3050 resolves to the medium preset with a reason", () => {
  const r = resolvePreset({ renderer: "NVIDIA GeForce RTX 3050 6GB/PCIe/SSE2", maxTextureSize: 16384 });
  assert.equal(r.preset.tier, "medium");
  assert.match(r.reason, /3050/);
});
