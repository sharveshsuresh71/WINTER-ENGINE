// HLOD (Hierarchical Level of Detail) — Cluster generation + hierarchical visibility for WINTER ENGINE
//
// Generates HLOD clusters from scene geometry, builds hierarchical bounding volumes,
// and provides runtime visibility culling with LOD selection.
//
// Pipeline:
//   1. Cluster scene meshes by spatial proximity and material similarity
//   2. Generate simplified proxy meshes for each cluster (HLOD 0 = original, HLOD 1+ = simplified)
//   3. Build hierarchical BVH over clusters for fast frustum/occlusion culling
//   4. Runtime: traverse hierarchy, select appropriate LOD per cluster based on screen size/distance

import type { Vec3 } from "./animation.js";

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
  materialId: number;
  bounds: MeshBounds;
  transform: Float32Array; // column-major 4x4
}

export interface MeshBounds {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  radius: number;
}

export interface HLODCluster {
  id: number;
  level: number;           // 0 = original meshes, 1+ = HLOD levels
  meshIds: number[];       // Indices into original mesh list
  bounds: MeshBounds;
  proxyMesh?: ProxyMesh;   // Simplified mesh for this cluster
  children: number[];      // Child cluster IDs (hierarchy)
  parent: number | null;   // Parent cluster ID
  screenSizeThreshold: number; // Switch to this LOD when screen size < threshold
}

export interface ProxyMesh {
  positions: Float32Array;
  indices: Uint32Array;
  materialId: number;
  vertexCount: number;
  triangleCount: number;
  bounds: MeshBounds;
}

export interface HLODBuildOptions {
  maxClusterSize: number;          // Max triangles per cluster
  maxClustersPerLevel: number;     // Max clusters at each LOD level
  simplificationRatio: number;     // Target triangle reduction per level (0.5 = 50%)
  minProxyTriangles: number;       // Minimum triangles for proxy mesh
  clusterSpacing: number;          // Spatial clustering distance threshold
  screenSizeThresholds: number[];  // Screen size thresholds per LOD level (pixels)
  maxLevels: number;               // Maximum HLOD levels (including 0)
}

export interface HLODHierarchy {
  clusters: HLODCluster[];
  rootClusterIds: number[];
  totalOriginalTriangles: number;
  totalProxyTriangles: number;
  buildTimeMs: number;
}

export interface VisibilityResult {
  visibleClusters: number[];
  lodSelections: Map<number, number>; // clusterId -> LOD level
  culledTriangles: number;
  renderedTriangles: number;
}

/**
 * Computes axis-aligned bounding box for a mesh.
 */
export function computeMeshBounds(positions: Float32Array, transform: Float32Array): MeshBounds {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;

    // Transform position
    const tx = transform[0] * x + transform[4] * y + transform[8] * z + transform[12];
    const ty = transform[1] * x + transform[5] * y + transform[9] * z + transform[13];
    const tz = transform[2] * x + transform[6] * y + transform[10] * z + transform[14];

    minX = Math.min(minX, tx); maxX = Math.max(maxX, tx);
    minY = Math.min(minY, ty); maxY = Math.max(maxY, ty);
    minZ = Math.min(minZ, tz); maxZ = Math.max(maxZ, tz);
  }

  const center: Vec3 = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const radius = Math.hypot(maxX - center[0], maxY - center[1], maxZ - center[2]);

  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center, radius };
}

/**
 * Spatial clustering using grid-based spatial hashing.
 */
function spatialCluster(meshes: MeshData[], options: HLODBuildOptions): number[][] {
  const cellSize = options.clusterSpacing;
  const grid = new Map<string, number[]>(); // cellKey -> mesh indices

  for (let i = 0; i < meshes.length; i++) {
    const bounds = meshes[i].bounds;
    const cx = Math.floor(bounds.center[0] / cellSize);
    const cy = Math.floor(bounds.center[1] / cellSize);
    const cz = Math.floor(bounds.center[2] / cellSize);
    const key = `${cx},${cy},${cz}`;

    if (!grid.has(key)) grid.set(key, []);
    grid.get(key)!.push(i);
  }

  const clusters: number[][] = [];
  for (const indices of grid.values()) {
    if (indices.length > options.maxClusterSize) {
      // Split large clusters by material
      const byMaterial = new Map<number, number[]>();
      for (const idx of indices) {
        const mid = meshes[idx].materialId;
        if (!byMaterial.has(mid)) byMaterial.set(mid, []);
        byMaterial.get(mid)!.push(idx);
      }
      for (const matIndices of byMaterial.values()) {
        if (matIndices.length > options.maxClusterSize) {
          // Further split by spatial subdivision
          clusters.push(...subdivideCluster(matIndices, meshes, options.maxClusterSize));
        } else {
          clusters.push(matIndices);
        }
      }
    } else {
      clusters.push(indices);
    }
  }

  return clusters;
}

