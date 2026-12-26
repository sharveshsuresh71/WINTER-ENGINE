// Loads test/fixtures/two-tris.glb through the Babylon.js bridge in headless Chromium and checks
// the imported vertex and index counts against the counts recorded in the file's own glTF JSON.
// Counts come from the file, not from a hard-coded number, so the test holds if the fixture changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary", ".wasm": "application/wasm" };

function serve() {
  const server = createServer(async (req, res) => {
    if (new URL(req.url, "http://x").pathname === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    try {
      const path = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!path.startsWith(root)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404); res.end("not found"); }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function launchBrowser() {
  if (process.env.CHROME_PATH) {
    return puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true,
      args: [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  }
  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({ executablePath: await chromium.executablePath(), headless: true,
    args: [...chromium.args, "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
}

// Reads the glTF JSON chunk of a GLB and sums the POSITION and index accessor counts over every primitive.
async function expectedCounts(path) {
  const buf = await readFile(path);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  let vertices = 0, indices = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      vertices += gltf.accessors[prim.attributes.POSITION].count;
      if (prim.indices !== undefined) indices += gltf.accessors[prim.indices].count;
    }
  }
  return { vertices, indices };
}

test("two-tris.glb imports through the Babylon bridge with the file's vertex and index counts", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/test/fixtures/babylon-bridge.html`, { waitUntil: "load" });
  await page.waitForFunction("window.babylonBridge && window.babylonBridge.ready === true", { timeout: 180000 });
  const result = await page.evaluate(() => window.babylonBridge);

  assert.equal(result.error, undefined, `bridge import failed: ${result.error}`);
  assert.equal(result.version, "9.40.0", "bridge reports the pinned Babylon version");
  assert.ok(result.meshes.length > 0, "at least one mesh imported");

  const expected = await expectedCounts(join(root, "test/fixtures/two-tris.glb"));
  const got = result.meshes.reduce((a, m) => ({ vertices: a.vertices + m.vertices, indices: a.indices + m.indices }), { vertices: 0, indices: 0 });
  assert.equal(got.vertices, expected.vertices, "imported vertex count matches the file");
  assert.equal(got.indices, expected.indices, "imported index count matches the file");
  assert.deepEqual(errors, [], "no page errors");
});
