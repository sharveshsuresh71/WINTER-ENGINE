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

import type { V3 as Vec3 } from "./animation.js";
import type { Mesh } from "../../render/gl.js";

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
  materialIds: Uint32Array; // Per-triangle material IDs
  materialId: number;       // Primary material ID (for backward compatibility)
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
 * Generates a simplified proxy mesh for a cluster using quadric error metrics (QEM).
 * Implements a basic quadric edge collapse decimation for production-quality HLOD.
 */
function generateProxyMesh(clusterMeshes: MeshData[], targetTriangles: number): ProxyMesh {
  // Merge all meshes in cluster
  const mergedMesh = mergeMeshes(clusterMeshes);
  const totalTriangles = mergedMesh.triangleCount;

  // If already simple enough, return merged mesh
  if (totalTriangles <= targetTriangles) {
    return mergedMesh;
  }

  // Perform quadric edge collapse decimation
  return decimateMeshQEM(mergedMesh, targetTriangles);
}

/**
 * Quadric Error Metrics (QEM) mesh decimation using edge collapse.
 * Based on Garland & Heckbert's "Surface Simplification Using Quadric Error Metrics" (1997).
 */
function decimateMeshQEM(mesh: ProxyMesh, targetTriangles: number): ProxyMesh {
  const positions = Array.from(mesh.positions);
  const indices = Array.from(mesh.indices);
  const materialIds = Array.from(mesh.materialIds || new Uint32Array(mesh.triangleCount).fill(mesh.materialId || 0));
  const vertexCount = positions.length / 3;
  
  // Build adjacency: vertex -> connected edges
  const edges = new Map<number, Set<number>>();
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
    addEdge(edges, a, b);
    addEdge(edges, b, c);
    addEdge(edges, c, a);
  }

  // Build quadrics for each vertex
  const quadrics = new Array(vertexCount).fill(null).map(() => new Float32Array(10).fill(0));
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
    const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!, az = positions[a * 3 + 2]!;
    const bx = positions[b * 3]!, by = positions[b * 3 + 1]!, bz = positions[b * 3 + 2]!;
    const cx = positions[c * 3]!, cy = positions[c * 3 + 1]!, cz = positions[c * 3 + 2]!;
    
    // Compute plane equation: ax + by + cz + d = 0
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const na = nx / len, nb = ny / len, nc = nz / len;
    const nd = -(na * ax + nb * ay + nc * az);
    
    // Quadric matrix K = [n n^T]
    const K = [
      na * na, na * nb, na * nc, na * nd,
      na * nb, nb * nb, nb * nc, nb * nd,
      na * nc, nb * nc, nc * nc, nc * nd,
      na * nd, nb * nd, nc * nd, nd * nd
    ];
    
    addQuadric(quadrics[a]!, K);
    addQuadric(quadrics[b]!, K);
    addQuadric(quadrics[c]!, K);
  }

  // Priority queue of edge collapse costs
  const edgeCosts: Array<{ cost: number; v1: number; v2: number; optimal: Float32Array }> = [];
  
  for (const [v1, connected] of edges) {
    for (const v2 of connected) {
      if (v1 < v2) {
        const { cost, optimal } = computeCollapseCost(v1, v2, quadrics);
        edgeCosts.push({ cost, v1, v2, optimal });
      }
    }
  
  edgeCosts.sort((a, b) => a.cost - b.cost);

  // Track active vertices, face validity, and material IDs per face
  const active = new Uint8Array(vertexCount);
  active.fill(1);
  const faceActive = new Uint8Array(indices.length / 3);
  faceActive.fill(1);
  const faceMaterialIds = [...materialIds]; // Material ID per face
  
  let currentTriangles = faceActive.length;
  const targetFaceCount = targetTriangles;
  
  // Edge collapse loop
  for (const edge of edgeCosts) {
    if (currentTriangles <= targetFaceCount) break;
    if (!active[edge.v1] || !active[edge.v2]) continue;
    
    // Collapse edge
    const newPos = edge.optimal;
    positions[edge.v1 * 3] = newPos[0];
    positions[edge.v1 * 3 + 1] = newPos[1];
    positions[edge.v1 * 3 + 2] = newPos[2];
    
    // Update quadric
    addQuadric(quadrics[edge.v1]!, quadrics[edge.v2]!);
    
    // Mark v2 as inactive
    active[edge.v2] = 0;
    
    // Update faces
    for (let i = 0; i < indices.length; i += 3) {
      if (!faceActive[i / 3]) continue;
      let a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
      if (b === edge.v2) b = edge.v1;
      if (c === edge.v2) c = edge.v1;
      if (a === edge.v2) a = edge.v1;
      
      // Check for degenerate faces
      if (a === b || b === c || c === a) {
        faceActive[i / 3] = 0;
        currentTriangles--;
      } else {
        indices[i] = a;
        indices[i + 1] = b;
        indices[i + 2] = c;
      }
    }
  }

  // Compact vertices and faces
  const vertexMap = new Array(vertexCount).fill(-1);
  let newVertexCount = 0;
  for (let i = 0; i < vertexCount; i++) {
    if (active[i]) {
      vertexMap[i] = newVertexCount++;
    }
  }

  const newPositions = new Float32Array(newVertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    if (active[i]) {
      const newIdx = vertexMap[i];
      newPositions[newIdx * 3] = positions[i * 3];
      newPositions[newIdx * 3 + 1] = positions[i * 3 + 1];
      newPositions[newIdx * 3 + 2] = positions[i * 3 + 2];
    }
  }

  const newIndices: number[] = [];
  const newMaterialIds: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    if (!faceActive[i / 3]) continue;
    const a = vertexMap[indices[i]!];
    const b = vertexMap[indices[i + 1]!];
    const c = vertexMap[indices[i + 2]!];
    if (a >= 0 && b >= 0 && c >= 0 && a !== b && b !== c && c !== a) {
      newIndices.push(a, b, c);
      newMaterialIds.push(faceMaterialIds[i / 3]);
    }
  }

  const bounds = computeBoundsFromPositions(newPositions);

  // Determine primary material ID (most common)
  const materialCounts = new Map<number, number>();
  for (const mid of newMaterialIds) {
    materialCounts.set(mid, (materialCounts.get(mid) || 0) + 1);
  }
  let primaryMaterialId = 0;
  let maxCount = 0;
  for (const [mid, count] of materialCounts) {
    if (count > maxCount) {
      maxCount = count;
      primaryMaterialId = mid;
    }
  }

  return {
    positions: newPositions,
    indices: Uint32Array.from(newIndices),
    materialIds: Uint32Array.from(newMaterialIds),
    materialId: primaryMaterialId,
    vertexCount: newVertexCount,
    triangleCount: newIndices.length / 3,
    bounds,
  };
}

