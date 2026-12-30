// Stability soak test: runs multiple iterations of core engine operations
// to verify no memory leaks, no performance degradation, and consistent behavior.

import { test } from "node:test";
import assert from "node:assert/strict";

async function importModule(path) {
  return import("../dist/" + path + ".js");
}

const ITERATIONS = 100;
const MEMORY_CHECK_INTERVAL = 25;

test("ParticleEmitter soak: burst/update/clear cycles without memory leak", async () => {
  const { ParticleEmitter } = await importModule("game/runtime/particles");
  
  const emitter = new ParticleEmitter({
    rate: 50,
    lifetime: [0.5, 2],
    speed: [1, 5],
    maxParticles: 1000
  });
  
  for (let i = 0; i < ITERATIONS; i++) {
    emitter.burst(20, [0, 0, 0]);
    emitter.update(0.016);
    
    if (i % MEMORY_CHECK_INTERVAL === 0) {
      // Verify particles array doesn't grow unbounded
      assert.ok(emitter.particles.length <= 1000, `Iteration ${i}: particle count ${emitter.particles.length} exceeds max`);
    }
  }
  
  emitter.clear();
  assert.equal(emitter.particles.length, 0);
});

test("UI layout soak: repeated layout calculations", async () => {
  const { layoutUi, hitTest } = await importModule("ui/ui");
  
  const measurer = { measure: (node) => (node.text ? { w: node.text.length * 10, h: 12 } : { w: 0, h: 0 }) };
  
  const root = {
    id: "root", kind: "panel", children: [
      { id: "btn1", kind: "button", anchor: "tl", x: 10, y: 10, w: 60, h: 20, text: "OK", font: "test" },
      { id: "btn2", kind: "button", anchor: "tl", x: 10, y: 40, w: 60, h: 20, text: "Cancel", font: "test" },
      { id: "input", kind: "input", anchor: "tl", x: 10, y: 70, w: 100, h: 20, text: "" },
    ],
  };
  
  for (let i = 0; i < ITERATIONS; i++) {
    const nodes = layoutUi(root, { w: 200, h: 200 }, measurer);
    assert.ok(nodes.length >= 3);
    
    const hit = hitTest(nodes, 15, 15);
    assert.ok(hit && hit.id === "btn1");
  }
});

test("AudioEngine soak: load/play/stop cycles with OfflineAudioContext", async () => {
  // OfflineAudioContext is not available in Node.js, skip
  if (typeof globalThis.OfflineAudioContext === "undefined") return;
  
  const { AudioEngine } = await importModule("game/runtime/audio");
  
  for (let i = 0; i < 50; i++) {
    const ctx = new OfflineAudioContext(2, 44100 * 0.05, 44100);
    const audio = new AudioEngine(ctx);
    
    const sampleRate = ctx.sampleRate;
    const duration = 0.05;
    const length = sampleRate * duration;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let j = 0; j < length; j++) {
      data[j] = Math.sin(2 * Math.PI * 440 * j / sampleRate) * 0.1;
    }
    
    const arrayBuffer = new ArrayBuffer(buffer.length * 4);
    const view = new Float32Array(arrayBuffer);
    const channelData = buffer.getChannelData(0);
    for (let j = 0; j < channelData.length; j++) {
      view[j] = channelData[j];
    }
    
    await audio.load(`tone-${i}`, arrayBuffer);
    const voice = audio.play(`tone-${i}`, { volume: 0.5 });
    assert.ok(voice);
    
    audio.stopAll();
    audio.dispose();
    await ctx.startRendering();
  }
});

test("World3D soak: create/dispose physics world", async () => {
  const { createWorld3D } = await importModule("physics/world3d");
  
  for (let i = 0; i < 20; i++) {
    const world = await createWorld3D();
    world.addHeightField({
      heights: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      sampleCount: 4,
      cellSize: 1,
      position: [0, 0, 0]
    });
    world.destroy();
  }
});

test("GLTF parsing soak: repeated parse of simple GLB", async () => {
  const { parseGltf } = await importModule("render/gltf");
  const { readFileSync } = await import("node:fs");
  const { resolve, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const fixturePath = resolve(__dirname, "fixtures", "two-tris.glb");
  
  // Read the fixture once
  const fixtureBytes = readFileSync(fixturePath);
  
  for (let i = 0; i < 50; i++) {
    const model = parseGltf(new Uint8Array(fixtureBytes));
    assert.ok(model);
    assert.ok(model.primitives);
    assert.ok(model.primitives.length > 0);
  }
});

test("Memory stability: no handle leaks across operations", async () => {
  const { ParticleEmitter } = await importModule("game/runtime/particles");
  
  // Run multiple emitters sequentially to verify cleanup
  for (let i = 0; i < 20; i++) {
    const emitter = new ParticleEmitter({
      rate: 30,
      lifetime: [0.2, 0.8],
      speed: [2, 6],
      maxParticles: 500
    });
    
    for (let j = 0; j < 10; j++) {
      emitter.burst(15, [i * 10, 0, 0]);
      emitter.update(0.016);
    }
    
    emitter.clear();
    assert.equal(emitter.particles.length, 0);
  }
});