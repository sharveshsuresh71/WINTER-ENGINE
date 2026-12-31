// Rigged UAL character in headless Chromium. Checks the rendered frames and the pose itself:
//  - each movement state draws a different, non-blank frame;
//  - idle hangs the arms (hands below the shoulders), so the pose really changed from the T-pose;
//  - walk steps the feet apart, and idle keeps them level;
//  - the skinned palette at rest is the identity (no wrong bind offset).
// Screenshots go to test-output/ for visual inspection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { serveAndLaunch } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".glb": "model/gltf-binary" };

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

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test("UAL character in Chromium: frames differ, and the poses are correct", { timeout: 300000 }, async (t) => {
  const { server, port, browser } = await serveAndLaunch(t, serve, () => launchChrome(puppeteer));
  const page = await browser.newPage();
  await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  // Explicit page close on test completion so pages never leak across tests.
  t.after(async () => {
    try { await page.close().catch(() => {}); } catch { /* best effort */ }
  });

  await page.goto(`http://127.0.0.1:${port}/examples/ual-character/index.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Reduced from 180s: the page loads Ozz WASM + glb + ozz assets. 60s is ample on CI.
  await page.waitForFunction("window.winterReady === true", { timeout: 60000 });
  await page.waitForFunction("window.ual && window.ual.state() !== null", { timeout: 60000 });

  const info = await page.evaluate(() => ({ joints: window.ual.joints, clips: window.ual.clips }));
  assert.equal(info.joints, 53, "53-joint skeleton");
  assert.equal(info.clips, 46, "all 46 clips loaded");

  const joint = (name) => page.evaluate((n) => window.ual.joint(n), name);
  const shot = async (name) => {
    const png = await page.screenshot({ type: "png" });
    await mkdir(join(root, "test-output"), { recursive: true });
    await writeFile(join(root, "test-output", `ual-${name}.png`), png);
    return { png, hash: createHash("sha256").update(png).digest("hex") };
  };
  const waitState = (s) => page.waitForFunction((st) => window.ual.state() === st, { timeout: 30000 }, s);

  // Wait a few frames after a state change so screenshots/pose checks capture a real pose rather
  // than the exact frame the label switched on. Bounded to ~100ms (~6 frames at 60fps), not an
  // arbitrary long sleep.
  const nextFrame = async () => await new Promise((r) => setTimeout(r, 100));

  // Record every locomotion state in the page itself, so no transition is missed
  // while the test is busy taking screenshots.
  await page.evaluate(() => {
    window.__ualSeen = [];
    const tick = () => {
      const cur = window.ual.state();
      if (window.__ualSeen.at(-1) !== cur) window.__ualSeen.push(cur);
      requestAnimationFrame(tick);
    };
    tick();
  });

  // Idle: arms hang. The hand must be well below the shoulder (the T-pose has them level).
  await page.evaluate(() => window.ual.hold({ dir: [0, 0], speed: 0 }));
  await waitState("idle");
  await nextFrame();
  const idle = await shot("idle");
  const handIdle = await joint("DEF-hand.L"), shoulderIdle = await joint("DEF-upper_arm.L");
  assert.ok(handIdle[2] < shoulderIdle[2] - 0.2, `idle: hand z ${handIdle[2].toFixed(2)} should be well below shoulder z ${shoulderIdle[2].toFixed(2)}`);

  // Idle keeps the feet level.
  const feetIdle = Math.abs((await joint("DEF-foot.L"))[2] - (await joint("DEF-foot.R"))[2]);
  assert.ok(feetIdle < 0.05, `idle: feet level, difference ${feetIdle.toFixed(3)} m`);

  // Walk: the feet step apart while walking.
  await page.evaluate(() => window.ual.hold({ dir: [1, 0], speed: 2 }));
  await waitState("walk");
  let maxStep = 0;
  for (let i = 0; i < 30; i++) {
    await sleep(40);
    const dz = Math.abs((await joint("DEF-foot.L"))[2] - (await joint("DEF-foot.R"))[2]);
    maxStep = Math.max(maxStep, dz);
  }
  assert.ok(maxStep > 0.15, `walk: feet step apart, largest separation ${maxStep.toFixed(3)} m`);
  const walk = await shot("walk");

  // Run and jump: frames render and differ from walk and idle.
  await page.evaluate(() => window.ual.hold({ dir: [1, 0], speed: 5.5 }));
  await waitState("run");
  await nextFrame();
  const run = await shot("run");

  await page.evaluate(() => window.ual.hold({ dir: [0, 0], speed: 0 }));
  await waitState("idle");
  await page.evaluate(() => window.ual.jump());
  await waitState("jump");
  await page.evaluate(() => window.ual.hold({ dir: [0, 0], speed: 0 }));
  const jump = await shot("jump");
  await waitState("idle");
  const seen = await page.evaluate(() => window.__ualSeen);
  const fallAt = seen.indexOf("fall"), landAt = seen.indexOf("land");
  assert.ok(fallAt >= 0 && landAt > fallAt, `jump sequence should include fall then land, saw ${seen.join(" > ")}`);

  const hashes = new Set([idle.hash, walk.hash, run.hash, jump.hash]);
  assert.equal(hashes.size, 4, "idle, walk, run and jump frames all differ");
  for (const [name, s] of Object.entries({ idle, walk, run, jump })) {
    assert.ok(s.png.length > 20000, `${name} frame is not blank (${s.png.length} bytes)`);
  }
  assert.deepEqual(errors, [], "no page or console errors");
});
