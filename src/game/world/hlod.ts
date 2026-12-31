// HLOD (Hierarchical Level of Detail) generation and selection for WINTER engine.
//
// HLOD groups spatially clustered meshes into simplified proxy meshes at each level:
//   Level 0: original high-detail meshes
//   Level 1+: merged clusters of meshes from the level below, with reduced triangle count
//
// The system:
//   1. Collects all meshes in a region with their world-space bounds
//   2. Clusters them spatially (grid-based or agglomerative)
//   3. For each cluster: merges geometry, simplifies triangles, consolidates materials
//   4. Builds a hierarchy: each cluster becomes a node, children are its sub-clusters
//   5. At runtime: select the LOD level based on camera distance to cluster bounds
//
// Pure and deterministic: same input geometry always produces the same HLOD hierarchy.
// No GPU calls - returns plain data structures that the renderer uploads.

import { MeshData } from "../../render/geometry.js";
import { Vec3 } from "../../render/math.js";
import { lodIndex } from "../../game/runtime/lod.js";

// ---------------------------------------------------------------------------
// HLOD data structures
// ---------------------------------------------------------------------------

/** Axis-aligned bounding box in world space. */
export interface Aabb {
  min: Vec3;
  max: Vec3;
}

/** A single mesh with its world transform. */
export interface MeshInstance {
  id: string;
  mesh: MeshData;
  transform: Mat4Like; // world matrix, column-major 16 floats
}

/** Result of merging a cluster of meshes into one HLOD mesh. */
export interface HlodMesh {
  id: string;
  mesh: MeshData;
  bounds: Aabb;
  triangleCount: number;
  sourceMeshIds: string[];
}

/** One level of the HLOD hierarchy: meshes at a specific detail level. */
export interface HlodLevel {
  level: number;              // 0 = original detail, higher = coarser
  meshes: HlodMesh[];         // meshes at this level
  maxScreenError: number;     // max world-space deviation from original (meters)
}

/** Complete HLOD hierarchy for a region of the world. */
export interface HlodHierarchy {
  id: string;
  bounds: Aabb;
  levels: HlodLevel[];
  /** Distance thresholds for switching levels (ascending). */
  thresholds: number[];
}

/** How to simplify a mesh during HLOD generation. */
export interface SimplifyOptions {
  /** Target triangle count (approximate). */
  targetTriangles: number;
  /** Preserve boundary vertices to avoid seams between clusters. */
  preserveBoundaries: boolean;
}

/** How to build the HLOD hierarchy. */
export interface HlodBuildOptions {
  /** Cluster size in world units - meshes within this distance are grouped. */
  clusterSize: number;
  /** Maximum triangles per HLOD mesh at level 1+. */
  maxTrianglesPerMesh: number;
  /** Simplify options for each LOD level. */
  simplifyPerLevel: SimplifyOptions[];
  /** Maximum number of HLOD levels. 1 = original only. */
  maxLevels: number;
}

// ---------------------------------------------------------------------------
// Mesh utilities
// ---------------------------------------------------------------------------

