import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { closeBrowser, closeServer } from "./harness/close.mjs";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const terrain = require("../desktop-electron/backend/terrain.cjs");
const { exportGame } = require("../desktop-electron/backend/export-game.cjs");

function serveDir(root) {
  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".json": "application/json",
    ".wasm": "application/wasm",
    ".png": "image/png",
  };
  const server = http.createServer((req, res) => {
    const clean = (req.url || "/").split("?")[0];
    const rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
    const file = path.join(root, ...rel.split("/"));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(file);
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test("exported game renders multiple terrains with shadows and persists gameplay state across reloads", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "winter-p2-browser-"));
  const projDir = path.join(tmp, "proj");
  const outDir = path.join(tmp, "exported");
  project.createProject(projDir, "TerrainSaveDemo");

  const scenePath = path.join(projDir, "scenes/main.scene.json");
  let scene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
  scene = terrain.addTerrain(scene, "TerrainA", { size: [30, 30], resolution: 17, height: 8, seed: 1 });
  const idA = scene.entities[scene.entities.length - 1].id;
  scene = terrain.addEdit(scene, idA, { type: "raise", x: 15, z: 15, radius: 6, amount: 3 });
  scene = terrain.addTerrain(scene, "TerrainB", { size: [20, 20], resolution: 9, height: 4, seed: 2 });
  const idB = scene.entities[scene.entities.length - 1].id;
  scene = terrain.addEdit(scene, idB, { type: "paint", x: 10, z: 10, radius: 4, material: 1 });
  scene.environment = { ...(scene.environment || {}), shadows: { enabled: true, quality: "medium" } };
  fs.writeFileSync(scenePath, JSON.stringify(scene, null, 2));

  const engineDir = path.resolve("desktop/ui/engine");
  if (!fs.existsSync(path.join(engineDir, "vendor", "jolt", "jolt-physics.js"))) {
    execFileSync("npm", ["run", "desktop:ui"], { stdio: "inherit", shell: true });
  }
  const res = exportGame({
    projectRoot: projDir,
    dest: outDir,
    engineDir,
    playerDir: path.resolve("desktop-electron/player"),
  });
  assert.ok(res.files.includes("terrain.js"));
  assert.ok(res.files.includes("gameplay-state.js"));

  const { server, url } = await serveDir(outDir);
  const browser = await launchChrome(puppeteer);
  try {
    const page = await browser.newPage();
    const errors = [];
    // Every failed response and failed request, with its URL, so a missing asset is named in the failure.
    const failed = [];
    page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    page.on("requestfailed", (r) => failed.push(`failed ${r.url()}: ${r.failure()?.errorText ?? "unknown"}`));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Number(document.body.dataset.frames || "0") >= 3, { timeout: 15000 });

    const shadows = await page.evaluate(() => document.body.dataset.shadows);
    assert.equal(shadows, "1");

    // Set checkpoint + inventory, then reload
    await page.evaluate(() => {
      window.__winterGameplay.setCheckpoint("camp_1", [10, 2, -5]);
      window.__winterGameplay.addItem("potion", 3);
      window.__winterGameplay.removeItem("potion", 1);
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Number(document.body.dataset.frames || "0") >= 2, { timeout: 15000 });

    const restored = await page.evaluate(() => window.__winterGameplay.getState());
    assert.equal(restored.checkpoint.id, "camp_1");
    assert.deepEqual(restored.checkpoint.position, [10, 2, -5]);
    assert.equal(restored.inventory.potion, 2);

    // Corrupt localStorage and verify safe recovery
    await page.evaluate(() => {
      localStorage.setItem("winter-save:TerrainSaveDemo", "{corrupted-json");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Number(document.body.dataset.frames || "0") >= 2, { timeout: 15000 });

    const recovered = await page.evaluate(() => window.__winterGameplay.getState());
    assert.equal(recovered.checkpoint, null);
    assert.deepEqual(recovered.inventory, {});
    assert.deepEqual(failed, [], "exported game requested resources that were not served");
    assert.deepEqual(errors, []);
  } finally {
    try { await closeBrowser(browser); } catch { /* best effort */ }
    try { await closeServer(server); } catch { /* best effort */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
