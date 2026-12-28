// Script failure diagnostics keep a stack trace, and a failed script can be retried without
// rebuilding the runtime. Runs the real script runtime in Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RuntimeScriptSystem } from "../dist/game/runtime/script-runtime.js";

const api = () => ({});

test("a failing hook records its message and a stack trace", () => {
  const sys = new RuntimeScriptSystem(api);
  sys.add({ id: "boom", source: "return { onStart() { throw new Error('bad start'); } };" });
  sys.start();
  const [d] = sys.getDiagnostics();
  assert.equal(d.phase, "start");
  assert.equal(d.message, "bad start");
  assert.match(d.stack ?? "", /bad start/, "stack includes the error");
});

test("a failed script stays out of update until it is retried", () => {
  let fail = true;
  let updates = 0;
  const sys = new RuntimeScriptSystem(api);
  sys.add({ id: "flaky", source: `return { onStart() { if (globalThis.__fail) throw new Error('x'); }, onUpdate() { globalThis.__count = (globalThis.__count||0)+1; } };` });
  globalThis.__fail = true;
  sys.start();
  sys.update(0.016);
  assert.equal(globalThis.__count ?? 0, 0, "no update while failed");
  globalThis.__fail = false;
  assert.equal(sys.retry("flaky"), true, "retry clears the failure");
  sys.update(0.016);
  assert.equal(globalThis.__count, 1, "update runs after a successful retry");
  delete globalThis.__fail; delete globalThis.__count;
});

test("retry on a healthy script does nothing", () => {
  const sys = new RuntimeScriptSystem(api);
  sys.add({ id: "ok", source: "return {};" });
  sys.start();
  assert.equal(sys.retry("ok"), false);
});