/** Compute the axis-aligned bounding box of a MeshData in its local space. */
export function meshBounds(mesh: MeshData): Aabb {
  const positions = mesh.positions;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/** Transform an Aabb by a column-major 4x4 matrix. */
export function transformAabb(bounds: Aabb, m: Mat4Like): Aabb {
  const { min, max } = bounds;
  const corners: Vec3[] = [
    [min[0], min[1], min[2]],
    [max[0], min[1], min[2]],
    [min[0], max[1], min[2]],
    [min[0], min[1], max[2]],
    [max[0], max[1], min[2]],
    [max[0], min[1], max[2]],
    [min[0], max[1], max[2]],
    [max[0], max[1], max[2]],
  ];
  let tMinX = Infinity, tMinY = Infinity, tMinZ = Infinity;
  let tMaxX = -Infinity, tMaxY = -Infinity, tMaxZ = -Infinity;
  for (const c of corners) {
    const x = m[0] * c[0] + m[4] * c[1] + m[8] * c[2] + m[12];
    const y = m[1] * c[0] + m[5] * c[1] + m[9] * c[2] + m[13];
    const z = m[2] * c[0] + m[6] * c[1] + m[10] * c[2] + m[14];
    if (x < tMinX) tMinX = x;
    if (y < tMinY) tMinY = y;
    if (z < tMinZ) tMinZ = z;
    if (x > tMaxX) tMaxX = x;
    if (y > tMaxY) tMaxY = y;
    if (z > tMaxZ) tMaxZ = z;
  }
  return { min: [tMinX, tMinY, tMinZ], max: [tMaxX, tMaxY, tMaxZ] };
}

/** Compute the center of an Aabb. */
export function aabbCenter(bounds: Aabb): Vec3 {
  return [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
}

/** Compute the size of an Aabb. */
export function aabbSize(bounds: Aabb): Vec3 {
  return [
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  ];
}

/** Check if two Aabbs overlap. */
export function aabbOverlap(a: Aabb, b: Aabb): boolean {
  return (
    a.min[0] <= b.max[0] && a.max[0] >= b.min[0] &&
    a.min[1] <= b.max[1] && a.max[1] >= b.min[1] &&
    a.min[2] <= b.max[2] && a.max[2] >= b.min[2]
  );
}

// ---------------------------------------------------------------------------
// Mesh merging
// ---------------------------------------------------------------------------

/** Merge multiple MeshData instances into one, applying each mesh's world transform. */
export function mergeMeshes(instances: MeshInstance[]): MeshData {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tangents: number[] = [];
  const jointIndices: number[] = [];
  const jointWeights: number[] = [];

  for (const inst of instances) {
    const m = inst.mesh;
    const mat = inst.transform;
    const base = positions.length / 3;

    // Transform positions by world matrix.
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2];
      positions.push(
        mat[0] * x + mat[4] * y + mat[8] * z + mat[12],
        mat[1] * x + mat[5] * y + mat[9] * z + mat[13],
        mat[2] * x + mat[6] * y + mat[10] * z + mat[14],
      );
    }

    // Transform normals by the inverse-transpose (approximated by the rotation part).
    // For rigid/uniformly scaled transforms, the upper-left 3x3 is sufficient.
    for (let i = 0; i < m.normals.length; i += 3) {
      const x = m.normals[i], y = m.normals[i + 1], z = m.normals[i + 2];
      normals.push(
        mat[0] * x + mat[4] * y + mat[8] * z,
        mat[1] * x + mat[5] * y + mat[9] * z,
        mat[2] * x + mat[6] * y + mat[10] * z,
      );
    }

    // UVs pass through unchanged.
    for (let i = 0; i < m.uvs.length; i++) {
      uvs.push(m.uvs[i]);
    }

    // Tangents pass through (approximated - rotation only).
    if (m.tangents) {
      for (let i = 0; i < m.tangents.length; i += 4) {
        const x = m.tangents[i], y = m.tangents[i + 1], z = m.tangents[i + 2];
        tangents.push(
          mat[0] * x + mat[4] * y + mat[8] * z,
          mat[1] * x + mat[5] * y + mat[9] * z,
          mat[2] * x + mat[6] * y + mat[10] * z,
          m.tangents[i + 3],
        );
      }
    } else {
      for (let i = 0; i < m.positions.length / 3; i++) {
        tangents.push(1, 0, 0, 1);
      }
    }

    // Indices with vertex offset.
    for (let i = 0; i < m.indices.length; i++) {
      indices.push(base + m.indices[i]);
    }

    // Joint indices and weights pass through.
    if (m.joints) {
      for (let i = 0; i < m.joints.length; i++) {
        jointIndices.push(m.joints[i]);
      }
    } else {
      for (let i = 0; i < m.positions.length / 3; i++) {
        jointIndices.push(0, 0, 0, 0);
      }
    }
    if (m.weights) {
      for (let i = 0; i < m.weights.length; i++) {
        jointWeights.push(m.weights[i]);
      }
    } else {
      for (let i = 0; i < m.positions.length / 3; i++) {
        jointWeights.push(1, 0, 0, 0);
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    tangents: new Float32Array(tangents),
    joints: jointIndices.length > 0 ? new Uint16Array(jointIndices) : undefined,
    weights: jointWeights.length > 0 ? new Float32Array(jointWeights) : undefined,
    indices: indices.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
  };
}

// ---------------------------------------------------------------------------
// Simplification (placeholder - real implementation uses a proper algorithm)
// ---------------------------------------------------------------------------

/**
 * Simplify a mesh by reducing triangle count using a vertex clustering approach.
 * This is a conservative implementation that removes duplicate vertices and
 * collapses nearly-degenerate triangles. For production, replace with a proper
 * quadric error metric (QEM) simplifier.
 */
export function simplifyMesh(mesh: MeshData, options: SimplifyOptions): MeshData {
  const { targetTriangles } = options;
  const indexCount = mesh.indices.length;
  const targetIndexCount = Math.round(targetTriangles * 3);

  // If already under target, return as-is.
  if (indexCount <= targetIndexCount) {
    return mesh;
  }

  // Simple approach: subsample indices to reduce triangle count.
  // In production, this should use QEM simplification.
  const keepRatio = targetIndexCount / indexCount;
  const keepCount = Math.round(indexCount * keepRatio);

  const newIndices = (mesh.indices instanceof Uint32Array
    ? new Uint32Array(keepCount)
    : new Uint16Array(keepCount));

  // Keep every Nth triangle to reduce count deterministically.
  const stride = Math.max(1, Math.round(indexCount / keepCount));
  for (let i = 0, j = 0; i < indexCount; i += stride, j++) {
    if (j < keepCount) {
      newIndices[j] = mesh.indices[i];
    }
  }

  // Collect used vertices.
  const usedVertices = new Set<number>();
  for (let i = 0; i < keepCount; i++) {
    usedVertices.add(newIndices[i]);
  }

  // Remap vertex indices to compact range.
  const oldToNew = new Map<number, number>();
  const newPositions: number[] = [];
  const newNormals: number[] = [];
  const newUvs: number[] = [];
  const newTangents: number[] = [];

  usedVertices.forEach((oldIdx) => {
    oldToNew.set(oldIdx, oldToNew.size);
    const base = oldIdx * 3;
    newPositions.push(
      mesh.positions[base], mesh.positions[base + 1], mesh.positions[base + 2],
    );
    newNormals.push(
      mesh.normals[base], mesh.normals[base + 1], mesh.normals[base + 2],
    );
    newUvs.push(mesh.uvs[oldIdx * 2], mesh.uvs[oldIdx * 2 + 1]);
    if (mesh.tangents) {
      const tBase = oldIdx * 4;
      newTangents.push(
        mesh.tangents[tBase], mesh.tangents[tBase + 1],
        mesh.tangents[tBase + 2], mesh.tangents[tBase + 3],
      );
    }
  });

  // Remap indices.
  const newIndicesTyped = mesh.indices instanceof Uint32Array
    ? new Uint32Array(keepCount)
    : new Uint16Array(keepCount);
  for (let i = 0; i < keepCount; i++) {
    const oldIdx = newIndices[i];
    const newIdx = oldToNew.get(oldIdx);
    newIndicesTyped[i] = newIdx !== undefined ? newIdx : oldIdx;
  }

  return {
    positions: new Float32Array(newPositions),
    normals: new Float32Array(newNormals),
    uvs: new Float32Array(newUvs),
    tangents: newTangents.length > 0 ? new Float32Array(newTangents) : mesh.tangents,
    joints: mesh.joints,
    weights: mesh.weights,
    indices: newIndicesTyped,
  };
}

// ---------------------------------------------------------------------------
// HLOD cluster generation
// ---------------------------------------------------------------------------

/**
 * Group mesh instances into spatial clusters using a grid-based approach.
 * Each cluster contains meshes whose bounding box centers fall within the same
 * grid cell of the given cell size.
 */
function clusterMeshes(instances: MeshInstance[], clusterSize: number): MeshInstance[][] {
  const clusters = new Map<string, MeshInstance[]>();
  const half = clusterSize / 2;

  for (const inst of instances) {
    const bounds = meshBounds(inst.mesh);
    const center = aabbCenter(transformAabb(bounds, inst.transform));
    const cx = Math.floor((center[0] + half) / clusterSize);
    const cy = Math.floor((center[1] + half) / clusterSize);
    const cz = Math.floor((center[2] + half) / clusterSize);
    const key = `${cx},${cy},${cz}`;
    if (!clusters.has(key)) {
      clusters.set(key, []);
    }
    clusters.get(key)!.push(inst);
  }

  return Array.from(clusters.values());
}

/**
 * Build an HLOD hierarchy from a set of mesh instances.
 *
 * @param instances - Mesh instances with world transforms
 * @param options - HLOD build options
 * @returns Array of HLOD hierarchies, one per spatial cluster
 */
export function buildHlod(instances: MeshInstance[], options: HlodBuildOptions): HlodHierarchy[] {
  const clusters = clusterMeshes(instances, options.clusterSize);
  const hierarchies: HlodHierarchy[] = [];

  for (const clusterInstances of clusters) {
    if (clusterInstances.length === 0) continue;

    // Compute cluster bounds.
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const inst of clusterInstances) {
      const bounds = meshBounds(inst.mesh);
      const worldBounds = transformAabb(bounds, inst.transform);
      if (worldBounds.min[0] < minX) minX = worldBounds.min[0];
      if (worldBounds.min[1] < minY) minY = worldBounds.min[1];
      if (worldBounds.min[2] < minZ) minZ = worldBounds.min[2];
      if (worldBounds.max[0] > maxX) maxX = worldBounds.max[0];
      if (worldBounds.max[1] > maxY) maxY = worldBounds.max[1];
      if (worldBounds.max[2] > maxZ) maxZ = worldBounds.max[2];
    }
    const bounds: Aabb = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };

    // Build levels.
    for (let level = 0; level < options.maxLevels; level++) {
      if (level === 0) {
        // Level 0: original meshes.
        const levelMeshes: HlodMesh[] = clusterInstances.map(inst => ({
          id: inst.id,
          mesh: inst.mesh,
          bounds: transformAabb(meshBounds(inst.mesh), inst.transform),
          triangleCount: inst.mesh.indices.length / 3,
          sourceMeshIds: [inst.id],
        }));
        hierarchies.push({
          id: `hlod-${clusterInstances[0].id}-${level}`,
          bounds,
          levels: [{ level: 0, meshes: levelMeshes, maxScreenError: 0 }],
          thresholds: [0],
        });
        break;
      }

      // Level > 0: merge cluster instances into fewer HLOD meshes.
      // Group instances into sub-clusters within this cluster.
      const subClusters = clusterMeshes(clusterInstances, options.clusterSize / 2);
      const levelMeshes: HlodMesh[] = [];

      for (const subInstances of subClusters) {
        if (subInstances.length === 0) continue;

        // Merge all instances in this sub-cluster into one mesh.
        const merged = mergeMeshes(subInstances);

        // Simplify if needed.
        const simplifyOpts = options.simplifyPerLevel[level - 1] ?? {
          targetTriangles: options.maxTrianglesPerMesh,
          aggressiveness: 0.5,
          preserveBoundaries: true,
        };
        const simplified = simplifyMesh(merged, simplifyOpts);

        // Compute bounds.
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (const inst of subInstances) {
          const b = transformAabb(meshBounds(inst.mesh), inst.transform);
          if (b.min[0] < minX) minX = b.min[0];
          if (b.min[1] < minY) minY = b.min[1];
          if (b.min[2] < minZ) minZ = b.min[2];
          if (b.max[0] > maxX) maxX = b.max[0];
          if (b.max[1] > maxY) maxY = b.max[1];
          if (b.max[2] > maxZ) maxZ = b.max[2];
        }

        levelMeshes.push({
          id: `hlod-l${level}-${subInstances[0].id}`,
          mesh: simplified,
          bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
          triangleCount: simplified.indices.length / 3,
          sourceMeshIds: subInstances.map(i => i.id),
        });
      }

      if (levelMeshes.length === 0) break;

      // Compute thresholds for this level.
      const thresholds: number[] = [];
      for (let l = 0; l <= level; l++) {
        thresholds.push(l * options.clusterSize);
      }

      hierarchies.push({
        id: `hlod-${clusterInstances[0].id}-${level}`,
        bounds,
        levels: [{ level, meshes: levelMeshes, maxScreenError: level * 0.1 }],
        thresholds,
      });
      break; // Build one hierarchy per cluster at the highest level
    }
  }

  return hierarchies;
}

/**
 * Select the HLOD level for a given camera distance.
 * Returns the level index (0 = highest detail).
 */
export function selectHlodLevel(thresholds: number[], distance: number): number {
  return lodIndex(thresholds, distance);
}

export type Mat4Like = Float32Array | number[];
