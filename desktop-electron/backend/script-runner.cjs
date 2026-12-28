// Child-process runner for gameplay scripts. Started by script-sandbox.cjs with `node --permission
// --allow-fs-read=<this file>`; the permission model denies file reads/writes outside this file,
// child processes, worker threads and network access (no --allow-net). Input comes on stdin as JSON
// {source, state, timeoutMs}; the result goes to stdout as JSON. Nothing else is used.
//
// Security notes (do not regress these):
//   * No host object or host function is ever placed in the vm context. Input is embedded as a
//     primitive JSON string and parsed inside the context, and `log` is defined inside the context.
//     If a host function is passed in, `log.constructor.constructor` is the HOST Function and escapes
//     the sandbox even with codeGeneration disabled (this was a real escape in an earlier version).
//   * The host only reads a primitive string back from the context and parses it with JSON.parse.
//   * codeGeneration strings/wasm are disabled; microtasks run inside the timeout window.
"use strict";
const vm = require("node:vm");

const MAX_LOG_LINES = 100;
const MAX_LOG_CHARS = 500;
const MAX_OUTPUT_CHARS = 2 * 1024 * 1024;

function limitOutput(text, error) {
  if (typeof text !== "string") return JSON.stringify({ ok: false, error: "the script runner returned no result" });
  if (text.length > MAX_OUTPUT_CHARS) {
    return JSON.stringify({ ok: false, error: `the script result is larger than ${MAX_OUTPUT_CHARS} characters and was rejected` });
  }
  return text;
}

function run(input) {
  if (!input || typeof input.source !== "string") return { ok: false, error: "the runner needs a script source" };
  // Build a program made only of primitives. JSON.stringify twice turns the state into a JS string
  // literal, so the context parses its own objects and never sees a host reference.
  const stateLiteral = JSON.stringify(JSON.stringify(input.state ?? null));
  const timeoutMs = Number.isFinite(input.timeoutMs) ? Math.max(1, Math.min(input.timeoutMs, 60000)) : 1000;
  const program = `"use strict";
const __logs = [];
function __pushLog(args) {
  if (__logs.length >= ${MAX_LOG_LINES}) return;
  let line = "";
  for (let i = 0; i < args.length; i++) {
    if (i) line += " ";
    try { line += typeof args[i] === "string" ? args[i] : JSON.stringify(args[i]); }
    catch (_) { line += String(args[i]); }
  }
  __logs.push(line.slice(0, ${MAX_LOG_CHARS}));
}
let __result;
try {
  const state = JSON.parse(${stateLiteral});
  const log = (...args) => __pushLog(args);
  (function () {
${input.source}
    if (typeof update !== "function") {
      __result = JSON.stringify({ ok: false, error: "the script must define update(state, log) and return the new state" });
      return;
    }
    const next = update(state, log);
    if (next === undefined) {
      __result = JSON.stringify({ ok: false, error: "the script must define update(state, log) and return the new state" });
      return;
    }
    __result = JSON.stringify({ ok: true, state: next, logs: __logs });
  })();
} catch (err) {
  let message;
  try { message = String(err && err.message ? err.message : err); } catch (_) { message = "unknown error"; }
  __result = JSON.stringify({ ok: false, error: "the script failed: " + message, logs: __logs });
}
__result;
`;

  // The context seeds no host objects. Standard globals (Object, JSON, ...) come from the new realm.
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: "afterEvaluate",
  });
  let output;
  try {
    output = vm.runInContext(program, context, { timeout: timeoutMs, filename: "script.js" });
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/Script execution timed out/i.test(msg)) {
      return { ok: false, timedOut: true, error: `the script ran longer than ${timeoutMs} ms and was stopped` };
    }
    return { ok: false, error: `the script failed: ${msg}` };
  }
  const text = limitOutput(output);
  let out;
  try { out = JSON.parse(text); } catch { out = { ok: false, error: "the script runner returned an unreadable result" }; }
  if (out && typeof out === "object" && Array.isArray(out.logs)) out.logs = out.logs.slice(0, MAX_LOG_LINES);
  return out;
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
