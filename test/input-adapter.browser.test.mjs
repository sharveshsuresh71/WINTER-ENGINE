// Browser input adapter (src/core/input-browser.ts) in headless Chromium. Keyboard uses real key events
// from Puppeteer. Mouse-look without a lock and the gamepad are checked with synthetic events and an
// injected gamepad list: headless Chromium cannot grant pointer lock and no controller is attached.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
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
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/test/fixtures/input-adapter.html`, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction(() => window.inputReady === true, { timeout: 60000 });
  return { page, errors };
}

test("held keys drive bound actions, and release clears them", { timeout: 120000 }, async (t) => {
  const { page, errors } = await open(t);
  await page.keyboard.down("KeyW");
  assert.equal(await page.evaluate(() => window.inputTest.state.down("forward")), true);
  await page.keyboard.down("KeyD");
  assert.deepEqual(await page.evaluate(() => window.inputTest.state.move()).then((m) => m.map((v) => Math.round(v * 1000) / 1000)), [0.707, -0.707], "diagonal moves are normalised");
  await page.keyboard.up("KeyW");
  await page.keyboard.up("KeyD");
  assert.equal(await page.evaluate(() => window.inputTest.state.down("forward")), false);
  assert.deepEqual(errors, []);
});

test("typing in a form field does not move the character", { timeout: 120000 }, async (t) => {
  const { page, errors } = await open(t);
  await page.focus("#field");
  await page.keyboard.down("KeyW");
  assert.equal(await page.evaluate(() => window.inputTest.state.keys.has("KeyW")), false, "W typed in the field is not a game key");
  await page.keyboard.up("KeyW");
  assert.deepEqual(errors, []);
});

test("bound keys stop the page scrolling, other keys keep their default", { timeout: 120000 }, async (t) => {
  const { page } = await open(t);
  const results = await page.evaluate(() => ({
    space: window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", cancelable: true })),
    q: window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyQ", cancelable: true })),
  }));
  assert.equal(results.space, false, "Space is prevented (it jumps; it must not scroll)");
  assert.equal(results.q, true, "an unbound key is not prevented");
});

test("losing window focus releases every held key, so nothing stays stuck", { timeout: 120000 }, async (t) => {
  const { page } = await open(t);
  await page.keyboard.down("KeyA");
  assert.equal(await page.evaluate(() => window.inputTest.state.down("left")), true);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await page.evaluate(() => window.inputTest.state.down("left")), false, "blur released the key");
  await page.keyboard.up("KeyA");
});

test("mouse-look applies without a lock only when the adapter allows it, and scales by sensitivity", { timeout: 120000 }, async (t) => {
  const { page } = await open(t);
  await page.evaluate(() => window.dispatchEvent(new MouseEvent("mousemove", { movementX: 40, movementY: -10 })));
  assert.equal(await page.evaluate(() => window.inputTest.state.axes.lookX), 0, "no look while the pointer is not locked");

  await page.evaluate(() => window.inputTest.useUnlockedLook());
  await page.evaluate(() => window.dispatchEvent(new MouseEvent("mousemove", { movementX: 40, movementY: -10 })));
  const look = await page.evaluate(() => ({ x: window.inputTest.state.axes.lookX, y: window.inputTest.state.axes.lookY }));
  assert.ok(Math.abs(look.x - 0.4) < 1e-9, `lookX ${look.x}`);
  assert.ok(Math.abs(look.y - -0.1) < 1e-9, `lookY ${look.y}`);
});

test("gamepad: stick values pass a dead zone and rescale, and a button drives the jump action", { timeout: 120000 }, async (t) => {
  const { page } = await open(t);
  await page.evaluate(() => {
    window.__pads = [{ buttons: [{ pressed: true }, { pressed: false }], axes: [0.05, -0.8, 0, 0] }];
  });
  assert.equal(await page.evaluate(() => window.inputTest.pollGamepads()), true);
  const s = await page.evaluate(() => ({ x: window.inputTest.state.axes.moveX, y: window.inputTest.state.axes.moveY, jump: window.inputTest.state.down("jump") }));
  assert.equal(s.x, 0, "a stick inside the dead zone reads as zero");
  assert.ok(Math.abs(s.y - -((0.8 - 0.12) / 0.88)) < 1e-9, `rescaled stick y ${s.y}`);
  assert.equal(s.jump, true, "button 0 is jump");

  await page.evaluate(() => { window.__pads = []; });
  assert.equal(await page.evaluate(() => window.inputTest.pollGamepads()), false, "no pad connected");
  assert.equal(await page.evaluate(() => window.inputTest.state.down("jump")), false, "the button does not stick after the pad goes away");
});
