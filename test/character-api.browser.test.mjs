// Runs the public CharacterController API in headless Chromium through a fixture page that
// imports only createWorld3D and the controller methods. Movement runs in a real
// requestAnimationFrame loop with real frame times. Physics and rendering are not GPU
// performance measurements.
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

test("public CharacterController API in headless Chromium: create, move, jump, ground, wall, dispose", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });

  const page = await browser.newPage();
  await page.setViewport({ width: 400, height: 300, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${port}/test/fixtures/character-api/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 180000 });
  const r = await page.evaluate(() => window.runCharacterApiScenario());
  t.diagnostic("measured: " + JSON.stringify(r));

  // Creation and ground detection
  assert.equal(r.fixedTimestep, 1 / 60, "fixed timestep is 1/60 s");
  assert.equal(r.groundedBeforeFirstStep, false, "not grounded before the first step");
  assert.equal(r.groundedAfterSettle, true, "grounded after settling on the floor");
  assert.ok(Math.abs(r.standY - 0.9) < 0.05, `capsule centre rests at 0.9, got ${r.standY}`);

  // Movement: distance equals speed times the simulated time that actually ran
  assert.ok(r.walkSimSeconds > 0.9, `simulated ${r.walkSimSeconds} s`);
  assert.ok(Math.abs(r.walkSpeedMeasured - 3) < 0.15, `measured ${r.walkSpeedMeasured} m/s at 3 m/s requested`);

  // Jumping and landing
  assert.equal(r.groundedBeforeJump, true, "grounded before jumping");
  assert.equal(r.jumpAccepted, true, "jump accepted on the ground");
  assert.equal(r.airborneDuringJump, true, "airborne during the jump");
  assert.ok(r.jumpRise > 1.0 && r.jumpRise < 1.5, `jump rise ${r.jumpRise} m, expected about 1.27`);
  assert.equal(r.groundedAfterLanding, true, "grounded after landing");
  assert.ok(Math.abs(r.yAfterLanding - 0.9) < 0.05, `landed at ${r.yAfterLanding}`);

  // Wall collision: the wall face is at x = 5.75, so the centre stops near 5.45
  assert.ok(r.wallX > 5.0 && r.wallX < 5.6, `stopped at the wall, x=${r.wallX}`);

  // Disposal
  assert.equal(r.controllersBeforeDispose, 1, "one live controller before disposal");
  assert.equal(r.disposed, true, "controller reports disposed");
  assert.equal(r.repeatDisposeSafe, true, "repeated dispose did not throw");
  assert.equal(r.useAfterDisposeThrows, true, "use after dispose throws");
  assert.equal(r.controllersAfterDispose, 0, "no live controllers after dispose");

  assert.deepEqual(errors, [], "no page or console errors");
});
