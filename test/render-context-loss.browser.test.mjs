// WebGL context loss and restore in headless Chromium, through the real Renderer. The browser drops the
// context with WEBGL_lose_context, then restores it. Checks: nothing is drawn while lost and nothing throws,
// the application's restore listener runs once, and drawing works again with re-uploaded meshes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { closeBrowser, closeServer } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm" };

let server, browser, page, origin;

before(async () => {
  server = createServer(async (req, res) => {
    try {
      const path = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!path.startsWith(root)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${server.address().port}`;
  try {
    browser = await launchChrome(puppeteer);
  } catch (err) {
    try { await closeServer(server); } catch { /* best effort */ }
    throw err;
  }
  page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto(`${origin}/test/harness/context-loss.html`, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction("window.ready === true", { timeout: 60000 });
});

after(async () => {
  try { await page.close().catch(() => {}); } catch { /* best effort */ }
  try { await closeBrowser(browser); } catch { /* best effort */ }
  try { await closeServer(server); } catch { /* best effort */ }
});

test("a drawn frame has pixels, the renderer reports it is not lost", async () => {
  const drawn = await page.evaluate(() => { window.ctx.drawFrame(); return window.ctx.drawnPixels(); });
  assert.ok(drawn > 100, `expected the box to be drawn, got ${drawn} pixels`);
  assert.deepEqual(await page.evaluate(() => window.ctx.state()), { lost: false, restores: 0, disposed: false });
});

test("while the context is lost the renderer stops drawing and does not throw", async () => {
  await page.evaluate(() => window.ctx.loseContext());
  await page.evaluate(() => window.ctx.waitForEvent());
  assert.equal((await page.evaluate(() => window.ctx.state())).lost, true, "the renderer must see the loss");
  // Frames during the loss must be no-ops, not errors.
  await page.evaluate(() => { for (let i = 0; i < 3; i++) window.ctx.drawFrame(); });
  assert.equal((await page.evaluate(() => window.ctx.state())).restores, 0, "no restore before the browser restores");
  assert.deepEqual(page.errors, [], "drawing while lost must not raise errors");
});

test("restoring the context rebuilds the renderer, calls the application once, and draws again", async () => {
  await page.evaluate(() => window.ctx.restoreContext());
  await page.evaluate(() => window.ctx.waitForEvent(200));
  const after = await page.evaluate(() => window.ctx.state());
  assert.equal(after.lost, false, "the renderer must leave the lost state");
  assert.equal(after.restores, 1, "the application's restore listener must run exactly once");
  const drawn = await page.evaluate(() => { window.ctx.drawFrame(); return window.ctx.drawnPixels(); });
  assert.ok(drawn > 100, `after restore the re-uploaded box must draw, got ${drawn} pixels`);
  assert.deepEqual(page.errors, [], "restoring must not raise errors");
});

test("after dispose the renderer no longer reacts to context events", async () => {
  await page.evaluate(() => window.ctx.dispose());
  await page.evaluate(() => window.ctx.loseContext());
  await page.evaluate(() => window.ctx.restoreContext());
  await page.evaluate(() => window.ctx.waitForEvent(200));
  const s = await page.evaluate(() => window.ctx.state());
  assert.equal(s.disposed, true);
  assert.equal(s.restores, 1, "a disposed renderer must not call the listener again");
});
