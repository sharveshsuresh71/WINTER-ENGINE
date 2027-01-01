// Ozz character in desktop Play mode, in headless Chromium. The Tauri backend is mocked in the page,
// but asset_read serves the REAL files from this repository (CesiumMan.glb, skeleton.ozz,
// clip_animation_0.ozz), and the page runs the real app.js, ozz.wasm, the engine's PlayAnimation and
// the renderer's skinning path. Run with: npm run test:play
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { insideDir } from "./harness/inside.mjs";
import { trackPage, waitOrExplain } from "./harness/page-diagnostics.mjs";
import { serveAndLaunch } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const uiRoot = join(root, "desktop", "ui");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css", ".wasm": "application/wasm" };

const CHARACTER_DIR = "assets/characters/CesiumMan";

// Scene in the editor's format: a floor and a skinned character (mesh + Ozz animation + capsule).
function scene(animation) {
  return {
    nextId: 4,
    entities: [
      { id: 1, name: "floor", parent: null, transform: { position: [0, -0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
        body: { motion: "static", shape: "box", halfExtents: [20, 0.5, 20] } },
      { id: 2, name: "crate", parent: null, transform: { position: [3, 4, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null,
        body: { motion: "dynamic", shape: "box", halfExtents: [0.5, 0.5, 0.5], mass: 1 } },
      { id: 3, name: "hero", parent: null, transform: { position: [0, 2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        mesh: `${CHARACTER_DIR}/CesiumMan.glb`,
        character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 },
        animation },
    ],
  };
}

const GOOD = { skeleton: `${CHARACTER_DIR}/skeleton.ozz`, clip: `${CHARACTER_DIR}/clip_animation_0.ozz` };

// Installed before the page scripts run. asset_read fetches the real bytes from /__repo/.
function tauriMock(sceneJson) {
  return `
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        switch (cmd) {
          case "project_open": return { name: "Ozz test", defaultScene: "main.json" };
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
      // Only files inside the repo (for __repo) or the UI folder may be served.
      if (!insideDir(root, file)) { res.writeHead(403).end(); return; }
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

async function openEditor(t, sceneJson) {
  const { server, port, browser, newPage } = await serveAndLaunch(t, serve, launchBrowser);
  const page = await newPage();
  const diag = trackPage(page);
  const errors = diag.errors;
  const consoleLogs = [];
  await page.evaluateOnNewDocument(tauriMock(sceneJson));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load", timeout: 30000 });
  await waitOrExplain(page, diag, "editor did not start", () => window.winterEditor !== undefined, { timeout: 60000 });
  page.on("console", (m) => {
    const text = m.text();
    consoleLogs.push(`${m.type()}: ${text}`);
    if (m.type() === "error" || m.type() === "warning") errors.push("console: " + text);
  });
  await page.click("#btnOpen");
  try {
    await page.waitForFunction(() => window.winterEditor.scene().entities.length === 3, { timeout: 120000 });
  } catch (err) {
    throw new Error(err.message + " | page errors: " + JSON.stringify(errors.slice(0, 8)) + " | console: " + JSON.stringify(consoleLogs.slice(-10)));
  }
  return { page, errors, consoleLogs };
}

test("an Ozz-animated character is posed by the Ozz palette during Play, and cleaned up on Stop", { timeout: 600000 }, async (t) => {
  const { page, errors, consoleLogs } = await openEditor(t, scene(GOOD));

  await page.click("#btnPlay");
  // Increased timeout for Play mode startup (Jolt WASM loading in headless Chrome can be slow)
  await page.waitForFunction(() => window.winterEditor.mode() === "play", { timeout: 300000 });

  // The Ozz character exists for the hero entity, with the rig's 19 joints.
  console.log("Waiting for animations to appear...");
  await page.waitForFunction(() => {
    const anims = window.winterEditor.animations();
    console.log(`animations length: ${anims.length}`);
    if (anims.length > 0) {
      console.log(`first anim: entity=${anims[0].entity}, time=${anims[0].time}, joints=${anims[0].joints}`);
    }
    return anims.length === 1;
  }, { timeout: 300000, polling: 1000 }).catch(async (e) => {
    const anims = await page.evaluate(() => window.winterEditor.animations());
    const mode = await page.evaluate(() => window.winterEditor.mode());
    const animState = await page.evaluate(() => window.winterEditor.playState());
    throw new Error(`animation never appeared: anims=${JSON.stringify(anims)} mode=${mode} playState=${JSON.stringify(animState)} | console: ${JSON.stringify(consoleLogs.slice(-20))} ${e.message}`);
  });
  const first = await page.evaluate(() => window.winterEditor.animations()[0]);
  assert.equal(first.entity, 3, "the hero (entity 3) is the animated character");
  assert.equal(first.joints, 19, "the CesiumMan rig has 19 joints");

  // The clock advances and the palette changes, so the rendered pose changes over time.
  await page.waitForFunction(() => window.winterEditor.animations()[0].time > 0.2, { timeout: 60000 }).catch(async (e) => {
    throw new Error(`clock did not advance: ${JSON.stringify(await page.evaluate(() => window.winterEditor.animations()))} ${e.message}`);
  });
  const a = await page.evaluate(() => window.winterEditor.animations()[0]);
  await new Promise((r) => setTimeout(r, 700));
  const b = await page.evaluate(() => window.winterEditor.animations()[0]);
  assert.ok(b.time > a.time, `clock advances (${a.time.toFixed(2)} -> ${b.time.toFixed(2)})`);
  assert.ok(Math.abs(b.paletteSum - a.paletteSum) > 1e-3, `palette changes with the clock (${a.paletteSum.toFixed(4)} -> ${b.paletteSum.toFixed(4)})`);

  // The skinned primitives were drawn with the palette (the renderer's uBones path), every frame.
  await page.waitForFunction(() => window.winterEditor.skinnedDraws() > 0, { timeout: 60000 }).catch(async (e) => {
    throw new Error(`no skinned draws: ${await page.evaluate(() => window.winterEditor.skinnedDraws())} ${e.message}`);
  });

  // Stop: the Ozz character is disposed, the scene returns, and the mesh and animation are restored.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.winterEditor.mode() === "edit", { timeout: 60000 });
  assert.deepEqual(await page.evaluate(() => window.winterEditor.animations()), [], "Stop disposes the Ozz character");
  await page.waitForFunction(() => window.winterEditor.skinnedDraws() === 0, { timeout: 30000 });
  assert.equal(await page.evaluate(() => window.winterEditor.skinnedDraws()), 0, "no palette is drawn in edit mode");
  const restored = await page.evaluate(() => window.winterEditor.scene());
  assert.equal(restored.entities[2].animation.skeleton, GOOD.skeleton, "animation survives Play and Stop");
  assert.deepEqual(errors, [], "no uncaught page errors");
});

test("Play refuses an animation whose archive is not a skeleton, and stays in edit mode with the reason", { timeout: 300000 }, async (t) => {
  // The clip file is passed as the skeleton: the Ozz runtime rejects it, so Play must not start.
  const bad = { skeleton: `${CHARACTER_DIR}/clip_animation_0.ozz`, clip: `${CHARACTER_DIR}/clip_animation_0.ozz` };
  const { page, errors } = await openEditor(t, scene(bad));
  await page.click("#btnPlay");
  await page.waitForFunction(() => [...document.querySelectorAll("#console .error")].some((d) => /ozz skeleton archive/.test(d.textContent)), { timeout: 120000 });
  assert.equal(await page.evaluate(() => window.winterEditor.mode()), "edit", "Play did not start");
  assert.deepEqual(await page.evaluate(() => window.winterEditor.animations()), [], "no half-built character is left behind");
  assert.deepEqual(errors, [], "the failure is reported in the console, not as an uncaught error");
});
