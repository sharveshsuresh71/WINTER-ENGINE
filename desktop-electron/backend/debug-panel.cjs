// Debugging panel data: recent errors and warnings from the log, timings of named operations, memory,
// open resources, and a heap-trend check for leaks. Also writes a crash report with the same snapshot.
"use strict";
const fs = require("fs");
const path = require("path");

const MAX_TIMINGS = 200;

function createDebugPanel({ diagnostics, tracker, logDir }) {
  const timings = new Map();

  function record(label, ms) {
    if (typeof label !== "string" || label.length === 0 || label.length > 120) throw new Error("timing label must be 1 to 120 characters");
    if (!Number.isFinite(ms) || ms < 0) throw new Error("timing must be a number of milliseconds, zero or more");
    if (!timings.has(label) && timings.size >= MAX_TIMINGS) throw new Error(`at most ${MAX_TIMINGS} timed operations are tracked`);
    const t = timings.get(label) ?? { count: 0, total: 0, max: 0, last: 0 };
    t.count += 1; t.total += ms; t.max = Math.max(t.max, ms); t.last = ms;
    timings.set(label, t);
  }

  // Runs fn and records how long it took. Works for sync and async functions.
  function measure(label, fn) {
    const start = process.hrtime.bigint();
    const done = () => record(label, Number(process.hrtime.bigint() - start) / 1e6);
    const out = fn();
    if (out && typeof out.then === "function") return out.finally(done);
    done();
    return out;
  }

  function recentProblems(limit = 50) {
    return diagnostics.recent(1000).filter((e) => e.level === "crash" || e.level === "warn").slice(-limit);
  }

  function snapshot() {
    const mem = process.memoryUsage();
    const timingRows = [...timings].map(([label, t]) => ({ label, count: t.count, meanMs: t.total / t.count, maxMs: t.max, lastMs: t.last }))
      .sort((a, b) => b.maxMs - a.maxMs);
    const problems = recentProblems();
    return {
      generatedAt: new Date().toISOString(),
      errors: problems.filter((e) => e.level === "crash").length,
      warnings: problems.filter((e) => e.level === "warn").length,
      problems,
      timings: timingRows,
      memory: { heapUsedMB: round(mem.heapUsed / 1048576), rssMB: round(mem.rss / 1048576) },
      openResources: tracker ? tracker.counts() : {},
    };
  }

  // Writes a crash report beside the log: the error, its stack, and the snapshot at that moment.
  function writeCrashReport(err, context = "") {
    const message = err && err.message ? err.message : String(err);
    diagnostics.crash(err, context);
    fs.mkdirSync(logDir, { recursive: true });
    const name = `crash-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    const file = path.join(logDir, name);
    fs.writeFileSync(file, JSON.stringify({ context, message, stack: err && err.stack ? String(err.stack) : null, snapshot: snapshot() }, null, 2));
    return file;
  }

  return { record, measure, snapshot, writeCrashReport };
}

// Looks at heap samples taken after each cycle of a repeated action. A steady rise that survives a
// full collection is a leak suspect. The slope is least-squares, in bytes per sample.
function heapTrend(samples, { thresholdBytesPerSample = 50_000, minSamples = 5 } = {}) {
  if (!Array.isArray(samples) || samples.length < minSamples) throw new Error(`at least ${minSamples} samples are needed`);
  if (!samples.every(Number.isFinite)) throw new Error("samples must be numbers");
  const n = samples.length;
  const mx = (n - 1) / 2;
  const my = samples.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - mx) * (samples[i] - my); den += (i - mx) ** 2; }
  const slope = den === 0 ? 0 : num / den;
  return { slopeBytesPerSample: round(slope), suspect: slope > thresholdBytesPerSample };
}

function round(v) {
  return Math.round(v * 100) / 100;
}

module.exports = { createDebugPanel, heapTrend };
