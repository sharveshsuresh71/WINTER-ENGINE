// Runs the third-person demo in headless Chromium: the character must stand on the physics
// heightfield, the camera must follow, grass must draw, and keyboard input must move the hero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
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
    } catch {
      res.writeHead(404); res.end("not found");
    }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function launchBrowser() {
  return launchChrome(puppeteer);
}

test("third-person demo: character stands on terrain, camera follows, input moves hero", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/examples/third-person/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });

  // 1. Settle: the hero drops from y=10 and must stop on the terrain at the origin (height 0).
  await page.waitForFunction(() => window.thirdPerson.state().grounded === true, { timeout: 180000 });
  const settled = await page.evaluate(() => window.thirdPerson.state());
  assert.ok(Math.abs(settled.feetY) < 0.1, `feet at ${settled.feetY}, expected ~0 on terrain`);

  // 2. Keyboard moves the hero forward (W is -z).
  const before = await page.evaluate(() => window.thirdPerson.state().position);
  await page.click("#view");
  await page.keyboard.down("KeyW");
  await new Promise(r => setTimeout(r, 1200));
  await page.keyboard.up("KeyW");
  await new Promise(r => setTimeout(r, 300));
  const after = await page.evaluate(() => window.thirdPerson.state());
  const moved = before[2] - after.position[2];
  assert.ok(moved > 1, `hero moved ${moved} m along -z, expected > 1`);
  const groundHere = await page.evaluate((x, z) => window.thirdPerson.groundAt(x, z), after.position[0], after.position[2]);
  assert.ok(after.grounded, "hero should be grounded after walking");
  assert.ok(Math.abs(after.feetY - groundHere) < 0.3,
    `feet ${after.feetY} vs terrain ${groundHere} at hero position`);

  // 2b. Gameplay events: the hero's landing and takeoff are reported to the sample through the
  // physics world's event queue (characterLanded / characterLeftGround), and walking on the terrain
  // reports contacts with a body.
  const ev0 = await page.evaluate(() => window.thirdPerson.events());
  assert.ok(ev0.landed >= 1, `landing reported after settling, got ${ev0.landed}`);
  // The demo reads Space once per rendered frame. Under software rendering a fixed 60 ms press
  // can fall between frames, so hold Space until the takeoff is reported (or give up after 5 s).
  await page.keyboard.down("Space");
  const jumpDeadline = Date.now() + 5000;
  let ev1 = ev0;
  while (Date.now() < jumpDeadline) {
    await new Promise(r => setTimeout(r, 50));
    ev1 = await page.evaluate(() => window.thirdPerson.events());
    if (ev1.leftGround > ev0.leftGround) break;
  }
  await page.keyboard.up("Space");
  // Poll for the landing, like the takeoff above, instead of a fixed sleep: airtime depends on the frame
  // rate, so a fixed wait is a race under load. The same assertions apply once the landing is reported.
  const landDeadline = Date.now() + 5000;
  while (Date.now() < landDeadline) {
    ev1 = await page.evaluate(() => window.thirdPerson.events());
    if (ev1.landed > ev0.landed) break;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.ok(ev1.leftGround > ev0.leftGround, `takeoff reported after jump (${ev0.leftGround} -> ${ev1.leftGround})`);
  assert.ok(ev1.landed > ev0.landed, `landing reported after the jump (${ev0.landed} -> ${ev1.landed})`);
  assert.ok(ev1.contacts >= 1, `contact events reported, got ${ev1.contacts}`);

  // 3. Scene stats: grass placed and drawn, camera sits behind the hero (positive z offset from -z motion).
  const stats = await page.evaluate(() => window.thirdPerson.stats());
  assert.ok(stats.grass > 1000, `grass instances ${stats.grass}`);
  assert.ok(stats.drawCalls > stats.grass, `draw calls ${stats.drawCalls}`);
  const cam = await page.evaluate(() => window.thirdPerson.cameraPosition());
  assert.ok(cam[2] > after.position[2] + 1, `camera z ${cam[2]} is not behind hero z ${after.position[2]}`);

  // 4. Pixels: read from the colour buffer right after drawing, not from a screenshot. A screenshot
  // of a WebGL canvas can be blank on some Windows drivers even when the frame was drawn, which made
  // an earlier PNG-size check fail on CI. The PNG is still saved for review.
  const fs = await page.evaluate(() => window.thirdPerson.frameStats());
  console.log("third-person frame pixels:", JSON.stringify(fs));
  const share = (n) => n / fs.total;
  assert.ok(share(fs.sky) > 0.05, `sky covers ${(100 * share(fs.sky)).toFixed(1)}% of the frame, expected > 5%`);
  assert.ok(share(fs.hero) > 0.005, `hero covers ${(100 * share(fs.hero)).toFixed(2)}% of the frame, expected > 0.5%`);
  assert.ok(share(fs.grass) > 0.002, `grass covers ${(100 * share(fs.grass)).toFixed(2)}% of the frame, expected > 0.2%`);
  assert.ok(share(fs.ground) > 0.2, `terrain covers ${(100 * share(fs.ground)).toFixed(1)}% of the frame, expected > 20%`);
  const png = await page.screenshot({ type: "png" });
  await mkdir(join(root, "test-output"), { recursive: true });
  await writeFile(join(root, "test-output", "third-person.png"), png);

  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
});
