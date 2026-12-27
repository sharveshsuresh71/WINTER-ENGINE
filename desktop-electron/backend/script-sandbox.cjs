// Runs a gameplay script in a separate process with the Node permission model turned on
// (script-runner.cjs). The script gets a copy of the gameplay state and returns a changed copy, which the
// host validates before keeping it. Limits:
//   - no file system, no child processes, no worker threads (Node --permission, enforced by the OS process)
//   - a time limit inside the script (vm) and a hard kill from the host if the process hangs
//   - a heap cap for the child process, so a memory bomb stops the child and not the editor
//   - a source size cap and a static check that refuses the usual escape names, as a first layer
// Not covered: the Node permission model does not restrict network access. A script that can open a
// socket is not stopped by this sandbox; disabling network for the child needs OS-level isolation.
"use strict";
const path = require("path");
const { spawnSync } = require("child_process");
const gameplayState = require("./gameplay-state.cjs");

const RUNNER = path.join(__dirname, "script-runner.cjs");
const MAX_SOURCE_CHARS = 20000;
const DEFAULT_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 5000;
const HEAP_MB = 48;
const STARTUP_ALLOWANCE_MS = 1500; // time a fresh Node process needs before the script starts
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

// Names that give a script a way out, refused before anything runs (defence in depth).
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
  const res = spawnSync(
    process.execPath,
    ["--permission", `--allow-fs-read=${RUNNER}`, `--max-old-space-size=${HEAP_MB}`, RUNNER],
    {
      input: JSON.stringify({ source, state, timeoutMs: limit }),
      encoding: "utf8",
      timeout: limit + STARTUP_ALLOWANCE_MS,
      killSignal: "SIGKILL",
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
    }
  );
  if (res.error && res.error.code === "ETIMEDOUT") throw new Error(`the script ran longer than ${limit} ms and was stopped`);
  if (res.status !== 0 || !res.stdout) throw new Error("the script process crashed or ran out of memory and was stopped");
  let out;
  try {
    out = JSON.parse(res.stdout);
  } catch {
    throw new Error("the script process returned an unreadable result");
  }
  if (!out.ok) throw new Error(out.error);
  const next = JSON.parse(JSON.stringify(out.state));
  gameplayState.validate(next);
  return { state: next, logs: out.logs };
}

module.exports = { runScript, checkSource, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, RUNNER };
