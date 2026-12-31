// End-to-end Play mode in the desktop editor, run in headless Chromium. The Tauri backend is
// mocked in the page, so this exercises the real app.js and the engine's PlaySession without the
// desktop shell. Run with: npm run test:play
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { trackPage, waitOrExplain } from "./harness/page-diagnostics.mjs";
import { serveAndLaunch } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const uiRoot = join(root, "desktop", "ui");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css" };

// Scene in the editor's own format: a static floor, a dynamic crate and a player character.
const SCENE = {
  nextId: 4,
  entities: [
    { id: 1, name: "floor", parent: null, transform: { position: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
      body: { motion: "static", shape: "box", halfExtents: [20, 0.5, 20] } },
    { id: 2, name: "crate", parent: null, transform: { position: [3, 4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
      body: { motion: "dynamic", shape: "box", halfExtents: [0.5, 0.5, 0.5], mass: 1 } },
    { id: 3, name: "hero", parent: null, transform: { position: [0, 2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
      character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 } },
  ],
};

// Installed before the page scripts run. Only the commands Play mode touches are answered.
const TAURI_MOCK = `
  window.__TAURI__ = {
    core: { invoke: async (cmd) => {
      switch (cmd) {
        case "project_open": return { name: "Play test", defaultScene: "main.json" };
        case "scene_load": return structuredClone(${JSON.stringify(SCENE)});
        case "asset_list": return [];
        case "scene_missing_assets": return [];
        case "ai_load_settings": return {};
        default: throw new Error("unmocked command " + cmd);
      }
    } },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ["/proj"] }) },
    shell: { openExternal: async () => {} },
  };
`;

function serve() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const path = new URL(req.url, "http://x").pathname;
      const file = join(uiRoot, path === "/" ? "index.html" : path);
      try {
        const body = await readFile(file);
        res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
        res.end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

async function launchBrowser() {
  return launchChrome(puppeteer);
}

test("desktop Play mode runs the engine session: physics, walking, jumping, clean stop", { timeout: 300000 }, async (t) => {
  const { server, port, browser, newPage } = await serveAndLaunch(t, serve, launchBrowser);

  const page = await newPage();
  const diag = trackPage(page);
  const errors = diag.errors;
  await page.evaluateOnNewDocument(TAURI_MOCK);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitOrExplain(page, diag, "editor did not start", () => window.winterEditor !== undefined, { timeout: 60000 });

  await page.click("#btnOpen");
  await page.waitForFunction(() => window.winterEditor.scene().entities.length === 3, { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.winterEditor.mode()), "edit");

  await page.click("#btnPlay");
  await page.waitForFunction(() => window.winterEditor.mode() === "play", { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.winterEditor.bodies()), 3, "floor, crate and the character collider are in the world");

  // The crate starts at y=4 and falls onto the floor (top at y=0, half height 0.5).
  await page.waitForFunction(() => {
    const p = window.winterEditor.playState().bodies.crate;
    return p && p[1] < 1.0;
  }, { timeout: 120000, polling: 100 });
  // Wait until the crate has settled on the floor (its vertical position stops changing), rather
  // than sleeping a fixed amount and hoping it came to rest.
  let settledY = null;
  for (let i = 0; i < 40; i++) {
    const a = await page.evaluate(() => window.winterEditor.playState().bodies.crate[1]);
    await new Promise((r) => setTimeout(r, 50));
    const b = await page.evaluate(() => window.winterEditor.playState().bodies.crate[1]);
    if (Math.abs(a - b) < 0.01) { settledY = b; break; }
    settledY = b;
  }
  assert.ok(settledY !== null, "crate came to rest on the floor");
  assert.ok(Math.abs(settledY - 0.5) < 0.15, `crate rests on the floor, y=${settledY.toFixed(2)}`);
  assert.equal(await page.evaluate(() => window.winterEditor.playState().grounded), true, "character is grounded");

  // Walk: hold W for about a second and expect the character to move.
  const before = (await page.evaluate(() => window.winterEditor.playState())).character;
  await page.keyboard.down("w");
  await new Promise((r) => setTimeout(r, 1500));
  await page.keyboard.up("w");
  const afterWalk = (await page.evaluate(() => window.winterEditor.playState())).character;
  const moved = Math.hypot(afterWalk[0] - before[0], afterWalk[2] - before[2]);
  assert.ok(moved > 0.5, `character walked (moved ${moved.toFixed(2)} m)`);

  // Jump: Space should lift the character above its grounded height, then it lands again.
  await page.waitForFunction(() => window.winterEditor.playState().grounded === true, { timeout: 30000 });
  const groundY = (await page.evaluate(() => window.winterEditor.playState())).character[1];
  await page.keyboard.press("Space");
  let peak = groundY;
  for (let i = 0; i < 80; i++) {
    const y = (await page.evaluate(() => window.winterEditor.playState())).character[1];
    peak = Math.max(peak, y);
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(peak > groundY + 0.3, `character jumped (peak ${peak.toFixed(2)}, ground ${groundY.toFixed(2)})`);

  // Stop: the simulation is torn down and the scene returns to its pre-Play state.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.winterEditor.mode() === "edit", { timeout: 30000 });
  assert.equal(await page.evaluate(() => window.winterEditor.bodies()), 0, "Stop leaves no physics world");
  const restored = await page.evaluate(() => window.winterEditor.scene());
  assert.deepEqual(restored.entities[1].transform.position, [3, 4, 0], "crate is back at its authored position");
  assert.deepEqual(restored.entities[2].transform.position, [0, 2, 0], "hero is back at its authored position");

  assert.deepEqual(errors, [], "no uncaught page errors");
});
