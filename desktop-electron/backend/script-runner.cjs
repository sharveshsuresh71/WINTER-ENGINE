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

// Builds the program that wraps the user source. Exported so the debugger (script-debugger.cjs)
// runs the exact same program the child-process runner executes — one template, one line mapping.
// Returns { program, sourceLineOffset }: sourceLineOffset is the 0-based program line at which the
// user's line 1 starts, so a breakpoint on user line L maps to program line sourceLineOffset + L - 1
// and a paused frame's program line maps back to user line lineNumber - sourceLineOffset + 1.
function buildProgram(input) {
  if (!input || typeof input.source !== "string") throw new Error("the runner needs a script source");
  // Build a program made only of primitives. JSON.stringify twice turns the state into a JS string
  // literal, so the context parses its own objects and never sees a host reference.
  const stateLiteral = JSON.stringify(JSON.stringify(input.state ?? null));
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
  // Line mapping for debuggers: the user's line 1 starts right after the "(function () {" opener.
  const marker = "(function () {\n";
  const idx = program.indexOf(marker);
  if (idx < 0) throw new Error("internal: the runner template lost the source insertion point");
  const prefix = program.slice(0, idx + marker.length);
  let sourceLineOffset = 0;
  for (let i = 0; i < prefix.length; i++) if (prefix[i] === "\n") sourceLineOffset++;
  return { program, sourceLineOffset };
}

function run(input) {
  if (!input || typeof input.source !== "string") return { ok: false, error: "the runner needs a script source" };
  const { program } = buildProgram(input);
  const timeoutMs = Number.isFinite(input.timeoutMs) ? Math.max(1, Math.min(input.timeoutMs, 60000)) : 1000;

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

// Child-process bootstrap: only when started directly (the debugger imports buildProgram above
// without this side effect).
if (require.main === module) {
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
}

module.exports = { buildProgram };
