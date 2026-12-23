// Loads a real GLB into the Winter renderer in headless Chromium. Checks: both primitives are
// uploaded with their material colours, the child node is drawn at its transformed position,
// no warnings, and mouse drag moves the camera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary" };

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
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function launchBrowser() {
  if (process.env.CHROME_PATH) {
    return puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true,
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  }
  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({ executablePath: await chromium.executablePath(), headless: true,
    args: [...chromium.args, "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
}

test("GLB model renders in the Winter scene with materials, hierarchy and camera orbit", { timeout: 180000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/examples/model-viewer/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 90000 });

  const prims = await page.evaluate(() => window.modelViewer.primitives());
  assert.equal(prims.length, 3, "expected three primitives (red, blue, textured quad)");
  const quad = prims.find(p => p.name === "quad");
  assert.ok(quad && quad.textured, "quad texture was uploaded and bound");
  assert.deepEqual(await page.evaluate(() => window.modelViewer.warnings()), []);
  const red = prims.find(p => p.name === "root");
  const blue = prims.find(p => p.name === "tri-b");
  assert.ok(red && blue, "both named primitives present");
  assert.ok(red.color[0] > 0.8 && blue.color[2] > 0.8, "material colours bound");

  // Count coloured pixels in the real frame buffer: both materials must be visible.
  const frame = await page.evaluate(() => window.modelViewer.pixels());
  let redCount = 0, blueCount = 0, redX = 0, blueX = 0;
  for (let i = 0; i < frame.data.length; i += 4) {
    const r = frame.data[i], g = frame.data[i + 1], b = frame.data[i + 2];
    const x = (i / 4) % frame.w;
    if (r > g + 60 && r > b + 60) { redCount++; redX += x; }
    else if (b > r + 100 && g > 55) { blueCount++; blueX += x; }
  }
  // Checker texture colours (cream and dark blue-ish) must appear in the frame.
  let cream = 0;
  for (let i = 0; i < frame.data.length; i += 4) {
    const r = frame.data[i], g = frame.data[i + 1], b = frame.data[i + 2];
    if (r > 150 && g > 140 && b < 150 && r - b > 80) cream++;
  }
  assert.ok(cream > 200, `checker texture pixels ${cream}`);
  assert.ok(redCount > 500, `red pixels ${redCount}`);
  assert.ok(blueCount > 500, `blue pixels ${blueCount}`);
  assert.ok(blueX / blueCount > redX / redCount, "child (blue) is drawn to the right of its parent (red)");

  // Mouse drag orbits the camera.
  const before = await page.evaluate(() => window.modelViewer.cameraPosition());
  await page.mouse.move(320, 240);
  await page.mouse.down();
  await page.mouse.move(420, 260, { steps: 8 });
  await page.mouse.up();
  await page.evaluate(() => window.modelViewer.renderOnce());
  const after = await page.evaluate(() => window.modelViewer.cameraPosition());
  const dist = Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]);
  assert.ok(dist > 0.5, `camera moved only ${dist}`);

  const png = await page.screenshot({ type: "png" });
  await mkdir(join(root, "test-output"), { recursive: true });
  await writeFile(join(root, "test-output", "model-viewer.png"), png);
  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
});
