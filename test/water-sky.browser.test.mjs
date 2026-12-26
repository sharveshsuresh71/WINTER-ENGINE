// Real WebGL 2 test for the Gerstner ocean and the raymarched cloud layer: loads a fixture page in
// headless Chromium, compiles both shaders, draws a frame, and checks GL errors, cloud pixels in
// the sky and blue water pixels at the bottom of the frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };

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

test("Gerstner ocean and cloud layer compile and draw in WebGL 2", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", e => pageErrors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/water-sky.html`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__result !== undefined, { timeout: 300000 });
  const r = await page.evaluate(() => window.__result);
  assert.deepEqual(pageErrors, [], "no page errors");
  assert.deepEqual(r.errors, [], `fixture errors: ${r.errors.join("; ")}`);
  assert.equal(r.glError, 0, "no GL error after drawing");
  assert.ok(r.changedSkyFraction > 0.02, `clouds visible in the sky (${(r.changedSkyFraction * 100).toFixed(1)}% of sky pixels changed)`);
  assert.ok(r.oceanBlueFraction > 0.5, `water is blue-dominant at the bottom of the frame (${(r.oceanBlueFraction * 100).toFixed(0)}%)`);
  assert.ok(Math.abs(r.waveHeightAtOrigin) < 5, "wave height is bounded");
});
