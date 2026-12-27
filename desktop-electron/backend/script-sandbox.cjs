// Runs a gameplay script in a sandbox: no require, no process, no file system or network objects, and
// a hard time limit. The script receives a copy of the gameplay state and returns a changed copy;
// the host validates it before anything is kept, and the script never writes to disk.
//
// Limits, stated plainly: Node's vm module is not a security boundary against a hostile author. It
// blocks ordinary access and stops infinite loops, and the static checks below refuse the usual escape
// routes, but a determined script could still look for a way out. For untrusted scripts the host must
// run them in a separate process with OS-level limits. That is not built yet.
"use strict";
const vm = require("vm");
const gameplayState = require("./gameplay-state.cjs");

const MAX_SOURCE_CHARS = 20000;
const MAX_LOG_LINES = 100;
const DEFAULT_TIMEOUT_MS = 200;
const MAX_TIMEOUT_MS = 2000;

// Names and patterns that give a script a way out of the sandbox. Refused before anything runs.
const FORBIDDEN = [
  /\brequire\b/, /\bprocess\b/, /\bglobalThis\b/, /\bglobal\b/, /\beval\b/, /\bFunction\b/,
  /\bconstructor\b/, /__proto__/, /\bimport\s*\(/, /\bimport\b/, /child_process/, /\bBuffer\b/,
  /\bsetTimeout\b/, /\bsetInterval\b/, /\bfetch\b/, /\bWebAssembly\b/, /\bReflect\b/, /\bProxy\b/,
];

function checkSource(source) {
  if (typeof source !== "string" || source.length === 0) throw new Error("the script is empty");
  if (source.length > MAX_SOURCE_CHARS) throw new Error(`the script is longer than ${MAX_SOURCE_CHARS} characters`);
  for (const pattern of FORBIDDEN) {
    if (pattern.test(source)) throw new Error(`the script uses ${pattern.source.replace(/\\b|\\/g, "")}, which scripts may not use`);
  }
}

// Runs `source`, which must define `function update(state, log) { ... return state; }`.
// Returns { state, logs } with the validated new state. Throws with the reason on any failure.
function runScript({ source, state, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  checkSource(source);
  const limit = Math.min(Math.max(1, timeoutMs), MAX_TIMEOUT_MS);
  gameplayState.validate(state);
  const logs = [];
  // Only data crosses in: a JSON copy of the state, and a log function that keeps a bounded list of lines.
  const sandboxState = JSON.parse(JSON.stringify(state));
  const context = vm.createContext({ state: sandboxState, log: (...args) => {
    if (logs.length < MAX_LOG_LINES) logs.push(args.map((a) => String(a)).join(" ").slice(0, 500));
  } }, { codeGeneration: { strings: false, wasm: false } });
  let result;
  try {
    vm.runInContext(`${source}\n;globalThis.__result = (typeof update === "function") ? update(state, log) : undefined;`, context, { timeout: limit, filename: "script.js" });
    result = context.__result;
  } catch (err) {
    if (/Script execution timed out/.test(String(err && err.message))) throw new Error(`the script ran longer than ${limit} ms and was stopped`);
    throw new Error(`the script failed: ${err && err.message ? err.message : err}`);
  }
  if (result === undefined) throw new Error("the script must define update(state, log) and return the new state");
  const next = JSON.parse(JSON.stringify(result));
  gameplayState.validate(next);
  return { state: next, logs };
}

module.exports = { runScript, checkSource, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS };
