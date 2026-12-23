// Glue between the game cores (src/game/*) and the WebGL renderer (src/render/*).
// The cores stay free of GL and Jolt; this file is where they meet the engine.
import type { PerspectiveCamera } from "../render/camera.js";
import type { MeshData } from "../render/geometry.js";
import { HeightField } from "./terrain3d/index.js";
import { generateGrass, GrassInstance } from "./godot-grass/index.js";
import { CameraManager, PhantomCamera3D, Vec3 as PVec3 } from "./phantom-camera/index.js";

// Drives the renderer camera from the highest-priority Phantom Camera.
// Returns false when no camera is enabled, and leaves the renderer camera alone.
// `target` is where the camera sits (the phantom camera follows it). `lookAt` is the point the
// camera faces; it defaults to `target`. Use a separate lookAt for a third-person camera that
// sits behind the character and looks at the character's head.
export function applyPhantomCamera(
  manager: CameraManager,
  camera: PerspectiveCamera,
  target: PVec3,
  dt: number,
  lookAt: PVec3 = target,
): boolean {
  const active = manager.select();
  if (!active || !(active instanceof PhantomCamera3D)) return false;
  const pos = active.update(target, dt);
  camera.position = [pos.x, pos.y, pos.z];
  camera.target = [lookAt.x, lookAt.y, lookAt.z];
  camera.update();
  return true;
}

// Triangle mesh for a heightfield, in local terrain space (origin at a corner).
// Chunk size: use 129x129 vertices (128 cells). That is 16,641 vertices, inside the renderer's 16-bit
// index limit, and 128 cells matches a Recast tile of 128 cells, so each terrain chunk is one navmesh tile.
export function heightFieldToMesh(field: HeightField): MeshData {
  const count = field.width * field.depth;
  if (count > 65536) throw new RangeError('terrain chunk exceeds 65536 vertices; split it into chunks');
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  let v = 0;
  for (let iz = 0; iz < field.depth; iz++) {
    for (let ix = 0; ix < field.width; ix++) {
      const x = ix * field.cellSize, z = iz * field.cellSize;
      const n = field.normal(x, z);
      positions.set([x, field.get(ix, iz), z], v * 3);
      normals.set([n.x, n.y, n.z], v * 3);
      uvs.set([ix / (field.width - 1), iz / (field.depth - 1)], v * 2);
      v++;
    }
  }
  const indices = new Uint16Array((field.width - 1) * (field.depth - 1) * 6);
  let k = 0;
  for (let iz = 0; iz < field.depth - 1; iz++) {
    for (let ix = 0; ix < field.width - 1; ix++) {
      const a = iz * field.width + ix, b = a + 1, c = a + field.width, d = c + 1;
      indices.set([a, c, b, b, c, d], k);
      k += 6;
    }
  }
  return { positions, normals, uvs, indices };
}

// Places grass on a heightfield. Positions come back in terrain space, the same
// space as heightFieldToMesh, so instances sit on the rendered surface.
export function grassOnHeightField(
  field: HeightField,
  options: { count: number; seed?: number; maxSlopeDegrees?: number; minScale?: number; maxScale?: number },
): GrassInstance[] {
  const width = (field.width - 1) * field.cellSize;
  const depth = (field.depth - 1) * field.cellSize;
  const hx = width / 2, hz = depth / 2;
  const grass = generateGrass({
    ...options,
    area: { width, depth },
    sampleHeight: (x, z) => field.sample(x + hx, z + hz),
    sampleNormal: (x, z) => field.normal(x + hx, z + hz),
  });
  return grass.map(g => ({ ...g, position: { x: g.position.x + hx, y: g.position.y, z: g.position.z + hz } }));
}
