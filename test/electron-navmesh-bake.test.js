// The editor's navmesh_bake command must work on a freshly created project: projects are never
// seeded with recast.wasm, and the backend must load its helper modules from the compiled engine
// (dist/), not from the TypeScript sources. Baking real scene geometry through the command table
// and then querying the saved navmesh from PlaySession proves the whole editor chain:
// command -> gltf parse -> Recast bake -> validated scene save -> Play navigation query.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Buffer } from "node:buffer";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const project = require("../desktop-electron/backend/project.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-bake-${tag}-`));
const GLB_FIXTURE = resolve(here, "fixtures", "two-tris.glb");
const ENGINE_DIR = resolve(here, "..", "desktop", "ui", "engine");
const PLAYER_DIR = resolve(here, "..", "desktop-electron", "player");

test("navmesh_bake bakes a fresh project's scene geometry and PlaySession queries the result", async () => {
  const root = join(tempDir("proj"), "proj");
  project.createProject(root, "Bake Demo");
  project.importAsset(root, GLB_FIXTURE); // -> assets/two-tris.glb

  const scenePath = "scenes/main.scene.json";
  const scene = project.loadScene(root, scenePath);
  // two-tris.glb is drawn in the XY plane facing +Z; rotating it -90 degrees about X lays it flat
  // facing up, which is what Recast marks walkable. The navmesh entity starts with placeholder
  // data because validation requires a navmesh entity to carry decodable data to be saved.
  const floorId = scene.nextId;
  const navId = scene.nextId + 1;
  const sq = Math.SQRT1_2;
  scene.entities.push(
    {
      id: floorId, name: "Floor", parent: null,
      transform: { position: [0, 0, 0], rotation: [-sq, 0, 0, sq], scale: [1, 1, 1] },
      mesh: "assets/two-tris.glb",
      navmeshSource: true,
    },
    {
      id: navId, name: "Navmesh", parent: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      navmesh: { data: "AA==", cellSize: 0.2, agentHeight: 2, agentRadius: 0.4 },
    },
  );
  scene.nextId = navId + 1;
  project.saveScene(root, scenePath, scene);

  const invoke = createInvoker({
    settingsPath: join(tempDir("cmd"), "s.json"),
    secrets: { save() {}, load: () => null, has: () => false },
    gameExport: { engineDir: ENGINE_DIR, playerDir: PLAYER_DIR },
  });
  // No `sources` on purpose: the command must discover the mesh through the entity's
  // navmeshSource flag, which is the editor's default discovery path.
  const result = await invoke("navmesh_bake", {
    path: root,
    scene: scenePath,
    entity: navId,
    params: { cellSize: 0.2, cellHeight: 0.1, agentHeight: 2, agentRadius: 0.4, agentMaxClimb: 0.4, maxSlopeDegrees: 45 },
  });
  assert.ok(result.triangles > 0, `baked ${result.triangles} triangles`);

  const saved = project.loadScene(root, scenePath);
  const baked = saved.entities.find((e) => e.id === navId).navmesh;
  assert.notEqual(baked.data, "AA==", "the bake replaced the placeholder data");
  assert.ok(Buffer.from(baked.data, "base64").length > 1, "baked navmesh data decodes to real bytes");

  // PlaySession loads exactly what the editor saved, using the engine's recast.wasm.
  const { PlaySession } = await import("../dist/game/runtime/play-session.js");
  const { createWorld3D } = await import("../dist/physics/world3d.js");
  const navWasm = readFileSync(join(ENGINE_DIR, "wasm", "recast.wasm"));
  const session = await PlaySession.start(
    [{ id: navId, name: "Navmesh", hasParent: false, navmesh: baked, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
    { createWorld: createWorld3D, navWasm },
  );
  try {
    const hit = session.navmeshNearestPoint(navId, [-3, 0.2, 0], [3, 4, 3]);
    assert.ok(hit, "nearest walkable point found on the baked navmesh");
    // The fixture is three disjoint pieces; only the solid rectangle at the left survives Recast's
    // agent-radius erosion, so the path stays inside it (x -3.1 .. -2.1 after a 0.4 m radius).
    const path = session.navmeshFindPath(navId, [-2.9, 0, 0], [-2.3, 0, 0]);
    assert.equal(path.status, "ok", `path status: ${path.status}`);
    assert.ok(path.points.length >= 2, `path has ${path.points.length} points`);
  } finally {
    session.stop();
  }
});
