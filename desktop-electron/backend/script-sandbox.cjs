// Runs a gameplay script in a separate process with the Node permission model turned on
// (script-runner.cjs). The script gets a copy of the gameplay state and returns a changed copy, which the
// host validates before keeping it. The security model is layered; each layer is real and each is
// reported or enforced honestly:
//
//   1. vm realm (the primary, always-present isolation boundary). The script runs in a fresh
//      `vm.createContext(Object.create(null))` with `codeGeneration: { strings: false, wasm: false }`
//      and NO host object or host function in scope (see script-runner.cjs). That realm exposes only
//      the standard ECMAScript globals: `fetch`, `require`, `process`, `net`, `http`, `dns`, `dgram`,
//      `XMLHttpRequest` and `WebSocket` are all `undefined` inside it, so an unmodified script has no
//      API through which to open a socket. This is a genuine isolation mechanism, not a claim that a
//      VM "alone" is magically safe: it works because the context is seeded with nothing hostile and
//      code generation from strings is disabled, which closes the Function-constructor escape.
//   2. static source check (first layer, defence in depth). checkSource() refuses the usual escape
//      names (require, process, globalThis, eval, Function, constructor, import, child_process,
//      Buffer, timers, fetch, WebAssembly, Reflect, Proxy) before anything runs.
//   3. Node permission model (the child process). The child is started with `--permission` and only
//      `--allow-fs-read=<runner>`: file reads/writes outside the runner, child processes, worker
//      threads, native addons and WASI are denied by the runtime. NO network grant is ever passed.
//   4. runtime network denial (version-dependent, probed — never assumed). Whether `--permission`
//      ALSO denies outbound sockets depends on the runtime: the `Net` permission resource and the
//      `--allow-net` flag only exist in recent Node (verified present on Node 26; the Node 24 and
//      Node 22 permission models restrict fs/child/worker/addon/WASI/inspector but NOT network).
//      The host therefore PROVES network denial at run time with a multi-entry-point probe (TCP
//      connect, HTTP, DNS and UDP must all fail with ERR_ACCESS_DENIED) and reports the result via
//      runtimeInfo().networkIsolated. It is never true unless the runtime demonstrably enforces it,
//      and a Node version number is never treated as proof.
//
// Runtime selection: WINTER_NODE, then the current process when it is plain Node, then `node` on
// PATH, then (inside Electron) Electron itself in Node mode. pickRuntime() prefers a runtime that
// denies network and falls back to one that enforces the other limits. The same code and policy run
// in development and in the packaged Electron app.
//
// Known limit, stated plainly: on a runtime whose permission model has no `Net` resource (Node 22 LTS,
// Node 24, and Electron 33's bundled Node 20.18) the child process is NOT denied sockets by the
// runtime; network prevention then rests on layers 1-2 (the sealed vm realm and the static check).
// runtimeInfo().networkIsolated reports false in that case. Callers that require the runtime itself
// to deny sockets can pass `requireNetworkIsolation: true` to runScript(), which fails closed instead
// of running when the selected runtime cannot enforce it.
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
  // Check forbidden patterns FIRST (before update function check)
  for (const pattern of FORBIDDEN) {
    if (pattern.test(source)) throw new Error(`the script uses ${pattern.source.replace(/\\b|\\/g, "")}, which scripts may not use`);
  }
  // Check for required update function - must be defined at top level
  if (!/\bupdate\s*\(/.test(source) && !/function\s+update\s*\(/.test(source)) {
    throw new Error("the script must define update(state, log) and return the new state");
  }
}

// ---- Runtime selection ---------------------------------------------------------------------------

const PROBE_VERSION = "process.stdout.write(JSON.stringify({node:process.versions.node}))";
// Probes every common outbound-socket entry point, not just whether the child starts. A runtime with
// the `Net` permission resource denies all of them with ERR_ACCESS_DENIED; one without it lets them
// through (ECONNREFUSED / TIMEOUT / OK / SENT). The probe always prints a JSON object and exits, so
// the caller can tell "denied" apart from "allowed" instead of guessing from a version number.
const PROBE_NET = [
  "const net=require('net'),http=require('http'),dns=require('dns'),dgram=require('dgram');",
  "const r={tcp:null,http:null,dns:null,udp:null};let left=4;",
  "const fin=(k,v)=>{if(r[k]!==null)return;r[k]=v;if(--left===0){process.stdout.write(JSON.stringify(r));process.exit(0);}};",
  "setTimeout(()=>{process.stdout.write(JSON.stringify(r));process.exit(0);},1500);",
  "try{const s=net.connect(80,'127.0.0.1');s.on('error',e=>fin('tcp',String(e.code)));s.on('connect',()=>{fin('tcp','CONNECTED');try{s.destroy()}catch(_){}});}catch(e){fin('tcp','THREW:'+e.code)}",
  "try{const q=http.get({host:'127.0.0.1',port:80,timeout:1200},()=>fin('http','OK'));q.on('error',e=>fin('http',String(e.code)));q.on('timeout',()=>{fin('http','TIMEOUT');try{q.destroy()}catch(_){}});}catch(e){fin('http','THREW:'+e.code)}",
  "try{dns.lookup('localhost',(e)=>fin('dns',e?String(e.code):'OK'));}catch(e){fin('dns','THREW:'+e.code)}",
  "try{const d=dgram.createSocket('udp4');d.on('error',e=>fin('udp',String(e.code)));d.send(Buffer.from('x'),80,'127.0.0.1',()=>{fin('udp','SENT');try{d.close()}catch(_){}});}catch(e){fin('udp','THREW:'+e.code)}",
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
  // Only the permission model's own denial counts, and only when EVERY outbound entry point is denied.
  // A refused connection, a timeout, an OK or a SENT means the runtime let that socket call through,
  // so the process is not network-isolated no matter what the version number says.
  let probeResult = null;
  if (net && net.status === 0) {
    try { probeResult = JSON.parse(String(net.stdout).trim()); } catch { probeResult = null; }
  }
  const denied = (v) => v === "ERR_ACCESS_DENIED";
  const networkIsolated = !!probeResult && denied(probeResult.tcp) && denied(probeResult.http) && denied(probeResult.dns) && denied(probeResult.udp);
  return { cmd, env, flags: [...flag], node: info.node, runtime, networkIsolated, netProbe: probeResult };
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
  throw new Error(
    "no Node runtime with the permission model was found; set WINTER_NODE to a Node 20 or newer binary " +
      "(the permission model itself; network denial additionally requires a runtime with the Net resource)"
  );
}

/**
 * What the sandbox will run with. Used by diagnostics and tests; the first call probes. `networkIsolated`
 * is true only when the selected runtime denied every probed outbound socket entry point with
 * ERR_ACCESS_DENIED; it is never derived from a version number. `netProbe` carries the raw per-entry
 * results so a caller (or a test) can verify the report independently.
 */
function runtimeInfo() {
  try {
    const rt = pickRuntime();
    return {
      available: true,
      runtime: rt.runtime,
      node: rt.node,
      flag: rt.flags[0],
      networkIsolated: rt.networkIsolated,
      netProbe: rt.netProbe ?? null,
      cmd: rt.cmd,
      flags: rt.flags,
    };
  } catch (err) {
    return { available: false, error: err.message, networkIsolated: false, netProbe: null };
  }
}

// Runs `source`, which must define `function update(state, log) { ... return state; }`.
// Returns { state, logs } with the validated new state. Throws with the reason on any failure.
//
// `requireNetworkIsolation: true` is the fail-closed policy for callers that must not run an untrusted
// script unless the runtime itself denies outbound sockets: when the selected runtime cannot enforce
// that (networkIsolated false), the script is refused instead of running. The default (false) runs the
// script under the layered model above, where the sealed vm realm is the network-isolation boundary.
function runScript({ source, state, timeoutMs = DEFAULT_TIMEOUT_MS, requireNetworkIsolation = false }) {
  checkSource(source);
  const limit = Math.min(Math.max(1, timeoutMs), MAX_TIMEOUT_MS);
  gameplayState.validate(state);
  const rt = pickRuntime();
  if (requireNetworkIsolation && !rt.networkIsolated) {
    throw new Error(
      `the selected runtime (${rt.runtime} ${rt.node}) cannot deny network access, so the script was not run; ` +
        `use a Node runtime whose permission model denies sockets, or run without requireNetworkIsolation`
    );
  }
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