function subdivideCluster(indices: number[], meshes: MeshData[], maxSize: number): number[][] {
  const result: number[][] = [];
  let current: number[] = [];

  for (const idx of indices) {
    current.push(idx);
    if (current.length >= maxSize) {
      result.push(current);
      current = [];
    }
  }
  if (current.length > 0) result.push(current);
  return result;
}

/**
 * Generates a simplified proxy mesh for a cluster using quadric error metrics (simplified).
 * This is a placeholder - production would use a proper mesh simplification library.
 */
function generateProxyMesh(clusterMeshes: MeshData[], targetTriangles: number): ProxyMesh {
  // Merge all meshes in cluster
  let totalVertices = 0;
  let totalTriangles = 0;
  for (const m of clusterMeshes) {
    totalVertices += m.positions.length / 3;
    totalTriangles += m.indices.length / 3;
  }

  // If already simple enough, return merged mesh
  if (totalTriangles <= targetTriangles) {
    return mergeMeshes(clusterMeshes);
  }

  // Simplified: just return a bounding box proxy
  // Production would use proper mesh simplification (e.g., quadric decimation)
  return generateBoundsProxy(clusterMeshes);
}

function mergeMeshes(meshes: MeshData[]): ProxyMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  let materialId = meshes[0]?.materialId ?? 0;
  let vertexOffset = 0;

  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i += 3) {
      // Transform to world space
      const x = m.positions[i]!;
      const y = m.positions[i + 1]!;
      const z = m.positions[i + 2]!;
      const tx = m.transform[0] * x + m.transform[4] * y + m.transform[8] * z + m.transform[12];
      const ty = m.transform[1] * x + m.transform[5] * y + m.transform[9] * z + m.transform[13];
      const tz = m.transform[2] * x + m.transform[6] * y + m.transform[10] * z + m.transform[14];
      positions.push(tx, ty, tz);
    }
    for (let i = 0; i < m.indices.length; i++) {
      indices.push(m.indices[i]! + vertexOffset);
    }
    vertexOffset += m.positions.length / 3;
  }

  const bounds = computeMergedBounds(meshes);
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    materialId,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    bounds,
  };
}

function generateBoundsProxy(meshes: MeshData[]): ProxyMesh {
  // Generate a simple box proxy from combined bounds
  const bounds = computeMergedBounds(meshes);
  const min = bounds.min, max = bounds.max;

  // Box vertices (8 corners)
  const positions = [
    min[0], min[1], min[2], max[0], min[1], min[2],
    max[0], max[1], min[2], min[0], max[1], min[2],
    min[0], min[1], max[2], max[0], min[1], max[2],
    max[0], max[1], max[2], min[0], max[1], max[2],
  ];

  // Box triangles (12 triangles = 36 indices)
  const indices = [
    0, 2, 1, 0, 3, 2, // bottom
    4, 5, 6, 4, 6, 7, // top
    0, 1, 5, 0, 5, 4, // front
    2, 6, 7, 2, 7, 3, // back
    0, 4, 7, 0, 7, 3, // left
    1, 2, 6, 1, 6, 5, // right
  ];

  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    materialId: meshes[0]?.materialId ?? 0,
    vertexCount: 8,
    triangleCount: 12,
    bounds,
  };
}

function computeMergedBounds(meshes: MeshData[]): MeshBounds {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (const m of meshes) {
    const b = m.bounds;
    minX = Math.min(minX, b.min[0]); maxX = Math.max(maxX, b.max[0]);
    minY = Math.min(minY, b.min[1]); maxY = Math.max(maxY, b.max[1]);
    minZ = Math.min(minZ, b.min[2]); maxZ = Math.max(maxZ, b.max[2]);
  }

  const center: Vec3 = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const radius = Math.hypot(maxX - center[0], maxY - center[1], maxZ - center[2]);
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center, radius };
}

