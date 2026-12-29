// Gameplay state (checkpoints, respawn, inventory, quests, flags, save slots) and the script sandbox
// (timeouts, refused constructs, no host access, validated results).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const gs = require("../desktop-electron/backend/gameplay-state.cjs");
const sandbox = require("../desktop-electron/backend/script-sandbox.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-gp-${tag}-`));

// ---- Task 10: gameplay state ----

test("a new state is empty and valid", () => {
  const s = gs.emptyState();
  assert.deepEqual(gs.validate(s), s);
  assert.equal(gs.respawnPoint(s, [1, 2, 3]).join(","), "1,2,3", "no checkpoint: the scene start is used");
});

test("a checkpoint sets where the player respawns", () => {
  let s = gs.setCheckpoint(gs.emptyState(), "bridge", [4, 0, -2]);
  assert.deepEqual(gs.respawnPoint(s), [4, 0, -2]);
  s = gs.setCheckpoint(s, "tower", [9, 3, 9]);
  assert.equal(s.checkpoint.id, "tower");
  assert.throws(() => gs.setCheckpoint(s, "Bad Name", [0, 0, 0]), /checkpoint id/);
  assert.throws(() => gs.setCheckpoint(s, "x", [0, NaN, 0]), /three numbers/);
});

test("inventory adds, removes and refuses to go negative", () => {
  let s = gs.addItem(gs.emptyState(), "coin", 3);
  s = gs.addItem(s, "coin");
  assert.equal(s.inventory.coin, 4);
  s = gs.removeItem(s, "coin", 4);
  assert.equal(s.inventory.coin, undefined, "an empty stack is removed");
  assert.throws(() => gs.removeItem(s, "coin"), /not enough coin/);
  assert.throws(() => gs.addItem(s, "coin", 0), /positive whole number/);
  assert.throws(() => gs.addItem(s, "coin", 1.5), /positive whole number/);
});

test("quests start, progress and complete, in order, and refuse invalid steps", () => {
  let s = gs.startQuest(gs.emptyState(), "find_key");
  s = gs.advanceQuest(s, "find_key", 2);
  assert.deepEqual(s.quests.find_key, { status: "active", progress: 2 });
  s = gs.completeQuest(s, "find_key");
  assert.equal(s.quests.find_key.status, "complete");
  assert.throws(() => gs.startQuest(s, "find_key"), /already started/);
  assert.throws(() => gs.advanceQuest(s, "find_key"), /already complete/);
  assert.throws(() => gs.completeQuest(s, "find_key"), /already complete/);
  assert.throws(() => gs.advanceQuest(s, "nope"), /has not started/);
});

test("flags are true or false only", () => {
  const s = gs.setFlag(gs.emptyState(), "door_open", true);
  assert.equal(s.flags.door_open, true);
  assert.throws(() => gs.setFlag(s, "door_open", "yes"), /true or false/);
});

test("a state read from a save file is validated, and a damaged file is reported", () => {
  const root = join(tempDir("save"), "game");
  project.createProject(root, "Save Game");
  let s = gs.addItem(gs.emptyState(), "key", 1);
  s = gs.setCheckpoint(s, "start", [0, 0, 0]);
  gs.writeSave(root, "slot1", s);
  assert.deepEqual(gs.readSave(root, "slot1"), s);
  assert.deepEqual(gs.listSaves(root), ["slot1"]);
  writeFileSync(gs.slotFile(root, "slot1"), "{ broken");
  assert.throws(() => gs.readSave(root, "slot1"), /damaged/);
  writeFileSync(gs.slotFile(root, "slot1"), JSON.stringify({ formatVersion: 1, state: { formatVersion: 1, inventory: { coin: -1 }, quests: {}, flags: {}, checkpoint: null } }));
  assert.throws(() => gs.readSave(root, "slot1"), /positive whole count/);
  assert.throws(() => gs.readSave(root, "missing"), /no save in slot/);
});

test("save slot names cannot leave the saves folder", () => {
  const root = join(tempDir("slot"), "game");
  project.createProject(root, "Slot Game");
  assert.throws(() => gs.writeSave(root, "../../escape", gs.emptyState()), /save slot id/);
  assert.throws(() => gs.slotFile(root, "a/b"), /save slot id/);
});

test("saves go through the command table", () => {
  const root = join(tempDir("cmd"), "game");
  project.createProject(root, "Cmd Game");
  const invoke = createInvoker({ settingsPath: join(tempDir("s"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  invoke("gameplay_save_write", { path: root, slot: "auto", state: gs.addItem(gs.emptyState(), "gem", 2) });
  assert.equal(invoke("gameplay_save_read", { path: root, slot: "auto" }).inventory.gem, 2);
  assert.deepEqual(invoke("gameplay_save_list", { path: root }), ["auto"]);
});

// ---- Task 11: scripting security ----

const update = (body) => `function update(state, log) { ${body} }`;

test("a script changes a copy of the state and the change comes back validated", () => {
  const state = gs.addItem(gs.emptyState(), "coin", 1);
  const out = sandbox.runScript({ source: update("state.inventory.coin = state.inventory.coin + 4; log('gained'); return state;"), state });
  assert.equal(out.state.inventory.coin, 5);
  assert.deepEqual(out.logs, ["gained"]);
  assert.equal(state.inventory.coin, 1, "the host's state is not changed");
});

test("an endless loop is stopped at the time limit", () => {
  assert.throws(
    () => sandbox.runScript({ source: update("while (true) {} return state;"), state: gs.emptyState(), timeoutMs: 50 }),
    /ran longer than 50 ms/
  );
});

test("a script cannot reach require, process, the file system or the network", () => {
  for (const bad of ["require('fs')", "process.exit(1)", "globalThis.x = 1", "fetch('http://x')", "eval('1')", "new Function('return 1')()", "child_process.exec('ls')", "Buffer.from('x')", "setTimeout(() => {}, 1)"]) {
    assert.throws(() => sandbox.runScript({ source: update(`${bad}; return state;`), state: gs.emptyState() }), /may not use/, bad);
  }
});

test("a script that returns an invalid state is refused by the host", () => {
  assert.throws(
    () => sandbox.runScript({ source: update("state.inventory.coin = -3; return state;"), state: gs.emptyState() }),
    /positive whole count/
  );
});

test("a script without update(), or one that throws, is refused with the reason", () => {
  assert.throws(() => sandbox.runScript({ source: "var x = 1;", state: gs.emptyState() }), /must define update/);
  assert.throws(() => sandbox.runScript({ source: update("throw new Error('boom');"), state: gs.emptyState() }), /boom/);
});

test("the script's log is bounded", () => {
  const out = sandbox.runScript({ source: update("for (let i = 0; i < 500; i++) log('line', i); return state;"), state: gs.emptyState() });
  assert.equal(out.logs.length, 100);
});

test("a script that is empty or too long is refused before it runs", () => {
  assert.throws(() => sandbox.runScript({ source: "", state: gs.emptyState() }), /empty/);
  assert.throws(() => sandbox.runScript({ source: "x".repeat(20001), state: gs.emptyState() }), /longer than/);
});

test("the sandbox runs through the command table", () => {
  const invoke = createInvoker({ settingsPath: join(tempDir("sc"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  const res = invoke("script_run", { source: update("state.flags.ran = true; return state;"), state: gs.emptyState() });
  assert.equal(res.state.flags.ran, true);
});

// ---- Task 11, process isolation (the sandbox runs each script in its own permission-limited process) ----
import { spawnSync } from "node:child_process";
const RUNNER = require("../desktop-electron/backend/script-sandbox.cjs").RUNNER;
const runnerRun = (source, state = gs.emptyState()) =>
  JSON.parse(spawnSync(process.execPath, ["--permission", `--allow-fs-read=${RUNNER}`, RUNNER],
    { input: JSON.stringify({ source, state, timeoutMs: 500 }), encoding: "utf8" }).stdout);

// An independent copy of the sandbox's socket probe, written here on purpose so the "does the runtime
// deny network?" test checks the sandbox's REPORT against what a runtime really does, instead of
// trusting the sandbox's own probe or a version number. Prints one JSON object and exits.
const NET_PROBE = [
  "const net=require('net'),http=require('http'),dns=require('dns'),dgram=require('dgram');",
  "const r={tcp:null,http:null,dns:null,udp:null};let left=4;",
  "const fin=(k,v)=>{if(r[k]!==null)return;r[k]=v;if(--left===0){process.stdout.write(JSON.stringify(r));process.exit(0);}};",
  "setTimeout(()=>{process.stdout.write(JSON.stringify(r));process.exit(0);},1500);",
  "try{const s=net.connect(80,'127.0.0.1');s.on('error',e=>fin('tcp',String(e.code)));s.on('connect',()=>{fin('tcp','CONNECTED');try{s.destroy()}catch(_){}});}catch(e){fin('tcp','THREW:'+e.code)}",
  "try{const q=http.get({host:'127.0.0.1',port:80,timeout:1200},()=>fin('http','OK'));q.on('error',e=>fin('http',String(e.code)));q.on('timeout',()=>{fin('http','TIMEOUT');try{q.destroy()}catch(_){}});}catch(e){fin('http','THREW:'+e.code)}",
  "try{dns.lookup('localhost',(e)=>fin('dns',e?String(e.code):'OK'));}catch(e){fin('dns','THREW:'+e.code)}",
  "try{const d=dgram.createSocket('udp4');d.on('error',e=>fin('udp',String(e.code)));d.send(Buffer.from('x'),80,'127.0.0.1',()=>{fin('udp','SENT');try{d.close()}catch(_){}});}catch(e){fin('udp','THREW:'+e.code)}",
].join("");
const probeDeniesNetwork = (cmd, flags) => {
  const res = spawnSync(cmd, [...flags, "-e", NET_PROBE], { encoding: "utf8", timeout: 8000, windowsHide: true });
  try {
    const r = JSON.parse(String(res.stdout).trim());
    return r.tcp === "ERR_ACCESS_DENIED" && r.http === "ERR_ACCESS_DENIED" && r.dns === "ERR_ACCESS_DENIED" && r.udp === "ERR_ACCESS_DENIED";
  } catch {
    return false;
  }
};

test("a memory bomb stops the script's process, and the editor is not taken down", () => {
  assert.throws(
    () => sandbox.runScript({ source: update("const a = []; for (;;) a.push(new Array(200000).fill(1)); return state;"), state: gs.emptyState(), timeoutMs: 2000 }),
    /ran out of memory|crashed|longer than/
  );
});

test("even when the static check is bypassed, building code from a string is refused", () => {
  // The context forbids code generation from strings, so the realm trick (a Function built from text)
  // stops with an error before any host object could be reached.
  const out = runnerRun(update("log([].constructor.constructor('return typeof process')()); return state;"));
  assert.equal(out.ok, false);
  assert.match(out.error, /Code generation from strings disallowed/);
});

test("the runner process itself cannot read a file it was not given", () => {
  const out = runnerRun(update("var r = 'x'; return state;"));
  assert.equal(out.ok, true);
  // Direct check: the permission model denies a read the runner did not allow.
  const probe = spawnSync(process.execPath, ["--permission", "-e", "try{require('fs').readFileSync('/etc/hostname');console.log('read')}catch(e){console.log(e.code)}"], { encoding: "utf8" });
  assert.equal(probe.stdout.trim(), "ERR_ACCESS_DENIED");
});

test("a script with an endless loop is stopped and reported with the time limit", () => {
  const out = runnerRun(update("while (true) {} return state;"));
  assert.equal(out.ok, false);
  assert.match(out.error, /ran longer than 500 ms/);
});

test("a script cannot escape the sandbox through a host function or object constructor", () => {
  // Regression: the old runner passed a host `log` function and host state object into the vm context.
  // `log.constructor.constructor` was the host Function and let the script run `process.exit` or worse.
  for (const source of [
    "var p = log.constructor.constructor('return process')(); log(p.version); return state;",
    "var p = ({}).constructor.constructor('return process')(); log(p.version); return state;",
    "var p = log.constructor.constructor('return process')().permission; log(String(p)); return state;",
  ]) {
    const out = runnerRun(update(source));
    assert.equal(out.ok, false, "the escape must not run");
    assert.match(out.error, /Code generation from strings disallowed/);
  }
});

test("the script realm exposes no network API and the sandbox never grants network access", () => {
  // The version-independent isolation boundary: the vm realm the runner executes in has no network or
  // Node APIs at all, so a gameplay script has no way to open a socket whatever the host Node version.
  // Probed through the real runner: runnerRun talks to script-runner.cjs directly (bypassing the host's
  // static source check), so this examines the realm itself rather than the source filter.
  const out = runnerRun(
    update("log(JSON.stringify({ fetch: typeof fetch, require: typeof require, process: typeof process, net: typeof net, http: typeof http, dns: typeof dns, dgram: typeof dgram, xmlhttp: typeof XMLHttpRequest, ws: typeof WebSocket })); return state;")
  );
  assert.equal(out.ok, true, out.error);
  const realm = JSON.parse(out.logs[0]);
  assert.ok(Object.keys(realm).length >= 9, "the probe must cover every network entry point");
  for (const [name, type] of Object.entries(realm)) {
    assert.equal(type, "undefined", `the sandbox realm must not expose ${name}`);
  }
  // The child process is always started under the permission model and is never granted network access.
  const sandboxSource = readFileSync(new URL("../desktop-electron/backend/script-sandbox.cjs", import.meta.url), "utf8");
  assert.match(sandboxSource, /"--permission"/);
  assert.ok(!/--allow-net/.test(sandboxSource.replace(/\/\/.*$/gm, "")), "the sandbox must never pass --allow-net");
});

test("the permission model denies spawning processes and worker threads from the runner", () => {
  // Defence in depth beneath the sealed realm: even if code reached Node's module system inside the
  // runner process, the permission model (started with no --allow-child-process / --allow-worker)
  // denies spawning a child process and starting a worker thread.
  const cp = spawnSync(
    process.execPath,
    ["--permission", "-e", "try { require('child_process').execSync('echo hi'); console.log('spawned'); } catch (e) { console.log(e.code); }"],
    { encoding: "utf8", timeout: 10000 }
  );
  assert.equal(cp.stdout.trim(), "ERR_ACCESS_DENIED", "child_process spawn must be denied");
  const wt = spawnSync(
    process.execPath,
    ["--permission", "-e", "try { new (require('worker_threads').Worker)(require('node:path').join(process.cwd(), 'winter-no-such-worker.js')); console.log('started'); } catch (e) { console.log(e.code); }"],
    { encoding: "utf8", timeout: 10000 }
  );
  assert.equal(wt.stdout.trim(), "ERR_ACCESS_DENIED", "worker_threads must be denied");
});

test("the sandbox picks a permission-model runtime and reports socket denial truthfully, not by version", () => {
  // The permission model's network coverage is runtime-dependent: the `Net` resource only exists in
  // recent Node (verified on Node 26), while Node 22 LTS, Node 24 and Electron 33's bundled Node 20.18
  // restrict the file system, child processes and workers but NOT sockets. So this test never guesses
  // from a version number. It requires runtimeInfo().networkIsolated to equal what the chosen runtime
  // really does, proven by an independent probe of that exact runtime. The same assertion holds on a
  // Node that denies sockets and one that does not; a fabricated or version-derived report fails it.
  const info = sandbox.runtimeInfo();
  assert.equal(info.available, true, JSON.stringify(info));
  assert.ok(["--permission", "--experimental-permission"].includes(info.flag), `unexpected permission flag ${info.flag}`);
  assert.match(info.node, /^\d+\.\d+\.\d+/);
  assert.ok(info.cmd && Array.isArray(info.flags) && info.flags.length > 0, "runtimeInfo must expose the chosen runtime so the report can be checked independently");
  const reallyDenies = probeDeniesNetwork(info.cmd, info.flags);
  assert.equal(
    info.networkIsolated,
    reallyDenies,
    `runtimeInfo reported networkIsolated=${info.networkIsolated}, but an independent probe of ${info.cmd} ${info.flags.join(" ")} shows ${reallyDenies}`
  );
  // The raw per-entry results must be present and internally consistent with the boolean.
  if (info.netProbe) {
    for (const entry of ["tcp", "http", "dns", "udp"]) {
      assert.ok(entry in info.netProbe, `netProbe must report the ${entry} entry point`);
    }
    const allDenied = ["tcp", "http", "dns", "udp"].every((k) => info.netProbe[k] === "ERR_ACCESS_DENIED");
    assert.equal(info.networkIsolated, allDenied, "networkIsolated must be true only when every entry point is denied");
  }
});

test("runScript fails closed when network isolation is required but the runtime cannot provide it", () => {
  // The strict policy for callers that must not run an untrusted script unless the runtime itself
  // denies sockets. On a runtime that denies sockets the strict run proceeds; on one that cannot, it
  // refuses instead of silently running an unisolated script. Either way the policy is enforced.
  const info = sandbox.runtimeInfo();
  const src = update("state.flags.ran = true; return state;");
  if (info.networkIsolated) {
    const out = sandbox.runScript({ source: src, state: gs.emptyState(), requireNetworkIsolation: true });
    assert.equal(out.state.flags.ran, true, "with network isolation available the strict run must work");
  } else {
    assert.throws(
      () => sandbox.runScript({ source: src, state: gs.emptyState(), requireNetworkIsolation: true }),
      /cannot deny network access/,
      "without runtime network denial the strict run must refuse, not run unisolated"
    );
  }
});

test("the runner rejects a result larger than the output cap", () => {
  const big = runnerRun(update("state.flags.big = true; state.extra = 'x'.repeat(3000000); return state;"));
  assert.equal(big.ok, false);
  assert.match(big.error, /larger than|unreadable|invalid|flag/);
});
