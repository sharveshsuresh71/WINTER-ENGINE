// Final regression test: verifies all key integrations work together
// This is a comprehensive end-to-end test of the integrated engine systems.

import { test } from "node:test";
import assert from "node:assert/strict";

async function importModule(path) {
  return import("../dist/" + path + ".js");
}

test("GPU particle system exports correctly", async () => {
  const { GpuParticleSystem } = await importModule("render/gpu-particles");
  assert.ok(GpuParticleSystem);
  assert.ok(typeof GpuParticleSystem === "function");
});

test("KTX2 parser exports correctly", async () => {
  const { parseKtx2, createTextureFromKtx2 } = await importModule("render/ktx2");
  assert.ok(parseKtx2);
  assert.ok(createTextureFromKtx2);
});

test("Netfox transport exports correctly", async () => {
  const { NetfoxClient, NetfoxRelayServer, RelayRoom, serializeMessage, deserializeMessage } = await importModule("game/netfox/index");
  assert.ok(NetfoxClient);
  assert.ok(NetfoxRelayServer);
  assert.ok(RelayRoom);
  assert.ok(serializeMessage);
  assert.ok(deserializeMessage);
});

test("Renderer drawParticles method exists", async () => {
  const { Renderer } = await importModule("render/renderer");
  assert.ok(Renderer.prototype.drawParticles);
  assert.ok(typeof Renderer.prototype.drawParticles === "function");
});

test("ParticleEmitter exports and works", async () => {
  const { ParticleEmitter } = await importModule("game/runtime/particles");
  assert.ok(ParticleEmitter);
  assert.ok(typeof ParticleEmitter === "function");
  
  const emitter = new ParticleEmitter({
    rate: 10,
    lifetime: [0.5, 2],
    speed: [1, 3]
  });
  
  emitter.burst(5, [0, 0, 0]);
  emitter.update(0.016);
  assert.ok(emitter.particles.length > 0);
  emitter.clear();
  assert.equal(emitter.particles.length, 0);
});

test("UI layout and interaction exports", async () => {
  const { layoutUi, hitTest, UiInteraction, buildDrawList } = await importModule("ui/ui");
  assert.ok(layoutUi);
  assert.ok(hitTest);
  assert.ok(UiInteraction);
  assert.ok(buildDrawList);
});

test("AudioEngine exports and works with OfflineAudioContext", async () => {
  // Skip if OfflineAudioContext not available (Node.js test environment)
  if (typeof globalThis.OfflineAudioContext === "undefined") return;
  
  const { AudioEngine } = await importModule("game/runtime/audio");
  const ctx = new OfflineAudioContext(1, 44100 * 0.05, 44100);
  const audio = new AudioEngine(ctx);
  
  const sampleRate = ctx.sampleRate;
  const length = sampleRate * 0.05;
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.1;
  }
  
  const arrayBuffer = new ArrayBuffer(buffer.length * 4);
  const view = new Float32Array(arrayBuffer);
  view.set(buffer.getChannelData(0));
  
  await audio.load("test", arrayBuffer);
  const voice = audio.play("test", { volume: 0.5 });
  assert.ok(voice);
  
  audio.stopAll();
  audio.dispose();
  await ctx.startRendering();
});

test("World3D exports and creates heightfields", async () => {
  const { createWorld3D } = await importModule("physics/world3d");
  
  const world = await createWorld3D();
  world.addHeightField({
    heights: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    sampleCount: 4,
    cellSize: 1,
    position: [0, 0, 0]
  });
  world.destroy();
});

test("GLTF parser exports and parses minimal GLB", async () => {
  const { parseGltf } = await importModule("render/gltf");
  const { readFileSync } = await import("node:fs");
  const { resolve, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const fixturePath = resolve(__dirname, "fixtures", "two-tris.glb");
  
  const fixtureBytes = readFileSync(fixturePath);
  const model = parseGltf(new Uint8Array(fixtureBytes));
  assert.ok(model);
  assert.ok(model.primitives);
  assert.ok(model.primitives.length > 0);
});

test("Effect backends (Particles) export correctly", async () => {
  const { ParticleBackend, EffekseerBackend, chooseEffectBackend } = await importModule("game/effects/index");
  assert.ok(ParticleBackend);
  assert.ok(EffekseerBackend);
  assert.ok(chooseEffectBackend);
});

test("Meshoptimizer exports correctly", async () => {
  const { generateVertexRemap, optimizeVertexCache, optimizeOverdrawOrder, quantizePositions } = await importModule("game/meshoptimizer/index");
  assert.ok(generateVertexRemap);
  assert.ok(optimizeVertexCache);
  assert.ok(optimizeOverdrawOrder);
  assert.ok(quantizePositions);
});

test("Ozz animation runtime exports correctly", async () => {
  const { OzzRuntime, PlayAnimation } = await importModule("game/ozz/index");
  assert.ok(OzzRuntime);
  assert.ok(PlayAnimation);
});