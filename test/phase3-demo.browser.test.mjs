// Phase 3: the quality preset drives shadows, LOD, grass, particles and the HUD in the live demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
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

test("demo applies each quality tier to shadows, LOD, grass and particles", { timeout: 600000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 400, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message)));
  await page.goto(`http://127.0.0.1:${port}/test/harness/demo.html`, { waitUntil: "load" });
  await page.waitForFunction("window.demoReady === true", { timeout: 180000 });
  const startErr = await page.evaluate(() => window.demoError);
  assert.equal(startErr, undefined, startErr);

  const results = {};
  for (const tier of ["low", "medium", "high", "ultra"]) {
    results[tier] = await page.evaluate((tier) => {
      const d = window.demo;
      d.setQuality(tier);
      for (let i = 0; i < 3; i++) d.renderFrame(1 / 30);
      return { stats: d.stats(), hud: d.hudText(), scale: d.renderer.getRenderScale(), post: d.renderer.postProcessInfo() };
    }, tier);
  }
  await mkdir(join(root, "test-output"), { recursive: true });
  await page.screenshot({ path: join(root, "test-output", "phase3-demo-ultra.png") });

  assert.equal(results.low.stats.shadows, false, "low has no shadow map");
  assert.equal(results.medium.stats.shadows, true, "medium has a shadow map");
  assert.equal(results.ultra.stats.shadows, true);
  assert.equal(results.low.scale, 0.75);
  assert.equal(results.ultra.scale, 1);
  assert.equal(results.low.stats.grass, 2000);
  assert.equal(results.ultra.stats.grass, 30000);
  assert.equal(results.low.stats.particles, 1000);
  assert.equal(results.high.stats.particles, 10000);
  // Low distances switch props to the coarser meshes sooner than ultra does.
  const sum = (c) => c.reduce((a, b) => a + b, 0);
  assert.equal(sum(results.low.stats.lodCounts), 24);
  assert.ok(results.low.stats.lodCounts[2] > results.ultra.stats.lodCounts[2], "low uses the coarsest LOD for more props");
  assert.ok(results.ultra.stats.culled >= 1, "the far cube is culled");
  assert.match(results.medium.hud, /quality medium/);
  assert.equal(results.low.post.hdr, true, "post pipeline runs on the HDR path");
  assert.equal(results.low.post.ssao, false);
  assert.equal(results.high.post.bloom, true);
  assert.equal(results.high.post.ssao, false);
  assert.equal(results.ultra.post.ssao, true, "ultra turns SSAO on");
  assert.equal(errors.length, 0, errors.join("\n"));
});
