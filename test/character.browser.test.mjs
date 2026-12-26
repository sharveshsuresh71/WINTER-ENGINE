// Renders the animated CesiumMan in headless Chromium through the WebGL2 renderer.
// Evidence this test records: the bind pose renders like the unskinned mesh, the animation changes the
// image over time, pause holds the pose, play resumes, and the clock wraps at the clip end.
// This is software WebGL (SwiftShader); it is not evidence of GPU performance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".glb": "model/gltf-binary", ".wasm": "application/wasm", ".ozz": "application/octet-stream" };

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

// Fraction of pixels that differ by more than `tol` in any channel, and the largest difference.
function compare(a, b, tol = 8) {
  let differ = 0, max = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.data[i + c] - b.data[i + c]));
    max = Math.max(max, d);
    if (d > tol) differ++;
  }
  return { fraction: differ / (a.w * a.h), max };
}

test("CesiumMan renders: bind pose matches the unskinned mesh, the animation moves, pause and resume work", { timeout: 400000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/examples/character/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 300000 });

  const stats = await page.evaluate(() => window.character.stats());
  assert.equal(stats.joints, 19, "CesiumMan has 19 joints");
  assert.ok(Math.abs(stats.duration - 2) < 1e-3, `clip duration ${stats.duration}`);

  // 1. Bind pose: identity palette through the skinning shader == unskinned mesh.
  await page.evaluate(() => { window.character.pause(); window.character.seek(0); window.character.setMode("bind"); });
  const bindSkinned = await page.evaluate(() => window.character.pixels());
  await page.evaluate(() => window.character.setMode("unskinned"));
  const unskinned = await page.evaluate(() => window.character.pixels());
  const bindDiff = compare(bindSkinned, unskinned);
  assert.ok(bindDiff.fraction < 0.005, `bind-pose skinning differs from the unskinned mesh on ${(bindDiff.fraction * 100).toFixed(2)}% of pixels (max ${bindDiff.max})`);

  // Orientation: CesiumMan's bind pose is a T-pose, so an upright figure is about as wide as it is tall.
  // The earlier bug laid the figure on its side, about three times wider than tall. This threshold separates the two.
  const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let y = 0; y < bindSkinned.h; y++) for (let x = 0; x < bindSkinned.w; x++) {
    const i = (y * bindSkinned.w + x) * 4;
    const sky = Math.abs(bindSkinned.data[i] - 133) < 8 && Math.abs(bindSkinned.data[i + 1] - 184) < 8 && Math.abs(bindSkinned.data[i + 2] - 230) < 8;
    if (!sky) { box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y); }
  }
  const height = box.y1 - box.y0, width = box.x1 - box.x0;
  assert.ok(height > width * 0.8, `figure is upright (T-pose): ${height}px tall, ${width}px wide`);

  // Negative control: with the palette shifted, the skinned image must differ from the unskinned one.
  // If the skinning path were not active, this would be 0%, and the bind-pose check above would prove nothing.
  await page.evaluate(() => window.character.setMode("offset"));
  const offset = await page.evaluate(() => window.character.pixels());
  const control = compare(offset, unskinned);
  assert.ok(control.fraction > 0.01, `negative control: shifted palette changes ${(control.fraction * 100).toFixed(2)}% of pixels (skinning path must be active)`);

  // 2. Animation: a frame at t=0.6 s differs from a frame at t=1.4 s.
  await page.evaluate(() => { window.character.setMode("animated"); window.character.seek(0.6); });
  const poseA = await page.evaluate(() => window.character.pixels());
  await page.evaluate(() => window.character.seek(1.4));
  const poseB = await page.evaluate(() => window.character.pixels());
  const motion = compare(poseA, poseB);
  assert.ok(motion.fraction > 0.01, `animation changes ${(motion.fraction * 100).toFixed(2)}% of pixels between 0.6 s and 1.4 s`);

  // 3. Playback clock, stepped explicitly so the result does not depend on how fast software GL draws.
  await page.evaluate(() => { window.character.setRealtime(false); window.character.seek(0); window.character.play(); });
  const t1 = await page.evaluate(() => window.character.advance(0.5));
  assert.ok(Math.abs(t1 - 0.5) < 1e-9, `play advances: ${t1}`);
  await page.evaluate(() => window.character.pause());
  const t2 = await page.evaluate(() => window.character.advance(0.5));
  assert.ok(Math.abs(t2 - 0.5) < 1e-9, `pause holds the clock: ${t2}`);
  await page.evaluate(() => window.character.play());
  const t3 = await page.evaluate(() => window.character.advance(0.25));
  assert.ok(Math.abs(t3 - 0.75) < 1e-9, `resume continues: ${t3}`);

  // 4. Looping: 1.9 s + 0.5 s wraps to 0.4 s on the 2 s clip.
  await page.evaluate(() => { window.character.seek(1.9); window.character.play(); });
  const wrapped = await page.evaluate(() => window.character.advance(0.5));
  assert.ok(Math.abs(wrapped - 0.4) < 1e-9, `loop wraps 1.9 + 0.5 to 0.4, got ${wrapped}`);

  // 5. Real-time playback: the browser's animation loop advances the clock on its own.
  await page.evaluate(() => { window.character.setRealtime(true); window.character.seek(0); window.character.play(); });
  let realTime = 0;
  for (let i = 0; i < 60 && realTime <= 0; i++) {
    await new Promise(r => setTimeout(r, 500));
    realTime = await page.evaluate(() => window.character.stats().time);
  }
  assert.ok(realTime > 0, `the animation loop advanced the clock in real time (t = ${realTime})`);

  assert.deepEqual(errors, [], "no page or console errors");
});
