// Engine lifecycle in headless Chromium, through the real third-person example.
// Checks: the engine owns the animation-frame loop, physics runs inside it, stop() halts it,
// and destroy() releases physics and the scene. Software WebGL only: no GPU claim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };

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

test("engine lifecycle in the browser: loop runs physics, stop halts it, destroy releases everything", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 480, height: 320, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/examples/third-person/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });

  // The engine owns the loop: it is running right after load, and physics settles inside it.
  assert.equal(await page.evaluate(() => window.engine.state), "running");
  await page.waitForFunction(() => window.thirdPerson.state().grounded === true, { timeout: 180000 });
  const tickedWhileRunning = await page.evaluate(() => {
    try { window.engine.tick(1 / 60); return true; } catch { return false; }
  });
  assert.equal(tickedWhileRunning, false, "manual tick is refused while the engine owns the loop");

  // stop() halts the loop: the hero no longer falls or moves once the loop has stopped.
  await page.evaluate(() => window.engine.stop());
  assert.equal(await page.evaluate(() => window.engine.state), "stopped");
  const frozenA = await page.evaluate(() => window.thirdPerson.state().position);
  await new Promise(r => setTimeout(r, 400));
  const frozenB = await page.evaluate(() => window.thirdPerson.state().position);
  assert.deepEqual(frozenB, frozenA, "no simulation while stopped");

  // destroy() releases physics and the scene, and nothing keeps running afterwards.
  await page.evaluate(() => window.engine.destroy());
  const after = await page.evaluate(() => ({
    state: window.engine.state,
    physics: window.engine.physics,
    world: window.engine.world,
    twoDestroys: (() => { window.engine.destroy(); return window.engine.state; })(),
    heroThrows: (() => { try { window.thirdPerson.state(); return false; } catch { return true; } })(),
    tickThrows: (() => { try { window.engine.tick(1 / 60); return false; } catch { return true; } })(),
  }));
  assert.equal(after.state, "destroyed");
  assert.equal(after.physics, null, "physics released");
  assert.equal(after.world, null, "ECS world released");
  assert.equal(after.twoDestroys, "destroyed", "second destroy is a no-op");
  assert.equal(after.heroThrows, true, "controller is disposed");
  assert.equal(after.tickThrows, true, "destroyed engine rejects ticks");

  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(errors, [], "no page or console errors across the lifecycle");
});
