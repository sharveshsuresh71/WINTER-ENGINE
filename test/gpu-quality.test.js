// Quality selection from GPU capabilities. The inputs are capability reports (the shape detectGraphics
// returns). Detection itself runs against a real browser in gpu-quality.browser.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseQuality } from "../dist/render/gpu-capabilities.js";

const caps = (over = {}) => ({
  api: "webgl2", renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11)", vendor: "NVIDIA", software: false,
  limits: { maxTextureSize: 16384, maxSamples: 8, maxColorAttachments: 8 },
  extensions: { colorBufferFloat: true, anisotropicFiltering: true },
  webgpu: { available: false, reason: "navigator.gpu is not present in this browser" },
  missing: [],
  ...over,
});

test("a GPU without WebGL 2 is unsupported, with a message the user can act on", () => {
  const c = chooseQuality(caps({ api: "none", missing: ["WebGL is not available"] }));
  assert.equal(c.tier, null);
  assert.equal(c.fallback, "unsupported");
  assert.match(c.message, /WebGL 2 is required/);
});

test("WebGL 1 only is unsupported even when the GPU is strong, and says why", () => {
  const c = chooseQuality(caps({ api: "webgl1", missing: ["WebGL 2 is required and this browser only offers WebGL 1"] }));
  assert.equal(c.tier, null);
  assert.equal(c.fallback, "unsupported");
  assert.ok(c.reasons.some((r) => /WebGL 2/.test(r)));
});

test("a software renderer runs at the low tier and says it is software", () => {
  const c = chooseQuality(caps({ renderer: "Google SwiftShader", software: true, limits: { maxTextureSize: 8192, maxSamples: 4, maxColorAttachments: 8 } }));
  assert.equal(c.tier, "low");
  assert.equal(c.fallback, "none");
  assert.ok(c.reasons.some((r) => /software/.test(r)));
});

test("GPU class sets the tier: RTX 4080 class is ultra, RTX 3060 class is high, RTX 3050 class is medium", () => {
  assert.equal(chooseQuality(caps()).tier, "ultra");
  assert.equal(chooseQuality(caps({ renderer: "NVIDIA GeForce RTX 3060" })).tier, "high");
  assert.equal(chooseQuality(caps({ renderer: "NVIDIA GeForce RTX 3050" })).tier, "medium");
  assert.equal(chooseQuality(caps({ renderer: "NVIDIA GeForce GTX 1050" })).tier, "low");
});

test("an unrecognised GPU is low unless it has 8192-pixel textures", () => {
  assert.equal(chooseQuality(caps({ renderer: "Acme Graphics 9000", limits: { maxTextureSize: 4096, maxSamples: 4, maxColorAttachments: 8 } })).tier, "low");
  assert.equal(chooseQuality(caps({ renderer: "Acme Graphics 9000", limits: { maxTextureSize: 8192, maxSamples: 4, maxColorAttachments: 8 } })).tier, "medium");
});

test("a manual override is used, and a limit it cannot meet is reported without silently lowering it", () => {
  const c = chooseQuality(caps({ limits: { maxTextureSize: 2048, maxSamples: 4, maxColorAttachments: 8 }, renderer: "Acme" }), "ultra");
  assert.equal(c.tier, "ultra", "the override is kept");
  assert.equal(c.fallback, "limited");
  assert.ok(c.reasons.some((r) => /warning: .*ultra shadow map/.test(r)));
  assert.equal(chooseQuality(caps(), "low").tier, "low");
  assert.equal(chooseQuality(caps(), "low").fallback, "none");
});

test("a GPU with a small largest texture is low even when its name is a strong GPU, and the reason says so", () => {
  const c = chooseQuality(caps({ renderer: "NVIDIA GeForce RTX 3060", limits: { maxTextureSize: 1024, maxSamples: 4, maxColorAttachments: 8 } }));
  assert.equal(c.tier, "low");
  assert.ok(c.reasons.some((r) => /too small for higher presets/.test(r)));
});
