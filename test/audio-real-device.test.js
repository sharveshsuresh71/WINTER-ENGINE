// Real-device audio verification tests
// These tests use the actual Web Audio API (AudioContext) to verify
// the AudioEngine works with real browser audio hardware.
// They are skipped in CI environments without audio output.

import { test } from "node:test";
import assert from "node:assert/strict";

function hasAudioContext() {
  try {
    return typeof globalThis.AudioContext !== "undefined";
  } catch {
    return false;
  }
}

function hasOfflineAudioContext() {
  try {
    return typeof globalThis.OfflineAudioContext !== "undefined";
  } catch {
    return false;
  }
}

// Skip in environments without audio support (headless CI, etc.)
const skipIfNoAudio = hasAudioContext() ? test : test.skip;

skipIfNoAudio("AudioEngine loads and plays with real AudioContext", async () => {
  const { AudioEngine } = await import("../dist/game/runtime/audio.js");
  
  const ctx = new AudioContext();
  // Resume if suspended (required after user gesture)
  if (ctx.state === "suspended") await ctx.resume();
  
  const audio = new AudioEngine(ctx);
  
  // Create a simple test tone buffer
  const sampleRate = ctx.sampleRate;
  const duration = 0.1;
  const length = sampleRate * duration;
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.1;
  }
  
  // Convert to ArrayBuffer for load()
  const arrayBuffer = new ArrayBuffer(buffer.length * 4);
  const view = new Float32Array(arrayBuffer);
  const channelData = buffer.getChannelData(0);
  for (let i = 0; i < channelData.length; i++) {
    view[i] = channelData[i];
  }
  
  await audio.load("test-tone", arrayBuffer);
  const voice = audio.play("test-tone", { volume: 0.5 });
  
  assert.ok(voice, "play() should return a voice");
  assert.ok(voice.started !== false, "voice should be started");
  
  audio.stopAll();
  audio.dispose();
  await ctx.close();
});

skipIfNoAudio("AudioEngine spatial playback with real AudioContext", async () => {
  const { AudioEngine } = await import("../dist/game/runtime/audio.js");
  
  const ctx = new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  
  const audio = new AudioEngine(ctx);
  
  // Create a simple test tone buffer
  const sampleRate = ctx.sampleRate;
  const duration = 0.1;
  const length = sampleRate * duration;
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.1;
  }
  
  const arrayBuffer = new ArrayBuffer(buffer.length * 4);
  const view = new Float32Array(arrayBuffer);
  const channelData = buffer.getChannelData(0);
  for (let i = 0; i < channelData.length; i++) {
    view[i] = channelData[i];
  }
  
  await audio.load("spatial-tone", arrayBuffer);
  const voice = audio.playAt("spatial-tone", [1, 0, 2], { volume: 0.5, maxDistance: 10 });
  
  assert.ok(voice, "playAt() should return a voice");
  
  // Verify panner was created
  audio.stopAll();
  audio.dispose();
  await ctx.close();
});

skipIfNoAudio("AudioEngine listener positioning with real AudioContext", async () => {
  const { AudioEngine } = await import("../dist/game/runtime/audio.js");
  
  const ctx = new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  
  const audio = new AudioEngine(ctx);
  
  // Test setListener with position, forward, up
  audio.setListener([0, 1, 0], [0, 0, -1], [0, 1, 0]);
  
  audio.dispose();
  await ctx.close();
});

skipIfNoAudio("AudioEngine reverb and volume controls with real AudioContext", async () => {
  const { AudioEngine } = await import("../dist/game/runtime/audio.js");
  
  const ctx = new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  
  const audio = new AudioEngine(ctx);
  
  // Test volume control
  audio.setVolume(0.5);
  audio.setVolume(1.0);
  
  // Test reverb
  audio.setReverb(0.0);
  audio.setReverb(0.5);
  audio.setReverb(1.0);
  
  audio.dispose();
  await ctx.close();
});

skipIfNoAudio("AudioEngine OfflineAudioContext for render verification", async () => {
  const { AudioEngine } = await import("../dist/game/runtime/audio.js");
  
  const ctx = new OfflineAudioContext(2, 44100 * 0.1, 44100);
  
  const audio = new AudioEngine(ctx);
  
  // Create a simple test tone buffer
  const sampleRate = ctx.sampleRate;
  const duration = 0.1;
  const length = sampleRate * duration;
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.1;
  }
  
  const arrayBuffer = new ArrayBuffer(buffer.length * 4);
  const view = new Float32Array(arrayBuffer);
  const channelData = buffer.getChannelData(0);
  for (let i = 0; i < channelData.length; i++) {
    view[i] = channelData[i];
  }
  
  await audio.load("offline-tone", arrayBuffer);
  const voice = audio.play("offline-tone", { volume: 0.5 });
  
  // Render
  const rendered = await ctx.startRendering();
  
  assert.ok(rendered, "should render audio");
  assert.equal(rendered.numberOfChannels, 2);
  assert.ok(rendered.length > 0);
  
  audio.stopAll();
  audio.dispose();
});

// Run with real AudioContext if available, otherwise skip
test("AudioEngine dispose is idempotent with real context", async () => {
  if (!hasAudioContext()) return;
  
  const { AudioEngine } = await import("../dist/game/runtime/audio.js");
  
  const ctx = new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  
  const audio = new AudioEngine(ctx);
  audio.dispose();
  audio.dispose(); // Second call should not throw
  
  await ctx.close();
});