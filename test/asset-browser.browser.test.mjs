// Assets panel in the desktop editor, in headless Chromium. The page is the real desktop/ui editor.
// The Tauri bridge is mocked, but the asset bytes are real repository files (fetched through /__repo/),
// and the checksums and sizes are computed from those same files in Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { trackPage, waitOrExplain } from "./harness/page-diagnostics.mjs";
import { insideDir } from "./harness/inside.mjs";
import { serveAndLaunch } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const uiRoot = join(root, "desktop", "ui");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css", ".wasm": "application/wasm", ".glb": "model/gltf-binary" };

// Asset path in the project -> real file in this repository.
const SOURCES = {
  "assets/two-tris.glb": "test/fixtures/two-tris.glb",
  "assets/textures/favicon.png": "desktop/ui/favicon.png",
  "assets/characters/CesiumMan/skeleton.ozz": "assets/characters/CesiumMan/skeleton.ozz",
};
const KIND = (p) => ({ ".glb": "mesh", ".png": "texture", ".ozz": "animation" })[extname(p)];

async function describeAssets() {
  const out = [];
  for (const [asset, rel] of Object.entries(SOURCES)) {
    const bytes = await readFile(join(root, rel));
    const folder = asset.replace(/^assets\/?/, "").split("/").slice(0, -1).join("/");
    out.push({
      path: asset, name: asset.split("/").pop(), folder, kind: KIND(asset),
      bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function bridgeMock(tree) {
  return `
    window.__calls = [];
    window.__unknown = [];
    window.__dialogResult = null;
    window.__tree = ${JSON.stringify(tree)};
    const SCENE = { formatVersion: 1, nextId: 2, entities: [{ id: 1, name: "floor", parent: null, transform: { position: [0,-0.5,0], rotation: [0,0,0,1], scale: [1,1,1] }, mesh: null, body: { motion: "static", shape: "box", halfExtents: [20,0.5,20] } }] };
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ cmd, args });
        switch (cmd) {
          case "asset_tree": return structuredClone(window.__tree);
          case "asset_usage": {
            const usage = {};
            for (const a of window.__tree) usage[a.path] = a.path.endsWith("two-tris.glb") ? ["scenes/main.scene.json"] : [];
            return usage;
          }
          case "asset_read": {
            const map = ${JSON.stringify(SOURCES)};
            const rel = map[args.asset];
            if (!rel) throw new Error("asset not in the mock: " + args.asset);
            const res = await fetch("/__repo/" + rel);
            if (!res.ok) throw new Error("asset not found: " + rel);
            return new Uint8Array(await res.arrayBuffer());
          }
          case "asset_import": {
            const name = args.source.split("/").pop();
            const path = "assets/" + name;
            window.__tree.push({ path, name, folder: "", kind: "mesh", bytes: 12, sha256: "0".repeat(64) });
            return path;
          }
          case "scene_place_asset": return structuredClone(SCENE);
          case "scene_load": return structuredClone(SCENE);
          case "project_open": return { name: "Asset Game", defaultScene: "scenes/main.scene.json" };
          case "asset_list": return window.__tree.map((a) => a.path);
          case "scene_missing_assets": return [];
          case "ai_load_settings": return {};
          default: window.__unknown.push(cmd); return null;
        }
      } },
      dialog: { showOpenDialog: async () => window.__dialogResult ?? { canceled: true, filePaths: [] } },
      shell: { openExternal: async () => {} },
    };
  `;
}

function serve() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const path = new URL(req.url, "http://x").pathname;
      const file = path.startsWith("/__repo/")
        ? join(root, decodeURIComponent(path.slice("/__repo/".length)))
        : join(uiRoot, path === "/" ? "index.html" : decodeURIComponent(path));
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

async function openPanel(t) {
  const tree = await describeAssets();
  const { server, port, browser, newPage } = await serveAndLaunch(t, serve, () => launchChrome(puppeteer));
  const page = await newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const diag = trackPage(page);
  await page.evaluateOnNewDocument(bridgeMock(tree));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load", timeout: 30000 });
  await waitOrExplain(page, diag, "editor did not start", () => window.winterAssets !== undefined && window.winterEditor !== undefined, { timeout: 60000 });
  // Open the project through the editor's own Open button, so the editor's state matches what the panel shows.
  await page.evaluate(() => { window.__dialogResult = { canceled: false, filePaths: ["/proj"] }; });
  await page.click("#btnOpen");
  await waitOrExplain(page, diag, "asset list did not load", () => window.winterAssets.rows().length === 3, { timeout: 30000 });
  return { page, diag, tree, browser };
}

test("the Assets panel lists the project's assets with a count, and filters by folder, kind and search", { timeout: 300000 }, async (t) => {
  const { page, diag } = await openPanel(t);
  assert.deepEqual(await page.evaluate(() => window.winterAssets.rows()), ["assets/characters/CesiumMan/skeleton.ozz", "assets/textures/favicon.png", "assets/two-tris.glb"]);
  assert.equal(await page.evaluate(() => window.winterAssets.count()), "3 of 3");
  assert.deepEqual(await page.evaluate(() => window.winterAssets.folders()), ["*", "", "characters/CesiumMan", "textures"]);

  await page.select("#abFolder", "textures");
  assert.deepEqual(await page.evaluate(() => window.winterAssets.rows()), ["assets/textures/favicon.png"]);
  await page.select("#abFolder", "*");

  await page.select("#abKind", "mesh");
  assert.deepEqual(await page.evaluate(() => window.winterAssets.rows()), ["assets/two-tris.glb"]);
  await page.select("#abKind", "all");

  await page.type("#abSearch", "skel");
  assert.deepEqual(await page.evaluate(() => window.winterAssets.rows()), ["assets/characters/CesiumMan/skeleton.ozz"]);
  await page.evaluate(() => { const i = document.getElementById("abSearch"); i.value = ""; i.dispatchEvent(new Event("input")); });
  assert.deepEqual(await page.evaluate(() => window.winterAssets.rows()).then((r) => r.length), 3);
  assert.deepEqual(diag.errors, [], "no page errors while browsing");
});

test("selecting an asset shows its checksum, size and scene usage, and a texture previews", { timeout: 300000 }, async (t) => {
  const { page, tree, diag } = await openPanel(t);
  const mesh = tree.find((a) => a.kind === "mesh");
  const texture = tree.find((a) => a.kind === "texture");

  await page.click(`li[data-path="${mesh.path}"]`);
  const detail = await page.evaluate(() => window.winterAssets.detailText());
  assert.ok(detail.includes(`sha256: ${mesh.sha256}`), "the checksum shown matches the file on disk");
  assert.ok(detail.includes(`size: ${mesh.bytes} bytes`) || detail.includes(`(${mesh.bytes} bytes)`), "the size shown matches the file on disk");
  assert.ok(detail.includes("used by: scenes/main.scene.json"), "scene usage is shown");

  await page.click(`li[data-path="${texture.path}"]`);
  await page.waitForFunction(() => document.getElementById("abPreview").style.display === "block", { timeout: 30000 });
  const previewOk = await page.evaluate(() => document.getElementById("abPreview").complete && document.getElementById("abPreview").naturalWidth > 0);
  assert.equal(previewOk, true, "the texture preview decodes to an image");
  assert.ok((await page.evaluate(() => window.winterAssets.detailText())).includes("used by: no scene (unused)"));
  assert.deepEqual(diag.errors, [], "no page errors while previewing");
});

test("an animation cannot be placed; a mesh placed by double-click reaches the backend and the scene reloads", { timeout: 300000 }, async (t) => {
  const { page, diag } = await openPanel(t);
  await page.click('li[data-path="assets/characters/CesiumMan/skeleton.ozz"]');
  assert.equal(await page.$eval("#abPlace", (b) => b.disabled), true, "Place is disabled for an animation");

  await page.click('li[data-path="assets/two-tris.glb"]');
  assert.equal(await page.$eval("#abPlace", (b) => b.disabled), false, "Place is enabled for a mesh");
  await page.click("#abPlace");
  await page.waitForFunction(() => window.__calls.some((c) => c.cmd === "scene_place_asset"), { timeout: 30000 });
  const placed = await page.evaluate(() => window.__calls.find((c) => c.cmd === "scene_place_asset").args);
  assert.deepEqual({ asset: placed.asset, scene: placed.scene, position: placed.position }, { asset: "assets/two-tris.glb", scene: "scenes/main.scene.json", position: [0, 0, 0] });

  // Placing asks the editor to reload the scene from disk, so the new entity is shown.
  await page.waitForFunction(() => window.__calls.some((c, i) => c.cmd === "scene_load" && i > window.__calls.findIndex((x) => x.cmd === "scene_place_asset")), { timeout: 30000 });

  // A double-click places the same way.
  await page.click('li[data-path="assets/textures/favicon.png"]');
  await page.click('li[data-path="assets/textures/favicon.png"]', { count: 2 });
  await new Promise((r) => setTimeout(r, 1500));
  const placeCalls = await page.evaluate(() => window.__calls.filter((c) => c.cmd === "scene_place_asset").map((c) => c.args.asset));
  assert.deepEqual(placeCalls, ["assets/two-tris.glb", "assets/textures/favicon.png"], `place calls after double-click: ${JSON.stringify(placeCalls)}`);
  assert.deepEqual(diag.errors, [], "no page errors while placing");
});

test("import through the native dialog adds the asset to the list and selects it", { timeout: 300000 }, async (t) => {
  const { page, diag } = await openPanel(t);
  await page.evaluate(() => { window.__dialogResult = { canceled: false, filePaths: ["/tmp/new-prop.glb"] }; });
  await page.click("#abImport");
  await page.waitForFunction(() => window.winterAssets.rows().includes("assets/new-prop.glb"), { timeout: 30000 });
  assert.equal(await page.evaluate(() => window.winterAssets.selected()), "assets/new-prop.glb");
  const calls = await page.evaluate(() => window.__calls.filter((c) => c.cmd === "asset_import").map((c) => c.args.source));
  assert.deepEqual(calls, ["/tmp/new-prop.glb"]);
  assert.deepEqual(diag.errors, [], "no page errors while importing");
});
