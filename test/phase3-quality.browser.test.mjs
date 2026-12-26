// Phase 3: the quality render scale must change the real WebGL2 backing store in Chromium.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript" };

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const path = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!path.startsWith(root)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404); res.end("not found"); }
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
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

test("render scale changes the WebGL2 backing store and restores", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/test/harness/phase3.html`, { waitUntil: "load" });
  await page.waitForFunction("window.phase3Ready === true", { timeout: 120000 });
  const r = await page.evaluate(() => window.phase3);
  assert.equal(r.error, undefined, r.error);
  assert.ok(r.before[0] >= 2 && r.before[1] >= 2);
  assert.deepEqual(r.half, [Math.floor(r.before[0] * 0.5), Math.floor(r.before[1] * 0.5)]);
  assert.deepEqual(r.restored, r.before);
  assert.equal(r.low.renderScale, 0.75);
  assert.equal(r.low.shadowSize, null, "low preset has no shadow map");
  assert.equal(r.high.shadowSize, 2048, "high preset allocates a 2048 shadow map");
  assert.equal(r.high.renderScale, 1);
  assert.equal(r.high.lod, 350);
  assert.equal(r.high.particles, 10000);
  assert.equal(r.high.bloomRequested, true);
  assert.equal(r.shadowReused, true, "same-size preset reuses the shadow map");
  assert.equal(r.lowAfterHighShadowNull, true, "dropping shadows releases the map");
  assert.equal(r.entityCount, 1, "engine ops result loads into the ECS in the browser");
});
