// Contract tests for the ComfyUI HTTP client, run against a fake server that follows the documented
// routes. No GPU or models are needed. The live test at the bottom runs only when COMFYUI_URL is set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ComfyUIClient, ComfyUIError } from "../src/integrations/comfyui/client.mjs";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

// mode: "ok" | "invalid" | "fails" | "never"
function fakeServer(mode) {
  const jobs = new Map();
  let polls = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const json = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.method === "GET" && url.pathname === "/system_stats") return json(200, { system: { os: "fake" } });
    if (req.method === "POST" && url.pathname === "/prompt") {
      let raw = "";
      req.on("data", c => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw);
        if (mode === "invalid") return json(400, { error: { message: "Prompt has no properties" }, node_errors: { "3": { errors: ["bad"] } } });
        const id = "job-" + (jobs.size + 1);
        jobs.set(id, body);
        json(200, { prompt_id: id, number: jobs.size });
      });
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith("/history/")) {
      const id = decodeURIComponent(url.pathname.slice("/history/".length));
      if (!jobs.has(id)) return json(200, {});
      polls++;
      if (mode === "never") return json(200, {});
      if (mode === "fails") return json(200, { [id]: { status: { status_str: "error", completed: false, messages: [["execution_error", { node_id: "5" }]] }, outputs: {} } });
      if (polls < 2) return json(200, {});
      return json(200, { [id]: { status: { status_str: "success", completed: true }, outputs: { "9": { images: [{ filename: "out_00001_.png", subfolder: "", type: "output" }] } } } });
    }
    if (req.method === "GET" && url.pathname === "/view") {
      if (url.searchParams.get("filename") !== "out_00001_.png" || url.searchParams.get("type") !== "output") return json(404, {});
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(Buffer.from(PNG));
    }
    json(404, { error: "not found" });
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

const workflow = { "9": { class_type: "SaveImage", inputs: {} } };

test("health reads system stats from the server", async (t) => {
  const server = await fakeServer("ok");
  t.after(() => server.close());
  const client = new ComfyUIClient({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  assert.equal((await client.health()).system.os, "fake");
});

test("runForImages queues a workflow, waits for it, and downloads the image bytes", async (t) => {
  const server = await fakeServer("ok");
  t.after(() => server.close());
  const client = new ComfyUIClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5 });
  const images = await client.runForImages(workflow);
  assert.equal(images.length, 1);
  assert.equal(images[0].filename, "out_00001_.png");
  assert.deepEqual(Array.from(images[0].bytes), Array.from(PNG), "downloaded bytes match the server's file");
});

test("a rejected workflow throws with the server's node errors", async (t) => {
  const server = await fakeServer("invalid");
  t.after(() => server.close());
  const client = new ComfyUIClient({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  await assert.rejects(client.runForImages(workflow), err => {
    assert.ok(err instanceof ComfyUIError);
    assert.deepEqual(err.nodeErrors, { "3": { errors: ["bad"] } });
    return true;
  });
});

test("a workflow that fails while running throws with the server's messages", async (t) => {
  const server = await fakeServer("fails");
  t.after(() => server.close());
  const client = new ComfyUIClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5 });
  await assert.rejects(client.runForImages(workflow), err => {
    assert.ok(err instanceof ComfyUIError);
    assert.match(err.message, /error while running/);
    return true;
  });
});

test("waiting gives up after the timeout", async (t) => {
  const server = await fakeServer("never");
  t.after(() => server.close());
  const client = new ComfyUIClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, pollMs: 5, timeoutMs: 100 });
  await assert.rejects(client.runForImages(workflow), /timed out/);
});

test("an unreachable server fails the health check", async () => {
  const client = new ComfyUIClient({ baseUrl: "http://127.0.0.1:1" });
  await assert.rejects(client.health());
});

// Live check against a ComfyUI server the user runs themselves. Skipped unless COMFYUI_URL is set.
// The workflow is minimal: set COMFYUI_WORKFLOW to a path of an API-format JSON graph that saves an image.
test("live: runs a workflow on a real ComfyUI server", { skip: !process.env.COMFYUI_URL || !process.env.COMFYUI_WORKFLOW }, async () => {
  const { readFile } = await import("node:fs/promises");
  const graph = JSON.parse(await readFile(process.env.COMFYUI_WORKFLOW, "utf8"));
  const client = new ComfyUIClient({ baseUrl: process.env.COMFYUI_URL });
  const images = await client.runForImages(graph);
  assert.ok(images.length > 0, "the workflow produced at least one image");
});
