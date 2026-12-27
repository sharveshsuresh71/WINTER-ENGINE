// Child-process runner for gameplay scripts. Started by script-sandbox.cjs with `node --permission`, so
// this process cannot read or write files, start other processes, or start worker threads. Input comes
// on stdin as JSON {source, state, timeoutMs}; the result goes to stdout as JSON. Nothing else is used.
"use strict";
const vm = require("node:vm");

const MAX_LOG_LINES = 100;
const MAX_LOG_CHARS = 500;

function run(input) {
  const logs = [];
  const sandboxState = JSON.parse(JSON.stringify(input.state));
  // Only plain data and one log function are placed in the context. No host object is reachable from it.
  const context = vm.createContext({
    state: sandboxState,
    log: (...args) => {
      if (logs.length < MAX_LOG_LINES) logs.push(args.map((a) => String(a)).join(" ").slice(0, MAX_LOG_CHARS));
    },
  }, { codeGeneration: { strings: false, wasm: false } });
  try {
    vm.runInContext(
      `${input.source}\n;globalThis.__result = (typeof update === "function") ? update(state, log) : undefined;`,
      context,
      { timeout: input.timeoutMs, filename: "script.js" }
    );
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/Script execution timed out/.test(msg)) return { ok: false, timedOut: true, error: `the script ran longer than ${input.timeoutMs} ms and was stopped` };
    return { ok: false, error: `the script failed: ${msg}` };
  }
  const result = context.__result;
  if (result === undefined) return { ok: false, error: "the script must define update(state, log) and return the new state" };
  return { ok: true, state: JSON.parse(JSON.stringify(result)), logs };
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  let out;
  try {
    out = run(JSON.parse(raw));
  } catch (err) {
    out = { ok: false, error: `the script runner failed: ${err && err.message ? err.message : err}` };
  }
  process.stdout.write(JSON.stringify(out));
});
