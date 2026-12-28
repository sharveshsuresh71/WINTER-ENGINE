// Runs a gameplay script in a separate process with the Node permission model turned on
// (script-runner.cjs). The script gets a copy of the gameplay state and returns a changed copy, which the
// host validates before keeping it. Limits:
//   - no file system (except reading the runner itself), no child processes, no worker threads: the
//     child is started with the permission model and only `--allow-fs-read=<runner>`.
//   - network: the child is started with the permission model and NO network grant. On a Node whose
//     permission model covers network access (network permission landed in Node 22.13; verified on
//     Node 26) every socket open fails with ERR_ACCESS_DENIED in the child. The host picks the best
//     runtime it can find: WINTER_NODE, then the current process when it is plain Node, then `node`
//     on PATH, then (inside Electron) Electron itself in Node mode. See pickRuntime().
//   - a time limit inside the script (vm, with microtasks inside the timeout) and a hard kill from the host
//   - a heap cap for the child process, so a memory bomb stops the child and not the editor
//   - a source size cap and a static check that refuses the usual escape names, as a first layer
//   - the vm context contains no host object or host function (see script-runner.cjs)
//   - result size and log output caps
// Known limit: Electron 33 bundles Node 20.18, whose permission model has no network resource. When
// the only runtime available is that one (a packaged Electron app on a machine without a newer Node),
// the child still runs under the permission model for the file system, child processes and workers,
// and the vm context exposes no network API, but sockets are not denied by the runtime itself.
// runtimeInfo().networkIsolated reports which case applies at run time.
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

// ---- Runtime selection ---------------------------------------------------------------------------

const PROBE_VERSION = "process.stdout.write(JSON.stringify({node:process.versions.node}))";
const PROBE_NET = [
  "const net=require('net');let done=false;",
  "const finish=(v)=>{if(done)return;done=true;process.stdout.write(v);process.exit(0)};",
  "const s=net.connect(80,'127.0.0.1');",
  "s.on('error',(e)=>finish(String(e.code)));",
  "s.on('connect',()=>{s.destroy();finish('CONNECTED')});",
  "setTimeout(()=>finish('TIMEOUT'),500);",
].join("");

// The child must not inherit host options that could load code before the permission flags apply.
function childEnv(extra) {
  const env = { ...process.env, ...(extra || {}) };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  if (!extra || extra.ELECTRON_RUN_AS_NODE === undefined) delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function probe(cmd, args, env) {
  try {
    return spawnSync(cmd, args, { encoding: "utf8", timeout: 8000, windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
}

// Tries one runtime with the given permission flag. Returns null when the flag is not accepted.
function testCandidate(cmd, env, flag, runtime) {
  const base = probe(cmd, [...flag, "-e", PROBE_VERSION], env);
  if (!base || base.status !== 0) return null;
  let info;
  try { info = JSON.parse(String(base.stdout).trim()); } catch { return null; }
  const net = probe(cmd, [...flag, "-e", PROBE_NET], env);
  // Only the permission model's own denial counts; a refused connection or timeout means the runtime
  // let the socket call through.
  const networkIsolated = !!net && net.status === 0 && String(net.stdout).trim() === "ERR_ACCESS_DENIED";
  return { cmd, env, flags: [...flag], node: info.node, runtime, networkIsolated };
}

function candidates() {
  const list = [];
  const seen = new Set();
  const add = (cmd, env, runtime) => {
    const key = `${cmd}|${env.ELECTRON_RUN_AS_NODE ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ cmd, env, runtime });
  };
  const clean = childEnv();
  if (process.env.WINTER_NODE) add(process.env.WINTER_NODE, clean, "WINTER_NODE");
  // Plain Node is the host in tests and CLI use; inside Electron process.execPath is Electron itself.
  if (!process.versions.electron) add(process.execPath, clean, "node");
  // Inside Electron a system Node is tried before Electron's bundled Node because its permission
  // model may cover network access (Electron 33 bundles Node 20.18, which does not).
  add("node", clean, "system-node");
  add(process.execPath, childEnv({ ELECTRON_RUN_AS_NODE: "1" }), "electron-node");
  return list;
}

let cachedRuntime;

// Picks the first runtime that enforces the permission model. Prefers a runtime that also denies
// network access; falls back to one that only enforces the file system / process / worker limits.
function pickRuntime() {
  if (cachedRuntime) return cachedRuntime;
  let fallback = null;
  for (const c of candidates()) {
    for (const flag of ["--permission", "--experimental-permission"]) {
      const found = testCandidate(c.cmd, c.env, [flag], c.runtime);
      if (!found) continue;
      if (found.networkIsolated) { cachedRuntime = found; return found; }
      if (!fallback) fallback = found;
    }
  }
  if (fallback) { cachedRuntime = fallback; return fallback; }
  throw new Error("no Node runtime with the permission model was found; set WINTER_NODE to a Node 22.13 or newer binary");
}

/** What the sandbox will run with. Used by diagnostics and tests; the first call probes. */
function runtimeInfo() {
  try {
    const rt = pickRuntime();
    return { available: true, runtime: rt.runtime, node: rt.node, flag: rt.flags[0], networkIsolated: rt.networkIsolated };
  } catch (err) {
    return { available: false, error: err.message, networkIsolated: false };
  }
}

// Runs `source`, which must define `function update(state, log) { ... return state; }`.
// Returns { state, logs } with the validated new state. Throws with the reason on any failure.
function runScript({ source, state, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  checkSource(source);
  const limit = Math.min(Math.max(1, timeoutMs), MAX_TIMEOUT_MS);
  gameplayState.validate(state);
  const rt = pickRuntime();
  const res = spawnSync(
    rt.cmd,
    [...rt.flags, `--allow-fs-read=${RUNNER}`, `--max-old-space-size=${HEAP_MB}`, RUNNER],
    {
      input: JSON.stringify({ source, state, timeoutMs: limit }),
      encoding: "utf8",
      timeout: limit + STARTUP_ALLOWANCE_MS,
      killSignal: "SIGKILL",
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
      env: rt.env,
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

module.exports = { runScript, checkSource, runtimeInfo, pickRuntime, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, RUNNER };
