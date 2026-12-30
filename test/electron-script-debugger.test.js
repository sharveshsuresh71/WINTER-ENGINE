// Real debugger tests: V8-inspector breakpoints, stepping, synchronous scope inspection,
// exception locations, line mapping, lifecycle and the command-table surface — all on the same
// program template the production runner executes (script-runner.cjs buildProgram).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { ScriptDebugSession, runDebugSession, DEBUG_SCRIPT_URL } = require("../desktop-electron/backend/script-debugger.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

// User source; line numbers below are 1-based against this exact text.
const SOURCE = [
  "function update(state, log) {",   // 1
  "  let total = 0;",                // 2
  "  for (let i = 0; i < 3; i++) {", // 3
  "    total += state.count || 0;",  // 4
  "    log(\"tick\", i);",           // 5
  "  }",                             // 6
  "  state.total = total;",          // 7
  "  return state;",                 // 8
  "}",                               // 9
].join("\n");

const SOURCE_INTO = [
  "function helper(x) {",     // 1
  "  return x * 3;",          // 2
  "}",                        // 3
  "function update(state, log) {", // 4
  "  state.v = helper(7);",   // 5
  "  return state;",          // 6
  "}",                        // 7
].join("\n");

const SOURCE_ERR = [
  "function update(state, log) {", // 1
  "  state.ok = true;",            // 2
  "  throw new Error(\"boom\");",  // 3
  "}",                             // 4
].join("\n");

const topFrame = (pause) => pause.callFrames[0];

test("a breakpoint pauses at the right user line and reads locals synchronously", () => {
  const pauses = [];
  const session = new ScriptDebugSession({
    source: SOURCE,
    state: { count: 2 },
    onPaused: (info, ctl) => {
      pauses.push({ info, i: ctl.evaluate("i"), total: ctl.evaluate("total") });
      ctl.resume();
    },
  });
  session.setBreakpoint(4); // total += state.count || 0;
  const run = session.run();
  assert.equal(run.error, null, `the debug run must not error: ${run.error}`);
  assert.equal(pauses.length, 3, "the loop body pauses once per iteration");
  // Frame mapping: user line 4, in update(), under the debug script url.
  for (const p of pauses) {
    assert.equal(p.info.reason, "breakpoint");
    assert.equal(topFrame(p.info).userLine, 4);
    assert.equal(topFrame(p.info).functionName, "update");
    assert.equal(topFrame(p.info).url, DEBUG_SCRIPT_URL);
  }
  // Synchronous scope reads: the loop local and the accumulator.
  assert.deepEqual(pauses.map((p) => p.i.value), [0, 1, 2]);
  assert.deepEqual(pauses.map((p) => p.total.value), [0, 2, 4], "total accumulates before the breakpoint line runs");
  // The script completed under the debugger: 3 iterations × count 2.
  const result = JSON.parse(run.result);
  assert.equal(result.ok, true);
  assert.equal(result.state.total, 6);
  assert.deepEqual(result.logs, ["tick 0", "tick 1", "tick 2"]);
});

test("stepOver advances to the next user line and pauses there", () => {
  const pauses = [];
  const session = new ScriptDebugSession({
    source: SOURCE,
    state: { count: 0 },
    onPaused: (info, ctl) => {
      pauses.push(info);
      if (pauses.length === 1) ctl.stepOver();
      else ctl.resume();
    },
  });
  session.setBreakpoint(4);
  const run = session.run();
  assert.equal(run.error, null);
  // The breakpoint hits once per loop iteration (3), and the stepOver adds one step pause.
  assert.equal(pauses.length, 4, "three breakpoint hits plus one step pause");
  assert.equal(pauses[0].reason, "breakpoint");
  assert.equal(topFrame(pauses[0]).userLine, 4);
  // Stepping over line 4 lands on line 5 (the log call) — still inside update.
  assert.equal(pauses[1].reason, "step");
  assert.equal(topFrame(pauses[1]).userLine, 5);
  assert.equal(topFrame(pauses[1]).functionName, "update");
  // The remaining pauses are the loop's later breakpoint hits, resumed without stepping.
  assert.equal(pauses[2].reason, "breakpoint");
  assert.equal(pauses[3].reason, "breakpoint");
});

