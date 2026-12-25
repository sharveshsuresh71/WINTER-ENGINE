// End-to-end check of the engine's generation tools. Starts the Chatterbox and TRELLIS workers
// (fake backends) and a fake ACE-Step server, then calls the MCP tool path against a temp project.
// Verifies the files land under assets/generated and that unsafe names are refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callTool } from "../src/mcp.js";
import { generateSpeech, generateMusic, generateModel3D, serviceConfig } from "../src/generation/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);

function pythonAvailable() {
  try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
}

function startPython(script, env, marker) {
  const proc = spawn("python3", [resolve(root, script)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const port = new Promise((ok, fail) => {
    let buf = "";
    proc.stdout.on("data", d => { buf += d; const m = buf.match(new RegExp(marker + " (\\d+)")); if (m) ok(Number(m[1])); });
    proc.on("exit", c => fail(new Error(`${script} exited ${c}`)));
  });
  return { proc, port };
}

function fakeAce() {
  const polls = new Map();
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (code, body, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
    let raw = ""; req.on("data", c => (raw += c)); req.on("end", () => {
      if (req.method === "POST" && url.pathname === "/release_task") return send(200, { data: { task_id: "t1" } });
      if (req.method === "POST" && url.pathname === "/query_result") {
        const id = JSON.parse(raw).task_id_list[0];
        const n = (polls.get(id) ?? 0) + 1; polls.set(id, n);
        if (n < 2) return send(200, { data: [{ task_id: id, status: 0 }] });
        return send(200, { data: [{ task_id: id, status: 1, result: JSON.stringify([{ file: "/v1/audio?path=%2Ftmp%2Ft1.mp3", seed_value: 9 }]) }] });
      }
      if (req.method === "GET" && url.pathname === "/v1/audio") return send(200, Buffer.from(MP3), "audio/mpeg");
      send(404, { error: "nf" });
    });
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

const skip = !pythonAvailable() && "python3 not found";

test("speech, music and 3D tools write files into the project and the MCP path returns them", { skip, timeout: 120000 }, async (t) => {
  const chat = startPython("services/chatterbox/worker.py", { CHATTERBOX_BACKEND: "fake", CHATTERBOX_PORT: "0" }, "listening");
  const trel = startPython("services/trellis/worker.py", { TRELLIS_BACKEND: "fake", TRELLIS_PORT: "0" }, "listening");
  t.after(() => { chat.proc.kill(); trel.proc.kill(); });
  const ace = await fakeAce();
  t.after(() => ace.close());

  const cfg = {
    speech: `http://127.0.0.1:${await chat.port}`,
    music: `http://127.0.0.1:${ace.address().port}`,
    model3d: `http://127.0.0.1:${await trel.port}`,
  };
  const project = await mkdtemp(join(tmpdir(), "winter-gen-"));
  await mkdir(join(project, "assets"), { recursive: true });
  await writeFile(join(project, "assets", "ref.png"), PNG);

  const speech = await generateSpeech(project, { text: "Hello from WINTER.", out: "intro.wav" }, cfg);
  assert.equal(speech.path, "assets/generated/intro.wav");
  const wav = await readFile(join(project, speech.path));
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");

  const music = await generateMusic(project, { prompt: "calm piano", duration: 30, seed: 9 }, cfg);
  assert.match(music.path, /^assets\/generated\/music-\d+\.mp3$/);
  assert.deepEqual(Array.from(await readFile(join(project, music.path))), Array.from(MP3));

  const model = await generateModel3D(project, { image: "assets/ref.png", out: "rock" }, cfg);
  assert.equal(model.path, "assets/generated/rock.glb");
  const glb = await readFile(join(project, model.path));
  assert.equal(glb.subarray(0, 4).toString("ascii"), "glTF");

  // Through the MCP tool path that AI front-ends use. The tool reads service addresses from the environment.
  const saved = { ...process.env };
  Object.assign(process.env, { WINTER_CHATTERBOX_URL: cfg.speech, WINTER_ACESTEP_URL: cfg.music, WINTER_TRELLIS_URL: cfg.model3d });
  t.after(() => { for (const k of ["WINTER_CHATTERBOX_URL", "WINTER_ACESTEP_URL", "WINTER_TRELLIS_URL"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  const viaMcp = await callTool(project, "winter_generate_speech", { text: "via tool" });
  assert.match(viaMcp.path, /^assets\/generated\/speech-\d+\.wav$/);
  await stat(join(project, viaMcp.path));
});

test("a service that is not configured fails with the variable to set", async () => {
  const project = await mkdtemp(join(tmpdir(), "winter-gen-"));
  await assert.rejects(generateSpeech(project, { text: "hi" }, { speech: null }), /WINTER_CHATTERBOX_URL/);
});

test("output names that try to leave the generated folder are refused", async () => {
  const project = await mkdtemp(join(tmpdir(), "winter-gen-"));
  const cfg = { speech: "http://127.0.0.1:1" };
  await assert.rejects(generateSpeech(project, { text: "x", out: "../../escape.wav" }, cfg), /plain file name/);
  await assert.rejects(generateSpeech(project, { text: "x", out: "sub/dir.wav" }, cfg), /plain file name/);
});

test("the environment chooses which services are configured", () => {
  const cfg = serviceConfig({ WINTER_CHATTERBOX_URL: "http://a:1" });
  assert.equal(cfg.speech, "http://a:1");
  assert.equal(cfg.music, null);
  assert.equal(cfg.model3d, null);
});
