// Debugging tools for the desktop app: a log file with crash entries, a resource tracker for
// open/close pairs (play sessions, buffers, handles), and a heap-growth check for repeated cycles.
"use strict";
const fs = require("fs");
const path = require("path");
const v8 = require("node:v8");
const vm = require("node:vm");

const MAX_LOG_BYTES = 1_000_000;
const LOG_NAME = "winter-log.txt";

// One JSON object per line. Crash entries carry the stack. The file rotates to .1 when it grows past 1 MB.
function createDiagnostics({ logDir }) {
  fs.mkdirSync(logDir, { recursive: true });
  const file = path.join(logDir, LOG_NAME);

  function rotateIfNeeded() {
    try {
      if (fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.1`);
    } catch {
      // No log yet, or it could not be rotated: keep writing to the same file.
    }
  }

  function write(level, message, stack) {
    rotateIfNeeded();
    const entry = { time: new Date().toISOString(), level, message: String(message) };
    if (stack) entry.stack = String(stack);
    fs.appendFileSync(file, JSON.stringify(entry) + "\n");
  }

  return {
    file,
    info: (message) => write("info", message),
    warn: (message) => write("warn", message),
    crash: (err, context) => {
      const message = err && err.message ? err.message : String(err);
      write("crash", context ? `${context}: ${message}` : message, err && err.stack);
    },
    recent(limit = 200) {
      if (!fs.existsSync(file)) return [];
      const out = [];
      for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        if (!line) continue;
        try {
          out.push(JSON.parse(line));
        } catch {
          // A torn line from an interrupted write is skipped, not fatal.
        }
      }
      return out.slice(-limit);
    },
  };
}

let gcFn = null;
function forceGc() {
  if (!gcFn) {
    v8.setFlagsFromString("--expose_gc");
    gcFn = vm.runInNewContext("gc");
  }
  gcFn();
}

// Runs one cycle many times and reports how much the heap grew after a full collection.
// A cycle that leaves objects behind (a listener never removed, a cache never cleared) grows the heap.
async function leakCheck(cycle, { cycles = 200, warmup = 20, maxGrowthBytes = 1_000_000 } = {}) {
  for (let i = 0; i < warmup; i++) await cycle(i);
  forceGc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < cycles; i++) await cycle(i);
  forceGc();
  const growthBytes = process.memoryUsage().heapUsed - before;
  return { cycles, growthBytes, ok: growthBytes <= maxGrowthBytes };
}

// Counts resources that were opened and not yet released. Release functions are idempotent.
function createResourceTracker() {
  const counts = new Map();
  return {
    open(kind) {
      counts.set(kind, (counts.get(kind) || 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        counts.set(kind, counts.get(kind) - 1);
      };
    },
    counts() {
      const out = {};
      for (const [kind, n] of counts) if (n !== 0) out[kind] = n;
      return out;
    },
    assertClean() {
      const left = this.counts();
      const kinds = Object.keys(left);
      if (kinds.length > 0) {
        throw new Error(`resources still open: ${kinds.map((k) => `${k}=${left[k]}`).join(", ")}`);
      }
    },
  };
}

module.exports = { createDiagnostics, leakCheck, createResourceTracker, MAX_LOG_BYTES, LOG_NAME };
