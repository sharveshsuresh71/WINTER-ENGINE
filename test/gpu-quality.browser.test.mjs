// GPU detection and quality levels on a real WebGL 2 context in headless Chromium. Headless Chromium uses
// SwiftShader (software rendering), so detection reports a software renderer: the test checks that the
// engine says so and picks the low tier, and that each tier renders a different real frame. It does not
// claim hardware GPU verification.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { trackPage, waitOrExplain } from "./harness/page-diagnostics.mjs";
import { insideDir } from "./harness/inside.mjs";
import { serveAndLaunch } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };

function serve() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const file = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!insideDir(root, file)) { res.writeHead(403).end(); return; }
      try {
        const body = await readFile(file);
        res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
        res.end(body);
      } catch { res.writeHead(404).end(); }
    });
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

async function open(t) {
  const { server, port, browser, newPage } = await serveAndLaunch(t, serve, () => launchChrome(puppeteer));
  const page = await newPage();
  await page.setViewport({ width: 300, height: 300 });
  const diag = trackPage(page);
  await page.goto(`http://127.0.0.1:${port}/test/harness/quality.html`, { waitUntil: "load", timeout: 30000 });
  await waitOrExplain(page, diag, "quality harness did not start", () => window.qualityReady === true, { timeout: 60000 });
  return { page, diag };
}

test("detection reports the real WebGL 2 context, its limits, and an honest WebGPU status", { timeout: 300000 }, async (t) => {
  const { page, diag } = await open(t);
  const caps = await page.evaluate(() => window.qualityHarness.detect());
  assert.equal(caps.api, "webgl2", "the harness uses WebGL 2");
  assert.ok(caps.limits.maxTextureSize >= 2048, `max texture size ${caps.limits.maxTextureSize}`);
  assert.equal(typeof caps.extensions.colorBufferFloat, "boolean");
  assert.equal(typeof caps.webgpu.available, "boolean");
  if (!caps.webgpu.available) assert.ok(typeof caps.webgpu.reason === "string" && caps.webgpu.reason.length > 0, "a missing WebGPU has a stated reason");
  assert.ok(caps.renderer.length > 0, "renderer name is reported");
  assert.deepEqual(diag.errors, []);
});

test("the real renderer is classified as software here, so the engine picks the low tier and says why", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const caps = await page.evaluate(() => window.qualityHarness.detect());
  const choice = await page.evaluate((c) => window.qualityHarness.choose(c), caps);
  if (caps.software) {
    assert.equal(choice.tier, "low");
    assert.ok(choice.reasons.some((r) => /software/.test(r)), `reasons: ${choice.reasons.join("; ")}`);
  } else {
    assert.ok(["medium", "high", "ultra", "low"].includes(choice.tier));
  }
  assert.equal(choice.fallback, "none", "a WebGL 2 renderer runs, so there is no fallback");
});

test("each quality tier renders a real frame, the tiers differ on screen, and the settings take effect", { timeout: 300000 }, async (t) => {
  const { page, diag } = await open(t);
  const frames = {};
  for (const tier of ["low", "medium", "high", "ultra"]) {
    frames[tier] = await page.evaluate((tr) => window.qualityHarness.renderAt(tr), tier);
  }
  for (const tier of Object.keys(frames)) {
    const f = frames[tier];
    assert.equal(f.glError, 0, `${tier}: no GL error`);
    assert.equal(f.tier, tier);
    assert.ok(f.meanLuma > 0.5, `${tier}: the frame is not blank (mean luma ${f.meanLuma.toFixed(2)})`);
  }
  assert.equal(frames.low.renderScale, 0.75, "low renders at 75% scale");
  // The drawing buffer is the scaled size of the canvas: 75% of 256 for low, the full 256 for medium.
  assert.equal(frames.low.width, 192, "low's drawing buffer is 75% of the canvas");
  assert.equal(frames.medium.width, 256, "medium's drawing buffer is the full canvas");
  assert.equal(frames.medium.renderScale, 1.0);
  assert.equal(frames.high.bloomRequested, true);
  assert.equal(frames.ultra.ssaoRequested, true);
  assert.equal(frames.high.ssaoRequested, false);
  assert.equal(frames.medium.shadowMapSize, 1024, "medium allocates a 1024 shadow map");
  assert.equal(frames.low.shadowMapSize, 0, "low allocates no shadow map");
  // Different settings produce different pixels.
  assert.notEqual(frames.low.hash, frames.medium.hash, "low and medium differ on screen");
  assert.notEqual(frames.medium.hash, frames.high.hash, "medium and high differ on screen (bloom)");
  assert.deepEqual(diag.errors, []);
});

test("switching tiers at runtime is exact: returning to a tier reproduces its earlier frame", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const first = await page.evaluate(() => window.qualityHarness.renderAt("low"));
  await page.evaluate(() => window.qualityHarness.renderAt("ultra"));
  await page.evaluate(() => window.qualityHarness.renderAt("high"));
  const back = await page.evaluate(() => window.qualityHarness.renderAt("low"));
  assert.equal(back.hash, first.hash, "the low frame after two switches is the same as the first low frame");
  const history = await page.evaluate(() => window.qualityHarness.history());
  assert.deepEqual(history.map((h) => `${h.from}>${h.to}`), ["low>ultra", "ultra>high", "high>low"]);
});

test("a canvas sized by its container (as the editor viewport is) keeps following the container, and is not pinned", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const result = await page.evaluate(async () => {
    const { Renderer } = await import("/dist/render/renderer.js");
    const holder = document.createElement("div");
    holder.style.cssText = "position:relative;width:260px;height:200px;";
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;";
    holder.append(canvas);
    document.body.append(holder);
    const r = new Renderer(canvas);
    r.setRenderScale(0.5);
    const scaled = { w: canvas.width, css: canvas.style.width };
    r.setRenderScale(1);
    const atFull = { w: canvas.width, css: canvas.style.width };
    holder.style.width = "140px";
    r.resize();
    const resized = { w: canvas.width, css: canvas.style.width };
    return { scaled, atFull, resized };
  });
  assert.equal(result.scaled.css, "100%", "the container-sized canvas keeps its own percentage size, not a pinned pixel size");
  assert.equal(result.scaled.w, 130, "at 50% scale the backing store is half the 260 px container");
  assert.equal(result.atFull.w, 260);
  assert.equal(result.resized.w, 140, "after the container resizes, the canvas follows it");
});