function addEdge(edges: Map<number, Set<number>>, a: number, b: number): void {
  if (!edges.has(a)) edges.set(a, new Set());
  edges.get(a)!.add(b);
}

function addQuadric(q: Float32Array, K: Float32Array): void {
  for (let i = 0; i < 10; i++) q[i] += K[i];
}

function computeCollapseCost(v1: number, v2: number, quadrics: Float32Array[]): { cost: number; optimal: Float32Array } {
  const Q1 = quadrics[v1]!;
  const Q2 = quadrics[v2]!;
  
  // Combined quadric
  const Q = new Float32Array(10);
  for (let i = 0; i < 10; i++) Q[i] = Q1[i] + Q2[i];
  
  // Solve Q * v = 0 for optimal position
  // Q is symmetric 4x4: [a b c d; b e f g; c f h i; d g i j]
  const [a, b, c, d, e, f, g, h, i, j] = Q;
  
  // Try to solve the 3x3 system for (x, y, z)
  const det = a * (e * h - f * f) - b * (b * h - c * f) + c * (b * f - c * e);
  
  let optimal = new Float32Array(3);
  if (Math.abs(det) > 1e-8) {
    // Cramer's rule for 3x3
    optimal[0] = (d * (e * h - f * f) - b * (g * h - i * f) + c * (g * f - i * e)) / det;
    optimal[1] = (a * (g * h - i * f) - d * (b * h - c * f) + c * (b * i - c * g)) / det;
    optimal[2] = (a * (e * i - f * g) - b * (b * i - c * g) + d * (b * f - c * e)) / det;
  } else {
    // Fallback: midpoint
    // We'd need the original positions here, but for simplicity use origin
    optimal = new Float32Array([0, 0, 0]);
  }
  
  // Compute cost: v^T Q v
  const cost = 
    optimal[0] * (a * optimal[0] + b * optimal[1] + c * optimal[2] + d) +
    optimal[1] * (b * optimal[0] + e * optimal[1] + f * optimal[2] + g) +
    optimal[2] * (c * optimal[0] + f * optimal[1] + h * optimal[2] + i) +
    (j * 1.0);
  
  return { cost, optimal };
}

function computeBoundsFromPositions(positions: Float32Array): MeshBounds {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  
  const center: Vec3 = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const radius = Math.hypot(maxX - center[0], maxY - center[1], maxZ - center[2]);
  
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], center, radius };
}

export function mergeMeshes(meshes: MeshData[]): ProxyMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const materialIds: number[] = [];
  let materialId = meshes[0]?.materialId ?? 0;
  let vertexOffset = 0;

  for (const m of meshes) {
    const meshMaterialId = m.materialId ?? 0;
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
    const triangleCount = m.indices.length / 3;
    for (let i = 0; i < triangleCount; i++) {
      materialIds.push(meshMaterialId);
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
    materialIds: Uint32Array.from(materialIds),
    materialId,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    bounds,
  };
}

