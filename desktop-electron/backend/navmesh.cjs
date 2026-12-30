// Navmesh baking for the WINTER editor. Collects triangle geometry from scene mesh entities,
// bakes a Recast/Detour navmesh, and stores the result as base64 on a navmesh entity in the scene.
// Runs in the Electron backend (Node), so it can read asset files and load recast.wasm directly.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");

const RECAST_WASM = "assets/wasm/recast.wasm";

// The Recast runtime ships with the compiled engine (npm run desktop:ui copies it to wasm/), and a
// project may also pin its own copy under assets/wasm. Projects are created without wasm files, so
// the engine copy is the normal source; fail with both searched paths named instead of an ENOENT.
function resolveRecastWasm(root, engineDir) {
  const projectPath = project.resolveInProject(root, RECAST_WASM);
  if (fs.existsSync(projectPath)) return projectPath;
  const enginePath = engineDir ? path.join(engineDir, "wasm", "recast.wasm") : null;
  if (enginePath && fs.existsSync(enginePath)) return enginePath;
  throw new Error(
    `recast.wasm not found: looked in ${projectPath}${enginePath ? ` and ${enginePath}` : " (no engine directory was configured)"}. Run npm run desktop:ui to build the engine runtime.`
  );
}

// Collects triangle geometry from mesh entities referenced in the scene.
// Returns flat positions (x,y,z,...) and indices (triplet indices into positions).
async function collectSceneGeometry(root, scene, sourceEntityIds) {
  const { parseGltf } = await import("../../dist/render/gltf.js");
  const allPositions = [];
  const allIndices = [];
  let positionBase = 0;

  for (const entityId of sourceEntityIds) {
    const entity = scene.entities.find((e) => e.id === entityId);
    if (!entity || !entity.mesh) continue;

    const meshPath = project.resolveInProject(root, entity.mesh);
    const bytes = fs.readFileSync(meshPath);
    const model = parseGltf(bytes);

    const transform = entity.transform || { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    const pos = transform.position;
    const rot = transform.rotation;
    const scl = transform.scale;

    // Build a simple world matrix from the entity transform (column-major 4x4)
    const [x, y, z, w] = rot;
    const [sx, sy, sz] = scl;
    const m = [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      pos[0], pos[1], pos[2], 1,
    ];

    for (const prim of model.primitives) {
      const { positions: primPositions, indices: primIndices } = prim.mesh;
      if (!primPositions || !primIndices) continue;

      const count = primPositions.length / 3;
      const base = positionBase / 3;

      for (let i = 0; i < count * 3; i += 3) {
        const px = primPositions[i];
        const py = primPositions[i + 1];
        const pz = primPositions[i + 2];
        const wx = m[0] * px + m[4] * py + m[8] * pz + m[12];
        const wy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        const wz = m[2] * px + m[6] * py + m[10] * pz + m[14];
        allPositions.push(wx, wy, wz);
      }

      for (let i = 0; i < primIndices.length; i++) {
        allIndices.push(base + primIndices[i]);
      }

      positionBase += count * 3;
    }
  }

  return {
    positions: new Float32Array(allPositions),
    indices: new Uint32Array(allIndices),
  };
}

// Bakes a navmesh from scene geometry and stores it as base64 on the navmesh entity.
async function bakeNavmesh({ path: root, scene: scenePath, entity: entityId, sources, params, engineDir }) {
  // Load Recast WASM from the project when it pins one, otherwise from the compiled engine.
  const wasmPath = resolveRecastWasm(root, engineDir);
  const wasmBytes = fs.readFileSync(wasmPath);
  // The backend runs on plain Node, so it loads the compiled engine modules from dist/, like the
  // tests do; src/ only holds the TypeScript sources these are built from.
  const { RecastRuntime } = await import("../../dist/game/recast-navigation/native.js");
  const runtime = await RecastRuntime.create(wasmBytes);

  try {
    const scene = project.loadScene(root, scenePath);
    const sourceIds = sources || scene.entities
      .filter((e) => e.navmeshSource === true)
      .map((e) => e.id);

    const geometry = await collectSceneGeometry(root, scene, sourceIds);
    if (geometry.positions.length < 9 || geometry.indices.length < 3) {
      throw new Error("No valid triangle geometry found for navmesh baking");
    }

    const navMesh = runtime.buildNavMesh(geometry.positions, geometry.indices, params);
    const exported = navMesh.export();
    const base64 = Buffer.from(exported).toString("base64");

    // Build the navmesh entity data
    const navmeshData = {
      data: base64,
      cellSize: params.cellSize,
      agentHeight: params.agentHeight,
      agentRadius: params.agentRadius,
    };

    // Update the scene: set navmesh data on the target entity
    const next = structuredClone(scene);
    const e = next.entities.find((x) => x.id === entityId);
    if (!e) throw new Error(`entity ${entityId} not found`);
    e.navmesh = navmeshData;

    project.saveScene(root, scenePath, next);

    return {
      resolution: Math.round(Math.sqrt(geometry.positions.length / 3)),
      triangles: geometry.indices.length / 3,
      base64Length: base64.length,
    };
  } finally {
    if (runtime.dispose) runtime.dispose();
  }
}

module.exports = { bakeNavmesh, collectSceneGeometry };
