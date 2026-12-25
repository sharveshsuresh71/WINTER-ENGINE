// Contract tests: ACEStepClient against a fake server that follows ACE-Step 1.5's documented API.
// No GPU or model is needed. The live test at the bottom runs only when ACESTEP_URL is set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ACEStepClient, ACEStepError } from "../src/integrations/acestep/client.mjs";

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]); // "ID3" header bytes, enough for a contract check

// mode: "ok" | "fails" | "never" | "noTask"
function fakeServer(mode) {
  const tasks = new Map();
  let submitted = null;
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (code, body, type = "application/json") => {
      res.writeHead(code, { "content-type": type });
      res.end(type === "application/json" ? JSON.stringify(body) : body);
    };
    if (req.method === "POST" && url.pathname === "/release_task") {
      let raw = "";
      req.on("data", c => (raw += c));
      req.on("end", () => {
        submitted = JSON.parse(raw);
        if (mode === "noTask") return send(200, { code: 200, data: {} });
        const id = "task-1";
        tasks.set(id, 0);
        send(200, { code: 200, error: null, data: { task_id: id, status: "queued", queue_position: 1 } });
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/query_result") {
      let raw = "";
      req.on("data", c => (raw += c));
      req.on("end", () => {
        const id = JSON.parse(raw).task_id_list[0];
        const polls = (tasks.get(id) ?? 0) + 1;
        tasks.set(id, polls);
        if (mode === "never" || polls < 2) return send(200, { code: 200, data: [{ task_id: id, status: 0 }] });
        if (mode === "fails") return send(200, { code: 200, data: [{ task_id: id, status: 2, error: "out of memory" }] });
        send(200, { code: 200, data: [{ task_id: id, status: 1, result: JSON.stringify([{ file: "/v1/audio?path=%2Ftmp%2Ftask-1.mp3", seed_value: 42 }]) }] });
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/audio" && url.searchParams.get("path") === "/tmp/task-1.mp3") {
      return send(200, Buffer.from(MP3), "audio/mpeg");
    }
    send(404, { error: "not found" });
  });
  server.submitted = () => submitted;
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

test("generate submits a task, polls it to completion, and downloads the audio", async (t) => {
  const server = await fakeServer("ok");
  t.after(() => server.close());
  const client = new ACEStepClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5 });
  const out = await client.generate({ prompt: "calm lo-fi piano", duration: 30, format: "mp3", seed: 42 });
  assert.deepEqual(Array.from(out.audio), Array.from(MP3), "downloaded bytes match the server's file");
  assert.equal(out.format, "mp3");
  assert.equal(out.seed, 42);
  assert.equal(server.submitted().prompt, "calm lo-fi piano");
  assert.equal(server.submitted().audio_duration, 30);
  assert.equal(server.submitted().use_random_seed, false);
});

test("a failed task throws with the server's error", async (t) => {
  const server = await fakeServer("fails");
  t.after(() => server.close());
  const client = new ACEStepClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5 });
  await assert.rejects(client.generate({ prompt: "x" }), err => err instanceof ACEStepError && /out of memory/.test(err.message));
});

test("a submit with no task id is rejected", async (t) => {
  const server = await fakeServer("noTask");
  t.after(() => server.close());
  const client = new ACEStepClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5 });
  await assert.rejects(client.generate({ prompt: "x" }), /did not return a task id/);
});

test("waiting gives up after the timeout", async (t) => {
  const server = await fakeServer("never");
  t.after(() => server.close());
  const client = new ACEStepClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5, timeoutMs: 100 });
  await assert.rejects(client.generate({ prompt: "x" }), /timed out/);
});

test("an empty prompt is rejected before any request", async () => {
  const client = new ACEStepClient({ baseUrl: "http://127.0.0.1:1" });
  await assert.rejects(client.generate({ prompt: "  " }), /prompt is required/);
});

test("live: generates on a real ACE-Step server", { skip: !process.env.ACESTEP_URL }, async () => {
  const client = new ACEStepClient({ baseUrl: process.env.ACESTEP_URL, apiKey: process.env.ACESTEP_KEY, timeoutMs: 900000 });
  const out = await client.generate({ prompt: "short test tone", duration: 10, format: "mp3" });
  assert.ok(out.audio.byteLength > 1000, "returned audio bytes");
});
