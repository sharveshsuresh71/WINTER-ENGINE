// Debugging tools: crash log file, log rotation, resource tracker, and heap-growth leak checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { createDiagnostics, leakCheck, createResourceTracker, MAX_LOG_BYTES, LOG_NAME } = require("../desktop-electron/backend/diagnostics.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-diag-${tag}-`));

test("crash entries are written to the log file with the message and stack", () => {
  const dir = join(tempDir("crash"), "logs");
  const diag = createDiagnostics({ logDir: dir });
  diag.info("started");
  diag.crash(new Error("boom"), "main process");
  const lines = readFileSync(join(dir, LOG_NAME), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].level, "info");
  assert.equal(lines[1].level, "crash");
  assert.equal(lines[1].message, "main process: boom");
  assert.match(lines[1].stack, /Error: boom/);
});

test("recent returns the newest entries and skips a torn line", () => {
  const dir = join(tempDir("recent"), "logs");
  const diag = createDiagnostics({ logDir: dir });
  for (let i = 0; i < 5; i++) diag.warn(`w${i}`);
  writeFileSync(diag.file, readFileSync(diag.file, "utf8") + '{"time":"x","lev');
  const last = diag.recent(2);
  assert.deepEqual(last.map((e) => e.message), ["w3", "w4"]);
});

test("the log rotates to .1 once it passes the size limit", () => {
  const dir = join(tempDir("rotate"), "logs");
  const diag = createDiagnostics({ logDir: dir });
  writeFileSync(diag.file, "x".repeat(MAX_LOG_BYTES + 10));
  diag.info("after rotation");
  assert.equal(existsSync(`${diag.file}.1`), true);
  assert.ok(statSync(diag.file).size < 1000);
});

test("resource tracker counts open resources and flags anything left open", () => {
  const tracker = createResourceTracker();
  const releaseA = tracker.open("play-session");
  const releaseB = tracker.open("play-session");
  assert.deepEqual(tracker.counts(), { "play-session": 2 });
  assert.throws(() => tracker.assertClean(), /play-session=2/);
  releaseA();
  releaseA(); // releasing twice does not count twice
  releaseB();
  assert.deepEqual(tracker.counts(), {});
  tracker.assertClean();
});

test("leak check passes for a cycle that cleans up after itself", async () => {
  const kept = [];
  const result = await leakCheck(async () => {
    const buffer = new Array(10_000).fill(0);
    buffer[0] = 1;
    kept.length = 0; // only the current cycle's data is retained
    kept.push(buffer);
  });
  assert.equal(result.ok, true, `growth ${result.growthBytes} bytes`);
});

test("leak check catches a cycle that keeps its data alive", async () => {
  const leaked = [];
  const result = await leakCheck(async () => {
    leaked.push(new Array(10_000).fill(1));
  }, { cycles: 200, warmup: 5, maxGrowthBytes: 1_000_000 });
  assert.equal(result.ok, false, `growth ${result.growthBytes} bytes should exceed the limit`);
  assert.ok(result.growthBytes > 1_000_000);
});

test("diagnostics_recent is available to the editor through the command table", () => {
  const dir = join(tempDir("cmd"), "logs");
  const diagnostics = createDiagnostics({ logDir: dir });
  diagnostics.warn("from the editor");
  const invoke = createInvoker({
    settingsPath: join(tempDir("cmd-settings"), "s.json"),
    secrets: { save() {}, load: () => null, has: () => false },
    diagnostics,
  });
  const entries = invoke("diagnostics_recent", { limit: 10 });
  assert.equal(entries[entries.length - 1].message, "from the editor");
});
