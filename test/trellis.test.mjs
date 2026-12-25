// Contract tests: start the real worker with the fake backend, drive it with the WINTER client.
// No GPU, model or network download. The real TRELLIS.2 backend is not covered; its GLB export is unimplemented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TrellisClient, TrellisError } from "../src/integrations/trellis/client.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const worker = resolve(root, "services/trellis/worker.py");
// 1x1 PNG
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));

function pythonAvailable() {
  try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
}

async function startWorker(t) {
  const proc = spawn("python3", [worker], {
    env: { ...process.env, TRELLIS_BACKEND: "fake", TRELLIS_PORT: "0" },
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
  return new TrellisClient({ baseUrl: `http://127.0.0.1:${port}`, pollMs: 10 });
}

const skip = !pythonAvailable() && "python3 not found";

test("health reports the fake backend", { skip }, async (t) => {
  const client = await startWorker(t);
  assert.deepEqual(await client.health(), { ok: true, backend: "fake" });
});

test("generate returns a valid glTF 2.0 binary", { skip }, async (t) => {
  const client = await startWorker(t);
  const glb = await client.generate({ image: PNG, seed: 7 });
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.equal(Buffer.from(glb.subarray(0, 4)).toString("ascii"), "glTF", "magic");
  assert.equal(dv.getUint32(4, true), 2, "glTF version 2");
  assert.equal(dv.getUint32(8, true), glb.byteLength, "header length matches the file");
});

test("a non-image upload is rejected before a job is queued", { skip }, async (t) => {
  const client = await startWorker(t);
  const notImage = new TextEncoder().encode("this is just text");
  await assert.rejects(client.submit({ image: notImage }), err => err instanceof TrellisError && err.status === 400);
});

test("a failed generation surfaces the backend error", { skip }, async (t) => {
  const client = await startWorker(t);
  const failing = new Uint8Array([...PNG, ...new TextEncoder().encode("FAIL")]);
  await assert.rejects(client.generate({ image: failing }), /3D generation failed: fake backend asked to fail/);
});

test("an unknown job id returns 404", { skip }, async (t) => {
  const client = await startWorker(t);
  await assert.rejects(client.wait("does-not-exist"), err => err instanceof TrellisError && err.status === 404);
});
