// WebGPU adapter identification. Uses a fake navigator.gpu through detectGraphics' injection point;
// no browser or GPU is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectGraphics } from "../dist/render/gpu-capabilities.js";

const noWebGl = () => null;
const fakeGpu = (adapter) => ({ requestAdapter: async () => adapter });

test("a hardware WebGPU adapter reports its vendor and is not flagged as software", async () => {
  const caps = await detectGraphics({
    createCanvas: noWebGl,
    gpu: fakeGpu({ features: new Set(["texture-compression-bc"]), limits: { maxTextureDimension2D: 16384 },
      isFallbackAdapter: false, info: { vendor: "nvidia", architecture: "ampere", description: "RTX 3050" } }),
  });
  assert.equal(caps.webgpu.available, true);
  assert.equal(caps.webgpu.software, false);
  assert.equal(caps.webgpu.adapter.vendor, "nvidia");
  assert.equal(caps.webgpu.adapter.description, "RTX 3050");
});

test("a fallback WebGPU adapter is flagged as software", async () => {
  const caps = await detectGraphics({
    createCanvas: noWebGl,
    gpu: fakeGpu({ features: new Set(), limits: { maxTextureDimension2D: 8192 },
      isFallbackAdapter: true, info: { vendor: "google", description: "SwiftShader Device" } }),
  });
  assert.equal(caps.webgpu.software, true);
  assert.equal(caps.webgpu.adapter.isFallbackAdapter, true);
});

test("an adapter with no info object still reports, with empty identity fields", async () => {
  const caps = await detectGraphics({
    createCanvas: noWebGl,
    gpu: fakeGpu({ features: new Set(), limits: { maxTextureDimension2D: 8192 } }),
  });
  assert.equal(caps.webgpu.available, true);
  assert.equal(caps.webgpu.adapter.vendor, "");
  assert.equal(caps.webgpu.software, false);
});

test("no navigator.gpu reports WebGPU unavailable with a reason", async () => {
  const caps = await detectGraphics({ createCanvas: noWebGl, gpu: null });
  assert.equal(caps.webgpu.available, false);
  assert.match(caps.webgpu.reason, /navigator.gpu is not present/);
});
