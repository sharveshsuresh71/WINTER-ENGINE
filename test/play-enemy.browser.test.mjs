// Enemy in desktop Play mode, in headless Chromium: the real editor (app.js), the real Jolt world (line
// of sight), the real navmesh and A* (engine), and the real Health and melee code. The Tauri backend is
// mocked; asset_read serves real files from this repository. Run with: npm run test:play
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const uiRoot = join(root, "desktop", "ui");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css", ".wasm": "application/wasm" };

const ENEMY = { speed: 2.5, detectRange: 12, loseRange: 25, attackRange: 1.6, attackCooldown: 1.0, damage: 10, patrolRadius: 0 };

// Floor, a player character, and an enemy six metres to its west. `extra` adds more entities (a wall).
function scene(extra = []) {
  return {
    nextId: 10,
    entities: [
      { id: 1, name: "floor", parent: null, transform: { position: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
        body: { motion: "static", shape: "box", halfExtents: [20, 0.5, 20] } },
      { id: 2, name: "hero", parent: null, transform: { position: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
        character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 } },
      { id: 3, name: "grunt", parent: null, transform: { position: [-6, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        mesh: "assets/characters/CesiumMan/CesiumMan.glb", enemy: ENEMY },
      ...extra,
    ],
  };
}

// Installed before the page scripts run. asset_read fetches the real bytes from /__repo/.
function tauriMock(sceneJson) {
  return `
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        switch (cmd) {
          case "project_open": return { name: "Enemy test", defaultScene: "main.json" };
          case "scene_load": return structuredClone(${JSON.stringify(sceneJson)});
          case "asset_list": return [];
          case "scene_missing_assets": return [];
          case "ai_load_settings": return {};
          case "asset_read": {
            const res = await fetch("/__repo/" + args.asset);
            if (!res.ok) throw new Error("asset not found: " + args.asset);
            return new Uint8Array(await res.arrayBuffer());
          }
          default: throw new Error("unmocked command " + cmd);
        }
      } },
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ["/proj"] }) },
      shell: { openExternal: async () => {} },
    };
  `;
}

function serve() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const path = new URL(req.url, "http://x").pathname;
      const repoPrefix = "/__repo/";
      const file = path.startsWith(repoPrefix)
        ? join(root, decodeURIComponent(path.slice(repoPrefix.length)))
        : join(uiRoot, path === "/" ? "index.html" : path);
      if (!file.startsWith(root + "/")) { res.writeHead(403).end(); return; }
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
  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({
    executablePath: await chromium.executablePath(),
    headless: true,
    args: [...chromium.args, "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
}

async function openEditor(t, sceneJson) {
  const server = await serve();
  const { port } = server.address();
  const browser = await launchBrowser();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.evaluateOnNewDocument(tauriMock(sceneJson));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  await page.waitForFunction(() => window.winterEditor !== undefined, { timeout: 60000 });
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push("console: " + m.text()); });
  await page.click("#btnOpen");
  try {
    await page.waitForFunction((n) => window.winterEditor.scene().entities.length === n, { timeout: 60000 }, sceneJson.entities.length);
  } catch (err) {
    throw new Error(err.message + " | page errors: " + JSON.stringify(errors.slice(0, 8)) + " | status: " + await page.evaluate(() => document.querySelector("#status, .status, #msg")?.textContent ?? "n/a"));
  }
  return { page, errors };
}

test("an enemy sees the hero, chases, and lands melee hits spaced by the cooldown; Stop restores the scene", { timeout: 300000 }, async (t) => {
  const { page, errors } = await openEditor(t, scene());
  await page.click("#btnPlay");
  await page.waitForFunction(() => window.winterEditor.mode() === "play", { timeout: 120000 });
  await page.waitForFunction(() => window.winterEditor.enemies().length === 1, { timeout: 60000 });

  // The enemy starts six metres away with a clear line, so it detects, chases and swings.
  await page.waitForFunction(() => window.winterEditor.heroHealth() < 100, { timeout: 120000, polling: 100 }).catch(async (e) => {
    throw new Error(`no hit: enemies=${JSON.stringify(await page.evaluate(() => window.winterEditor.enemies()))} hp=${await page.evaluate(() => window.winterEditor.heroHealth())} ${e.message}`);
  });
  const first = (await page.evaluate(() => window.winterEditor.enemies()))[0];
  assert.ok(first.x > -6 + 0.5, `the enemy moved toward the hero (x=${first.x.toFixed(2)})`);
  assert.ok(["chase", "attack"].includes(first.state), `enemy state is ${first.state}`);

  // Let it fight for about 3.5 s: damage comes in 10-point hits, spaced by the 1 s cooldown.
  await new Promise((r) => setTimeout(r, 3500));
  const hp = await page.evaluate(() => window.winterEditor.heroHealth());
  assert.ok(hp < 100 && hp > 0, `hero took damage (hp ${hp})`);
  assert.equal((100 - hp) % 10, 0, `every hit is the configured 10 points (hp ${hp})`);
  assert.ok(100 - hp <= 50, `the 1 s cooldown limits hits in 3.5 s (hp ${hp})`);

  // Stop: enemies are torn down and the scene returns with the enemy component intact.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.winterEditor.mode() === "edit", { timeout: 60000 });
  assert.deepEqual(await page.evaluate(() => window.winterEditor.enemies()), [], "Stop disposes the enemies");
  assert.equal(await page.evaluate(() => window.winterEditor.heroHealth()), null, "no hero health outside Play");
  const restored = await page.evaluate(() => window.winterEditor.scene());
  assert.deepEqual(restored.entities[2].enemy, ENEMY, "the enemy component survives Play and Stop");
  assert.deepEqual(errors, [], "no uncaught page errors");
});

test("a wall blocks the enemy's line of sight: it does not detect the hero through it", { timeout: 300000 }, async (t) => {
  // A 2 m tall wall at x = -3, between the enemy (x = -6) and the hero (x = 0).
  const wall = { id: 4, name: "wall", parent: null, transform: { position: [-3, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
    body: { motion: "static", shape: "box", halfExtents: [0.2, 1, 3] } };
  const { page, errors } = await openEditor(t, scene([wall]));
  await page.click("#btnPlay");
  await page.waitForFunction(() => window.winterEditor.mode() === "play", { timeout: 120000 });
  await page.waitForFunction(() => window.winterEditor.enemies().length === 1, { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 3000));
  const enemy = (await page.evaluate(() => window.winterEditor.enemies()))[0];
  assert.equal(enemy.state, "patrol", "still patrolling: the wall hides the hero");
  assert.ok(Math.abs(enemy.x - (-6)) < 0.05, `the enemy did not move (x=${enemy.x.toFixed(2)})`);
  assert.equal(await page.evaluate(() => window.winterEditor.heroHealth()), 100, "no damage through the wall");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.winterEditor.mode() === "edit", { timeout: 60000 });
  assert.deepEqual(errors, [], "no uncaught page errors");
});
