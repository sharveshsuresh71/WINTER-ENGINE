// Contract tests: start the real worker with the fake backend, then drive it with the WINTER client.
// No model, GPU or network download is needed. The real backend is not covered here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ChatterboxClient, ChatterboxError } from "../src/integrations/chatterbox/client.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const worker = resolve(root, "services/chatterbox/worker.py");

function pythonAvailable() {
  try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
}

async function startWorker(t) {
  const proc = spawn("python3", [worker], {
    env: { ...process.env, CHATTERBOX_BACKEND: "fake", CHATTERBOX_PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => proc.kill());
  const port = await new Promise((ok, fail) => {
    let buf = "";
    proc.stdout.on("data", d => {
      buf += d;
      const m = buf.match(/listening (\d+)/);
      if (m) ok(Number(m[1]));
    });
    proc.on("exit", code => fail(new Error(`worker exited with ${code}`)));
  });
  return new ChatterboxClient({ baseUrl: `http://127.0.0.1:${port}`, pollMs: 10 });
}

const skip = !pythonAvailable() && "python3 not found";

test("health reports the fake backend", { skip }, async (t) => {
  const client = await startWorker(t);
  assert.deepEqual(await client.health(), { ok: true, backend: "fake" });
});

test("synthesize returns a 16-bit mono WAV at the backend sample rate", { skip }, async (t) => {
  const client = await startWorker(t);
  const wav = await client.synthesize({ text: "Hello from WINTER." });
  const text = (a, b) => Buffer.from(wav.subarray(a, b)).toString("ascii");
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 12), "WAVE");
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(view.getUint16(20, true), 1, "PCM format");
  assert.equal(view.getUint16(22, true), 1, "mono");
  assert.equal(view.getUint32(24, true), 24000, "sample rate");
  assert.equal(view.getUint16(34, true), 16, "16 bits per sample");
  assert.ok(wav.byteLength > 44 + 1000, "contains audio samples");
});

test("empty text is rejected before a job is queued", { skip }, async (t) => {
  const client = await startWorker(t);
  await assert.rejects(client.submit({ text: "   " }), err => err instanceof ChatterboxError && err.status === 400);
});

test("a failed synthesis surfaces the backend error", { skip }, async (t) => {
  const client = await startWorker(t);
  await assert.rejects(client.synthesize({ text: "please FAIL" }), /synthesis failed: fake backend asked to fail/);
});

test("an unknown job id returns 404", { skip }, async (t) => {
  const client = await startWorker(t);
  await assert.rejects(client.wait("does-not-exist"), err => err instanceof ChatterboxError && err.status === 404);
});
