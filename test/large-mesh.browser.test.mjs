// Draws a 67,600-vertex mesh (32-bit indices) in headless Chromium: no GL errors, and the
// surface covers a large part of the frame. A 16-bit index path would fail or draw nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".glb": "model/gltf-binary" };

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

test("a mesh over 65,536 vertices draws with 32-bit indices and no GL errors", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/examples/large-mesh/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });

  const stats = await page.evaluate(() => window.largeMesh.stats());
  assert.equal(stats.vertices, 67600, "vertex count");
  assert.equal(stats.indexBytes, 4, "indices are 32-bit");
  assert.equal(stats.triangles, 259 * 259 * 2, "triangle count");
  assert.deepEqual(stats.glErrors, [], "no WebGL errors during draw");

  const frame = await page.evaluate(() => window.largeMesh.pixels());
  let surface = 0;
  for (let i = 0; i < frame.data.length; i += 4) {
    const r = frame.data[i], g = frame.data[i + 1], b = frame.data[i + 2];
    const sky = Math.abs(r - 133) < 8 && Math.abs(g - 184) < 8 && Math.abs(b - 230) < 8;
    if (!sky) surface++;
  }
  const fraction = surface / (frame.w * frame.h);
  assert.ok(fraction > 0.05, `surface covers ${(fraction * 100).toFixed(1)}% of the frame (expected > 5%; measured 11.4% on the reference run)`);
  assert.deepEqual(errors, [], "no page or console errors");
});