/**
 * Builds HLOD hierarchy from scene meshes.
 */
export function buildHLODHierarchy(meshes: MeshData[], options: HLODBuildOptions): HLODHierarchy {
  const startTime = performance.now();

  // Level 0: original meshes as individual clusters
  const level0Clusters: HLODCluster[] = meshes.map((m, i) => ({
    id: i,
    level: 0,
    meshIds: [i],
    bounds: m.bounds,
    children: [],
    parent: null,
    screenSizeThreshold: options.screenSizeThresholds[0] ?? Infinity,
  }));

  let allClusters = [...level0Clusters];
  let nextClusterId = meshes.length;

  // Build higher LOD levels
  for (let level = 1; level < options.maxLevels; level++) {
    const prevLevel = allClusters.filter(c => c.level === level - 1);
    if (prevLevel.length === 0) break;

    // Cluster previous level clusters
    const prevMeshes = prevLevel.map(c => ({
      positions: new Float32Array(0), // Not used for clustering
      indices: new Uint32Array(0),
      materialId: 0,
      bounds: c.bounds,
      transform: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]),
    }));

    const clusters = spatialCluster(prevMeshes, {
      ...options,
      maxClusterSize: options.maxClustersPerLevel,
    });

    const levelClusters: HLODCluster[] = clusters.map((clusterIndices, ci) => {
      const childClusters = clusterIndices.map(idx => prevLevel[idx].id);
      const mergedBounds = mergeClusterBounds(childClusters.map(id => allClusters[id].bounds));
      const proxyMesh = generateProxyMesh(
        childClusters.map(id => meshes[allClusters[id].meshIds[0]]), // Approximation
        Math.floor((meshes[0]?.indices.length ?? 100) * Math.pow(options.simplificationRatio, level))
      );

      const clusterId = nextClusterId++;
      for (const childId of childClusters) {
        allClusters[childId].parent = clusterId;
      }

      return {
        id: clusterId,
        level,
        meshIds: childClusters.flatMap(id => allClusters[id].meshIds),
        bounds: mergedBounds,
        proxyMesh,
        children: childClusters,
        parent: null,
        screenSizeThreshold: options.screenSizeThresholds[level] ?? 0,
      };
    });

    allClusters.push(...levelClusters);
  }

  // Find root clusters (those with no parent)
  const rootClusterIds = allClusters.filter(c => c.parent === null).map(c => c.id);

  const buildTimeMs = performance.now() - startTime;
  const totalOriginalTriangles = meshes.reduce((sum, m) => sum + m.indices.length / 3, 0);
  const totalProxyTriangles = allClusters
    .filter(c => c.proxyMesh)
    .reduce((sum, c) => sum + (c.proxyMesh?.triangleCount ?? 0), 0);

  return {
    clusters: allClusters,
    rootClusterIds,
    totalOriginalTriangles,
    totalProxyTriangles,
    buildTimeMs,
  };
}

function mergeClusterBounds(boundsList: MeshBounds[]): MeshBounds {
  if (boundsList.length === 0) {
    return { min: [0,0,0], max: [0,0,0], center: [0,0,0], radius: 0 };
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const b of boundsList) {
    minX = Math.min(minX, b.min[0]); maxX = Math.max(maxX, b.max[0]);
    minY = Math.min(minY, b.min[1]); maxY = Math.max(maxY, b.max[1]);
    minZ = Math.min(minZ, b.min[2]); maxZ = Math.max(maxZ, b.max[2]);
  }
  const center: Vec3 = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const radius = Math.hypot(maxX - center[0], maxY - center[1], maxZ - center[2]);
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center, radius };
}

/**
 * Runtime HLOD visibility culling and LOD selection.
 */
export class HLODCuller {
  private clusters: HLODCluster[];
  private clusterById: Map<number, HLODCluster>;

  constructor(hierarchy: HLODHierarchy) {
    this.clusters = hierarchy.clusters;
    this.clusterById = new Map(hierarchy.clusters.map(c => [c.id, c]));
  }

