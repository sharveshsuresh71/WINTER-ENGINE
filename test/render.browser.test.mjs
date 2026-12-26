// Real WebGL 2 test: serves the project, opens the demo in Chromium, draws a frame,
// and checks pixels, culling, texture caching and GL errors.
//
// Browser lookup: CHROME_PATH env var if set (use this on Windows, e.g.
// CHROME_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"), otherwise
// the bundled @sparticuz/chromium binary (Linux).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };

function serve() {
  const server = createServer(async (req, res) => {
    if (new URL(req.url, "http://x").pathname === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    try {
      const path = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!path.startsWith(root)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404); res.end("not found");
    }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function launchBrowser() {
  if (process.env.CHROME_PATH) {
    return puppeteer.launch({
      executablePath: process.env.CHROME_PATH,
      headless: true,
      args: [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    });
  }
  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({
    executablePath: await chromium.executablePath(),
    headless: true,
    args: [...chromium.args, "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
}

test("WebGL 2 renderer draws a lit scene with culling and texture cache", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/examples/render-demo/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });

  const result = await page.evaluate(() => {
    const d = window.winterDemo;
    d.renderFrame();
    const gl = d.renderer.gl;
    return {
      stats: { drawn: d.stats().drawn, culled: d.stats().culled },
      pixel: d.readCenterPixel(),
      glError: gl.getError(),
      textureCache: d.textureCacheSize(),
      canvas: [d.renderer.canvas.width, d.renderer.canvas.height],
    };
  });

  const png = await page.screenshot({ type: "png" });
  await mkdir(join(root, "test-output"), { recursive: true });
  await writeFile(join(root, "test-output", "render-demo.png"), png);

  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
  assert.equal(result.glError, 0, "WebGL reported an error");
  assert.deepEqual(result.stats, { drawn: 2, culled: 1 }, "expected floor+cube drawn, far cube culled");
  assert.equal(result.textureCache, 1, "second loadTexture call should hit the cache");

  // Centre pixel shows the red lit cube, not the sky clear colour (~133,184,230).
  const [r, g, b] = result.pixel;
  assert.ok(r > 80 && g < r * 0.7 && b < r * 0.7, `centre pixel not the lit red cube: ${result.pixel}`);
  assert.ok(!(Math.abs(r - 133) < 6 && Math.abs(g - 184) < 6), "centre pixel is the clear colour");
});
