// Quality switching: shadow maps are released once, history stays bounded, and a failed switch keeps
// a usable shadow map. A fake GL context counts created and disposed maps; no GPU is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyQuality } from "../dist/render/quality-apply.js";
import { QualityController } from "../dist/render/gpu-capabilities.js";
import { PRESETS } from "../dist/render/quality.js";

// Any GL call returns a harmless object; the shadow map only needs its constructor and dispose.
function fakeRenderer(opts = {}) {
  const noop = () => ({});
  const FRAMEBUFFER_COMPLETE = 36053;
  const gl = new Proxy({}, { get: (t, k) => {
    if (k === "FRAMEBUFFER_COMPLETE") return FRAMEBUFFER_COMPLETE;
    if (k === "checkFramebufferStatus") return () => FRAMEBUFFER_COMPLETE;
    if (typeof k === "string" && /^[A-Z0-9_]+$/.test(k)) return 0;   // other GL constants
    return k in t ? t[k] : noop;
  } });
  return {
    gl: opts.failOnGl ? new Proxy({}, { get() { throw new Error("gl lost"); } }) : gl,
    setRenderScale() {}, setPostProcess() {}, setShadowMap() {},
  };
}

test("switching tiers many times keeps the history bounded but still counts every change", () => {
  const c = new QualityController(fakeRenderer(), "low");
  const tiers = ["low", "medium", "high", "ultra"];
  for (let i = 0; i < 400; i++) c.set(tiers[(i * 3 + 1) % 4] === c.tier ? tiers[(i + 2) % 4] : tiers[(i * 3 + 1) % 4]);
  assert.ok(c.history().length <= QualityController.HISTORY_LIMIT, `history bounded (${c.history().length})`);
  assert.ok(c.changeCount() > QualityController.HISTORY_LIMIT, "total count keeps growing");
});

test("a shadow map of the same size is reused, not recreated, on a tier switch", () => {
  const r = fakeRenderer();
  const first = applyQuality(r, PRESETS.medium);
  const second = applyQuality(r, PRESETS.medium, first);
  assert.equal(second.shadowMap, first.shadowMap, "same map object reused");
});

test("a size change releases the old map once and holds the new one", () => {
  const r = fakeRenderer();
  const med = applyQuality(r, PRESETS.medium);
  let disposed = 0;
  const origDispose = med.shadowMap.dispose.bind(med.shadowMap);
  med.shadowMap.dispose = () => { disposed++; origDispose(); };
  const high = applyQuality(r, PRESETS.high, med);
  assert.equal(disposed, 1, "old map disposed exactly once");
  assert.notEqual(high.shadowMap, med.shadowMap);
  assert.equal(high.shadowMap.size, PRESETS.high.shadowMapSize);
});

test("a failed shadow map creation keeps the previous map valid and undisposed", () => {
  const good = fakeRenderer();
  const med = applyQuality(good, PRESETS.medium);
  let disposed = 0;
  med.shadowMap.dispose = () => { disposed++; };
  const broken = { ...good, gl: new Proxy({}, { get() { throw new Error("gl lost"); } }) };
  assert.throws(() => applyQuality(broken, PRESETS.high, med), /gl lost/);
  assert.equal(disposed, 0, "previous map was not released before the new one was created");
});
