import type { NavBuildParams, RecastRuntime, NavMesh } from './native.js';

/** Minimal Babylon-compatible mesh surface used to keep the baker independent of editor packages. */
export interface NavigationSourceMesh {
  getVerticesData(kind: string): ArrayLike<number> | null;
  getIndices(): ArrayLike<number> | null;
  computeWorldMatrix?(force?: boolean): unknown;
  getWorldMatrix?(): { m: ArrayLike<number> };
  isEnabled?(): boolean;
  isVisible?: boolean;
  name?: string;
}

export interface BakedNavigationGeometry { positions: Float32Array; indices: Uint32Array; sourceMeshes: string[] }

/** Collects enabled mesh geometry and transforms vertices into world space before Recast voxelisation. */
export function collectNavigationGeometry(meshes: readonly NavigationSourceMesh[]): BakedNavigationGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const sourceMeshes: string[] = [];
  for (const mesh of meshes) {
    if (mesh.isEnabled && !mesh.isEnabled()) continue;
    if (mesh.isVisible === false) continue;
    mesh.computeWorldMatrix?.(true);
    const raw = mesh.getVerticesData('position');
    const rawIndices = mesh.getIndices();
    if (!raw || !rawIndices || raw.length < 9 || rawIndices.length < 3) continue;
    const matrix = mesh.getWorldMatrix?.()?.m;
    const base = positions.length / 3;
    for (let i = 0; i + 2 < raw.length; i += 3) {
      const x = raw[i]!, y = raw[i + 1]!, z = raw[i + 2]!;
      if (matrix && matrix.length >= 16) {
        const w = matrix[3]! * x + matrix[7]! * y + matrix[11]! * z + matrix[15]!;
        const iw = w && w !== 1 ? 1 / w : 1;
        positions.push((matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!) * iw,
          (matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!) * iw,
          (matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!) * iw);
      } else positions.push(x, y, z);
    }
    for (let i = 0; i + 2 < rawIndices.length; i += 3) {
      const a = Number(rawIndices[i]), b = Number(rawIndices[i + 1]), c = Number(rawIndices[i + 2]);
      if (a < 0 || b < 0 || c < 0 || a >= raw.length / 3 || b >= raw.length / 3 || c >= raw.length / 3) continue;
      indices.push(base + a, base + b, base + c);
    }
    sourceMeshes.push(mesh.name ?? `mesh-${sourceMeshes.length}`);
  }
  if (positions.length < 9 || indices.length < 3) throw new Error('No valid triangle geometry was found for navigation baking');
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), sourceMeshes };
}

/** Bakes a Detour navmesh directly from editor/runtime scene meshes. */
export function bakeNavigationFromScene(runtime: RecastRuntime, meshes: readonly NavigationSourceMesh[], params: NavBuildParams): { navMesh: NavMesh; geometry: BakedNavigationGeometry } {
  const geometry = collectNavigationGeometry(meshes);
  return { navMesh: runtime.buildNavMesh(geometry.positions, geometry.indices, params), geometry };
}