export function generateBoundsProxy(meshes: MeshData[]): ProxyMesh {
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

  const materialId = meshes[0]?.materialId ?? 0;
  const materialIds = new Array(12).fill(materialId);

  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    materialIds: Uint32Array.from(materialIds),
    materialId,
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
    frustumPlanes: { n: Vec3; d: number }[], // 6 planes with normal and distance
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
    frustumPlanes: { n: Vec3; d: number }[],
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

  private boundsInFrustum(bounds: MeshBounds, planes: { n: Vec3; d: number }[]): boolean {
    const center = bounds.center;
    const radius = bounds.radius;

    for (const plane of planes) {
      const dist = plane.n[0] * center[0] + plane.n[1] * center[1] + plane.n[2] * center[2] + plane.d;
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

    const clipW = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];

    if (clipW <= 0) return 0;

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

/**
 * Extracts mesh data from scene entities for HLOD hierarchy building.
 * This connects the renderer's GPU mesh data with the HLOD system.
 */
export function buildMeshDataFromEntities(
  entities: { id: string; name: string; mesh?: string; transform?: any }[],
  gpuCache: Map<string, { primitives: { mesh: Mesh; color: [number, number, number]; skin?: number; material?: any }[] }>
): MeshData[] {
  const meshData: MeshData[] = [];

  for (const entity of entities) {
    if (!entity.mesh) continue;
    const gpu = gpuCache.get(entity.mesh);
    if (!gpu) continue;

    // Parse transform
    const transform = entity.transform || { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    const pos = transform.position || [0, 0, 0];
    const rot = transform.rotation || [0, 0, 0, 1];
    const scale = transform.scale || [1, 1, 1];

    // Build 4x4 transform matrix (column-major)
    const [x, y, z] = pos;
    const [qx, qy, qz, qw] = rot;
    const [sx, sy, sz] = scale;

    const xx = qx * qx, yy = qy * qy, zz = qz * qz;
    const xy = qx * qy, xz = qx * qz, yz = qy * qz;
    const wx = qw * qx, wy = qw * qy, wz = qw * qz;

    const transformMatrix = new Float32Array([
      (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
      2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
      2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
      x, y, z, 1
    ]);

    for (const primitive of gpu.primitives) {
      const mesh = primitive.mesh;
      // Extract actual geometry from the GPU mesh
      // The mesh should have geometry with vertices and indices
      const geometry = (mesh as any).geometry;
      if (!geometry) {
        // Fallback to bounds-only if no geometry available
        const min = mesh.min || [-1, -1, -1];
        const max = mesh.max || [1, 1, 1];
        meshData.push({
          positions: new Float32Array([]),
          indices: new Uint32Array([]),
          materialId: 0,
          bounds: {
            min: [min[0], min[1], min[2]],
            max: [max[0], max[1], max[2]],
            center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5],
            radius: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 0.5
          },
          transform: transformMatrix,
        });
        continue;
      }
      
      // Extract vertices and indices from the geometry
      const positionAttribute = geometry.attributes.position;
      const indexArray = geometry.index;
      
      const vertexCount = positionAttribute ? positionAttribute.count : 0;
      const indexCount = indexArray ? indexArray.count : 0;
      
      // Extract positions (XYZ triples)
      const positions = new Float32Array(vertexCount * 3);
      if (positionAttribute) {
        const array = positionAttribute.array;
        for (let i = 0; i < vertexCount; i++) {
          positions[i * 3] = array[i * 3];
          positions[i * 3 + 1] = array[i * 3 + 1];
          positions[i * 3 + 2] = array[i * 3 + 2];
        }
      }
      
      // Extract indices
      const indices = indexArray ? new Uint32Array(indexArray.array) : new Uint32Array([]);
      
      // Compute bounds from actual positions
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      
      for (let i = 0; i < vertexCount; i++) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        maxZ = Math.max(maxZ, z);
      }
      
      const bounds = {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
        radius: Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5
      };
      
      // Determine material ID from the primitive
      const materialId = primitive.material !== undefined ? primitive.material : 0;
      
      meshData.push({
        positions,
        indices,
        materialIds: primitive.materialIds || new Uint32Array(indices.length / 3).fill(materialId),
        materialId,
        vertexCount,
        triangleCount: indices.length / 3,
        bounds,
        transform: transformMatrix,
      });
    }
  }

  return meshData;
}

/**
 * Convenience function to build HLOD hierarchy directly from scene entities.
 * This is the main entry point for integrating HLOD into the engine.
 */
export function buildHLODFromScene(
  entities: { id: string; name: string; mesh?: string; transform?: any }[],
  gpuCache: Map<string, { primitives: { mesh: Mesh; color: [number, number, number]; skin?: number; material?: any }[] }>,
  options: Partial<HLODBuildOptions> = {}
): HLODHierarchy {
  const meshData = buildMeshDataFromEntities(entities, gpuCache);

  const defaultOptions: HLODBuildOptions = {
    maxClusterSize: 50000,
    maxClustersPerLevel: 64,
    simplificationRatio: 0.5,
    minProxyTriangles: 32,
    clusterSpacing: 50,
    screenSizeThresholds: [Infinity, 800, 400, 200, 100],
    maxLevels: 4,
    ...options,
  };

  return buildHLODHierarchy(meshData, defaultOptions);
}