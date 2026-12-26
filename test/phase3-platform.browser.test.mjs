// Phase 3 browser integration: a character carried by a moving platform, detaching on jump,
// reporting landings, and teleporting, all in headless Chromium with the real Jolt WASM build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";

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
    } catch { res.writeHead(404); res.end("not found"); }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

test("character on a moving platform: carry, detach on jump, landing events, teleport (Chromium)", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const browser = await launchChrome(puppeteer);
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  await page.setViewport({ width: 400, height: 300, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/phase3-platform/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });
  const r = await page.evaluate(() => window.runPlatformScenario());
  t.diagnostic("measured: " + JSON.stringify(r));

  assert.equal(r.settled.grounded, true, "character settles on the platform");
  assert.ok(Math.abs(r.settled.feetY - 1.25) < 0.05, `feet rest on platform top 1.25, got ${r.settled.feetY}`);

  // Carry: the character moves with the platform (platform moved 1.5 m in 1 s).
  assert.ok(Math.abs(r.carried.platDx - 1.5) < 0.05, `platform moved ${r.carried.platDx}`);
  assert.ok(Math.abs(r.carried.dx - r.carried.platDx) < 0.15, `carried ${r.carried.dx} vs platform ${r.carried.platDx}`);
  assert.equal(r.carried.grounded, true, "stays grounded while carried");

  // Detachment: airborne, the character does not follow the platform.
  assert.equal(r.detached.jumped, true, "jump starts from the platform");
  assert.ok(Math.abs(r.detached.midAirDx) < 0.05, `mid-air drift ${r.detached.midAirDx}`);
  assert.ok(r.detached.platX - r.detached.finalX > 2, "platform moved well past the character");
  assert.equal(r.detached.grounded, true, "lands again");
  assert.ok(Math.abs(r.detached.feetY) < 0.05, `lands on the floor (feet at y=0), got ${r.detached.feetY}`);

  // Events: one leave for the jump, and one landing after the initial settle plus one after the jump.
  assert.ok(r.leaves >= 1, `expected a leftGround event, got ${r.leaves}`);
  assert.ok(r.landings >= 1, `expected a landed event, got ${r.landings}`);

  // Teleport is immediate.
  assert.deepEqual(r.teleported.map(v => Math.round(v * 1000) / 1000), [0, 2.6, 0]);

  // Resources: the scene's own objects are disposed (only the floor and platform bodies were added).
  assert.equal(r.memory.controllers, 0, "no controller left after dispose");

  assert.deepEqual(errors, [], "no page errors or console errors");
});

test("collisions in Chromium: wall and floor contact events, pushing on and off", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const browser = await launchChrome(puppeteer);
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  await page.setViewport({ width: 400, height: 300, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/phase3-platform/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });
  const r = await page.evaluate(() => window.runCollisionScenario());
  t.diagnostic("measured: " + JSON.stringify(r));

  assert.ok(r.wallContacts >= 1, `wall contact start reported, got ${r.wallContacts}`);
  assert.ok(r.floorContacts >= 1, `floor contact reported, got ${r.floorContacts}`);
  assert.ok(r.crateContacts >= 1, `crate contact reported, got ${r.crateContacts}`);
  assert.ok(r.crateMoved > 0.2, `pushing controller moves the crate, moved ${r.crateMoved}`);
  assert.ok(Math.abs(r.crate2Moved) < 0.05, `default controller does not push, moved ${r.crate2Moved}`);
  assert.ok(r.walkerX < 6 - 0.5 && r.walkerX > 4, `walker stops at the wall face, x=${r.walkerX}`);
  assert.deepEqual(errors, [], "no page errors");
});