  /**
   * Performs frustum culling and LOD selection for a camera.
   */
  cullAndSelectLOD(
    frustumPlanes: Float32Array[], // 6 planes [normal.x, normal.y, normal.z, distance]
    cameraPosition: Vec3,
    viewProjection: Float32Array,
    viewportWidth: number,
    viewportHeight: number
  ): VisibilityResult {
    const visibleClusters: number[] = [];
    const lodSelections = new Map<number, number>();
    let culledTriangles = 0;
    let renderedTriangles = 0;

    // Start from root clusters
    for (const rootId of this.clusters.filter(c => c.parent === null).map(c => c.id)) {
      this.traverseCluster(rootId, frustumPlanes, cameraPosition, viewProjection,
        viewportWidth, viewportHeight, visibleClusters, lodSelections);
    }

    // Count triangles
    for (const [clusterId, lodLevel] of lodSelections) {
      const cluster = this.clusterById.get(clusterId)!;
      const triangles = lodLevel === 0
        ? cluster.meshIds.length // Approximation - would use actual triangle counts
        : cluster.proxyMesh?.triangleCount ?? 0;
      renderedTriangles += triangles;
    }

    // Estimate culled triangles
    const totalTriangles = this.clusters.reduce((sum, c) => {
      return sum + (c.level === 0 ? c.meshIds.length : c.proxyMesh?.triangleCount ?? 0);
    }, 0);
    culledTriangles = totalTriangles - renderedTriangles;

    return { visibleClusters, lodSelections, culledTriangles, renderedTriangles };
  }

  private traverseCluster(
    clusterId: number,
    frustumPlanes: Float32Array[],
    cameraPosition: Vec3,
    viewProjection: Float32Array,
    viewportWidth: number,
    viewportHeight: number,
    visibleClusters: number[],
    lodSelections: Map<number, number>
  ): void {
    const cluster = this.clusterById.get(clusterId)!;

    // Frustum culling
    if (!this.boundsInFrustum(cluster.bounds, frustumPlanes)) {
      return;
    }

    // Compute screen-space size of cluster bounds
    const screenSize = this.computeScreenSize(cluster.bounds, cameraPosition, viewProjection, viewportWidth, viewportHeight);

    // Select LOD level based on screen size
    let selectedLOD = cluster.level;
    for (let level = cluster.level + 1; level < this.getMaxLevel(); level++) {
      if (screenSize < cluster.screenSizeThreshold) {
        selectedLOD = level;
      } else {
        break;
      }
    }

    // If this is a leaf or selected LOD matches, add to visible
    if (selectedLOD === cluster.level || cluster.children.length === 0) {
      visibleClusters.push(clusterId);
      lodSelections.set(clusterId, selectedLOD);
    } else {
      // Traverse children at higher LOD
      for (const childId of cluster.children) {
        this.traverseCluster(childId, frustumPlanes, cameraPosition, viewProjection,
          viewportWidth, viewportHeight, visibleClusters, lodSelections);
      }
    }
  }

  private boundsInFrustum(bounds: MeshBounds, planes: Float32Array[]): boolean {
    const center = bounds.center;
    const radius = bounds.radius;

    for (const plane of planes) {
      const dist = plane[0] * center[0] + plane[1] * center[1] + plane[2] * center[2] + plane[3];
      if (dist < -radius) return false;
    }
    return true;
  }

  private computeScreenSize(
    bounds: MeshBounds,
    cameraPos: Vec3,
    viewProj: Float32Array,
    vpWidth: number,
    vpHeight: number
  ): number {
    // Project bounds center to clip space
    const x = bounds.center[0];
    const y = bounds.center[1];
    const z = bounds.center[2];

    const clipX = viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12];
    const clipY = viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13];
    const clipW = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];

    if (clipW <= 0) return 0;

    const ndcX = clipX / clipW;
    const ndcY = clipY / clipW;

    // Project radius to screen space (approximate)
    const dist = Math.hypot(x - cameraPos[0], y - cameraPos[1], z - cameraPos[2]);
    const fov = Math.atan(1 / viewProj[5]) * 2; // Approximate from projection matrix
    const screenRadius = (bounds.radius / dist) * (vpHeight / Math.tan(fov * 0.5));

    return screenRadius * 2; // Diameter in pixels
  }

  private getMaxLevel(): number {
    return Math.max(...this.clusters.map(c => c.level)) + 1;
  }
}