// Profiler helpers: memory use, slow-frame detection and the text overlay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Profiler, memoryUsage, slowFrames, formatOverlay } from "../dist/engine/profiler.js";

test("memoryUsage reports heap bytes in this Node process", () => {
  const m = memoryUsage();
  assert.ok(m && m.heapUsed > 0 && m.heapTotal >= m.heapUsed);
});

test("slowFrames returns only frames over the threshold", () => {
  const p = new Profiler();
  // Build samples directly so durations are exact.
  p.samples.push({ name: "frame", start: 0, end: 5, duration: 5, frame: 1 });
  p.samples.push({ name: "frame", start: 5, end: 40, duration: 35, frame: 2 });
  p.samples.push({ name: "frame", start: 40, end: 46, duration: 6, frame: 3 });
  const slow = slowFrames(p, 16.7);
  assert.equal(slow.length, 1);
  assert.equal(slow[0].frame, 2);
});

test("the overlay lists frame times, the costliest operations and heap use", () => {
  const p = new Profiler();
  p.samples.push({ name: "frame", start: 0, end: 10, duration: 10, frame: 1 });
  p.samples.push({ name: "physics", start: 0, end: 6, duration: 6, frame: 1 });
  p.samples.push({ name: "render", start: 0, end: 3, duration: 3, frame: 1 });
  p.frameNumber = 1;
  const text = formatOverlay(p.report(), { heapUsed: 10485760 });
  assert.match(text, /frames 1 \| avg 10\.00 ms/);
  assert.match(text, /physics: avg 6\.00 ms/);
  assert.match(text, /heap 10\.0 MiB/);
  assert.ok(text.indexOf("physics") < text.indexOf("render"), "costliest operation first");
});
