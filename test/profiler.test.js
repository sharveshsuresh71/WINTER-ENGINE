// Performance profiler tests (Node, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profiler } from '../dist/engine/profiler.js';

test("profiler: begin/end records a sample with duration", () => {
  profiler.clear();
  profiler.begin("test_op");
  // Small delay to ensure measurable duration
  for (let i = 0; i < 100000; i++) {}
  profiler.end("test_op");
  const samples = profiler.samplesFor("test_op");
  assert.equal(samples.length, 1);
  assert.ok(samples[0].duration > 0, `duration should be > 0, got ${samples[0].duration}`);
  assert.equal(samples[0].name, "test_op");
});

test("profiler: frame tracking increments frame number", () => {
  profiler.clear();
  assert.equal(profiler.getFrame(), 0);
  profiler.frame();
  assert.equal(profiler.getFrame(), 1);
  profiler.frame();
  assert.equal(profiler.getFrame(), 2);
});

test("profiler: report aggregates samples by name", () => {
  profiler.clear();
  profiler.begin("op_a");
  profiler.end("op_a");
  profiler.begin("op_a");
  profiler.end("op_a");
  profiler.begin("op_b");
  profiler.end("op_b");
  const report = profiler.report();
  assert.equal(report.samples["op_a"].count, 2);
  assert.equal(report.samples["op_b"].count, 1);
  assert.ok(report.samples["op_a"].average > 0);
  assert.ok(report.samples["op_a"].min <= report.samples["op_a"].max);
});

test("profiler: clear resets all state", () => {
  profiler.begin("temp");
  profiler.end("temp");
  assert.equal(profiler.samplesFor("temp").length, 1);
  profiler.clear();
  assert.equal(profiler.samplesFor("temp").length, 0);
  assert.equal(profiler.getFrame(), 0);
});

test("profiler: profile helper runs function under sample", async () => {
  profiler.clear();
  const result = await profiler.constructor.name ? null : null;
  // Use the standalone profile function
  const { profile } = await import('../dist/engine/profiler.js');
  const value = await profile("helper_op", async () => 42);
  assert.equal(value, 42);
  const samples = profiler.samplesFor("helper_op");
  assert.equal(samples.length, 1);
});

test("profiler: end without begin is a no-op", () => {
  profiler.clear();
  assert.doesNotThrow(() => profiler.end("nonexistent"));
  assert.equal(profiler.samplesFor("nonexistent").length, 0);
});
