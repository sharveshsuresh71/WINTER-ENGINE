// The exported player must load a scene's baked navmesh through the Recast WASM that ships with
// the export, and run a crowd agent on it. A missing runtime, an id-type mismatch, or a crowd
// entity listed before its navmesh all make PlaySession.start() throw, which stops the player
// before the first frame. Reaching three frames with no failed requests therefore proves the
// whole chain: bake -> scene JSON -> export -> player fetch -> PlaySession -> Recast -> patrol.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { closeBrowser, closeServer } from "./harness/close.mjs";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const { exportGame } = require("../desktop-electron/backend/export-game.cjs");

const here = path.dirname(fileURLToPath(import.meta.url));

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
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// Bakes a real navmesh from a flat floor with the compiled Recast runtime, the same way the
// desktop bake command and play-session.test.js do, and returns it base64 like a saved scene.
async function bakeFloorNavmesh() {
  const { RecastRuntime } = await import("../dist/game/recast-navigation/native.js");
  const wasmBytes = await readFile(path.join(here, "..", "assets", "wasm", "recast.wasm"));
  const runtime = await RecastRuntime.create(wasmBytes);
  try {
    const half = 10;
    const a = [-half, 0, -half], b = [half, 0, -half], c = [half, 0, half], d = [-half, 0, half];
    const triangles = [[a, c, b], [a, d, c]];
    const positions = [];
    const indices = [];
    for (const [p, q, r] of triangles) {
      const base = positions.length / 3;
      positions.push(...p, ...q, ...r);
      indices.push(base, base + 1, base + 2);
    }
    const navMesh = runtime.buildNavMesh(new Float32Array(positions), new Uint32Array(indices), {
      cellSize: 0.2, cellHeight: 0.1, agentHeight: 2, agentRadius: 0.4,
      agentMaxClimb: 0.4, maxSlopeDegrees: 45,
    });
    return Buffer.from(navMesh.export()).toString("base64");
  } finally {
    if (runtime.dispose) runtime.dispose();
  }
}

test("exported game loads a baked navmesh through the shipped Recast WASM and runs a crowd agent on it", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "winter-export-navmesh-"));
  const projDir = path.join(tmp, "proj");
  const outDir = path.join(tmp, "exported");
  project.createProject(projDir, "NavmeshPatrolDemo");

  const scenePath = path.join(projDir, "scenes/main.scene.json");
  const scene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  // The crowd entity is listed BEFORE its navmesh on purpose: a scene keeps authoring order, and
  // Play must load the navmesh first whatever the order. Scene ids are numbers, which is how a
  // crowd agent's navmeshEntityId must match the navmesh entity's id.
  scene.entities.push(
    {
      id: 2, name: "Patrol", parent: null,
      transform: { ...transform, position: [-8, 0, 0] },
      crowd: {
        radius: 0.4, height: 1.8, speed: 3, acceleration: 12,
        navmeshEntityId: 1,
        patrolPoints: [{ x: -8, z: 0 }, { x: 8, z: 0 }],
      },
    },
    {
      id: 1, name: "Navmesh", parent: null, transform,
      navmesh: { data: await bakeFloorNavmesh(), cellSize: 0.2, agentHeight: 2, agentRadius: 0.4 },
    },
  );
  scene.nextId = 3;
  fs.writeFileSync(scenePath, JSON.stringify(scene, null, 2));

  const res = exportGame({
    projectRoot: projDir,
    dest: outDir,
    engineDir: path.resolve("desktop/ui/engine"),
    playerDir: path.resolve("desktop-electron/player"),
  });
  // The export ships the runtimes the player fetches at startup; without them the player fails
  // before the first frame with a fetch error.
  assert.ok(res.files.includes("engine/assets/wasm/recast.wasm"), "the export ships the Recast WASM");
  assert.ok(res.files.includes("engine/assets/wasm/ozz.wasm"), "the export ships the Ozz WASM");

  const { server, url } = await serveDir(outDir);
  const browser = await launchChrome(puppeteer);
  try {
    const page = await browser.newPage();
    const errors = [];
    const failed = [];
    page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    page.on("requestfailed", (r) => failed.push(`failed ${r.url()}: ${r.failure()?.errorText ?? "unknown"}`));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });

    await page.goto(url, { waitUntil: "domcontentloaded" });
    // start() throws on any navmesh or crowd failure, so three frames means the whole chain ran.
    await page.waitForFunction(() => Number(document.body.dataset.frames || "0") >= 3, { timeout: 30000 });

    const navmeshLoaded = await page.evaluate(() => document.body.dataset.navmesh);
    assert.equal(navmeshLoaded, "1", "Play loaded the scene's baked navmesh");

    // The agent patrols from x=-8 towards x=8 at 3 m/s; two samples a second apart must differ
    // and must have left the spawn point, which fails if the agent never got a path.
    const first = await page.evaluate(() => document.body.dataset.crowd);
    assert.ok(first, "the crowd agent's position is exposed for tests");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const second = await page.evaluate(() => document.body.dataset.crowd);
    assert.ok(second, "the crowd agent's position is still exposed");
    assert.notEqual(second, first, `the crowd agent should patrol (first=${first} second=${second})`);
    const movedX = Number(second.split(",")[0]);
    assert.ok(movedX > -7, `the crowd agent left its spawn (x=${movedX}, first=${first})`);

    assert.deepEqual(failed, [], "the exported game requested resources that were not served");
    assert.deepEqual(errors, []);
  } finally {
    try { await closeBrowser(browser); } catch { /* best effort */ }
    try { await closeServer(server); } catch { /* best effort */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