test("stepInto enters the called function and reports its frame", () => {
  const pauses = [];
  const session = new ScriptDebugSession({
    source: SOURCE_INTO,
    state: {},
    onPaused: (info, ctl) => {
      pauses.push(info);
      if (pauses.length === 1) ctl.stepInto();
      else ctl.resume();
    },
  });
  session.setBreakpoint(5); // state.v = helper(7);
  const run = session.run();
  assert.equal(run.error, null);
  assert.equal(pauses.length, 2);
  assert.equal(topFrame(pauses[0]).userLine, 5);
  assert.equal(topFrame(pauses[1]).functionName, "helper", "step into lands inside helper");
  assert.equal(topFrame(pauses[1]).userLine, 2, "on helper's return line");
  const result = JSON.parse(run.result);
  assert.equal(result.state.v, 21);
});

test("pauseOnAllExceptions stops AT the script error with its location and message", () => {
  const pauses = [];
  const session = new ScriptDebugSession({
    source: SOURCE_ERR,
    state: {},
    pauseOnAllExceptions: true,
    onPaused: (info, ctl) => {
      pauses.push(info);
      ctl.resume();
    },
  });
  const run = session.run();
  assert.equal(pauses.length, 1, "the throw site pauses exactly once");
  assert.equal(pauses[0].reason, "exception");
  assert.ok(pauses[0].exception, "the pause carries exception details");
  assert.match(String(pauses[0].exception.description ?? pauses[0].exception.text ?? ""), /boom/);
  assert.equal(topFrame(pauses[0]).userLine, 3, "the frame points at the throw line");
  // The wrapper still turns the error into a result after the resume.
  const result = JSON.parse(run.result);
  assert.equal(result.ok, false);
  assert.match(result.error, /boom/);
});

test("runDebugSession evaluates watch expressions at every pause and reports the full picture", () => {
  const report = runDebugSession({
    source: SOURCE,
    state: { count: 2 },
    breakpoints: [4],
    watchExpressions: ["i", "total"],
  });
  assert.equal(report.runResult.error, null);
  const parsed = JSON.parse(report.runResult.result);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.state.total, 6);
  assert.equal(report.pauses.length, 3, "three iterations pause at line 4");
  assert.deepEqual(
    report.evaluations.filter((e) => e.expression === "i" && e.status === "ok").map((e) => e.value),
    [0, 1, 2],
  );
  assert.deepEqual(
    report.evaluations.filter((e) => e.expression === "total" && e.status === "ok").map((e) => e.value),
    [0, 2, 4],
  );
  // Entity/state inspection: the watch list can read the game state object itself.
  const stateReport = runDebugSession({
    source: SOURCE,
    state: { count: 5, entities: [{ id: 1, kind: "crate" }] },
    breakpoints: [7],
    watchExpressions: ["state.count", "state.entities[0].kind"],
  });
  const watched = stateReport.evaluations.filter((e) => e.status === "ok");
  assert.ok(watched.some((e) => e.expression === "state.count" && e.value === 5), "state is inspectable");
  assert.ok(watched.some((e) => e.expression === "state.entities[0].kind" && e.value === "crate"), "entity fields are inspectable");
});

test("the debugger refuses forbidden script sources exactly like the sandbox", () => {
  assert.throws(() => new ScriptDebugSession({ source: "const x = process.env;" }), /process/);
  assert.throws(() => new ScriptDebugSession({ source: "" }), /empty/);
});

test("lifecycle: stop releases the inspector, running twice is refused", () => {
  const early = new ScriptDebugSession({ source: SOURCE, state: {} });
  early.stop();
  assert.equal(early.connected, false, "stop before run disconnects");
  const session = new ScriptDebugSession({ source: SOURCE, state: {} });
  const run = session.run();
  assert.equal(run.error, null);
  assert.equal(session.connected, false, "run disconnects when it finishes");
  assert.throws(() => session.run(), /already ran/);
  session.stop(); // stop after run is safe
  assert.equal(session.connected, false);
});

test("the command table exposes script_debug_run with the same report shape", () => {
  const invoker = createInvoker({
    settingsPath: join(mkdtempSync(join(tmpdir(), "winter-dbg-cmd-")), "s.json"),
    secrets: { save() {}, load: () => null, has: () => false },
  });
  const report = invoker("script_debug_run", {
    source: SOURCE,
    state: { count: 1 },
    breakpoints: [4],
    watchExpressions: ["i"],
  });
  assert.equal(report.runResult.error, null);
  assert.ok(report.pauses.length >= 1, "the command's breakpoints pause");
  assert.ok(report.evaluations.some((e) => e.expression === "i" && e.status === "ok"));
  assert.equal(JSON.parse(report.runResult.result).state.total, 3);
  assert.throws(() => invoker("script_debug_run", { state: {} }), /source/);
});
