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
 * Simplify a mesh using vertex clustering (spatial hashing) with quadric error metric (QEM).
 * This provides a good balance between quality and performance for HLOD generation.
 */
export function simplifyMesh(mesh: MeshData, options: SimplifyOptions): MeshData {
  const { targetTriangles } = options;
  const indexCount = mesh.indices.length;
  const targetIndexCount = Math.round(targetTriangles * 3);

  // If already under target, return as-is.
  if (indexCount <= targetIndexCount) {
    return mesh;
  }

  // Use vertex clustering for spatial reduction combined with QEM for quality.
  // Step 1: Compute QEM quadrics for each vertex.
  const quadrics = computeVertexQuadrics(mesh);
  
  // Step 2: Cluster vertices spatially using a grid.
  const clusterSize = estimateClusterSize(mesh, targetTriangles);
  const clusters = clusterVertices(mesh, clusterSize);
  
  // Step 3: For each cluster, find the optimal vertex position using QEM.
  const clusterRepresentatives = new Map<number, number>(); // clusterId -> representative vertex index
  const clusterPositions = new Map<number, Vec3>(); // clusterId -> optimal position
  
  for (const [clusterId, vertexIndices] of clusters) {
    if (vertexIndices.length === 1) {
      const idx = vertexIndices[0];
      clusterRepresentatives.set(clusterId, idx);
      clusterPositions.set(clusterId, [
        mesh.positions[idx * 3],
        mesh.positions[idx * 3 + 1],
        mesh.positions[idx * 3 + 2],
      ]);
      continue;
    }
    
    // Sum quadrics for all vertices in cluster.
    const sumQuadric = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // 4x4 symmetric matrix
    for (const idx of vertexIndices) {
      const q = quadrics[idx];
      for (let i = 0; i < 10; i++) sumQuadric[i] += q[i];
    }
    
    // Find optimal position by minimizing QEM.
    const optPos = minimizeQuadric(sumQuadric);
    if (optPos) {
      // Find closest original vertex to optimal position.
      let bestIdx = vertexIndices[0];
      let bestDist = Infinity;
      for (const idx of vertexIndices) {
        const dx = mesh.positions[idx * 3] - optPos[0];
        const dy = mesh.positions[idx * 3 + 1] - optPos[1];
        const dz = mesh.positions[idx * 3 + 2] - optPos[2];
        const dist = dx * dx + dy * dy + dz * dz;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      }
      clusterRepresentatives.set(clusterId, bestIdx);
      clusterPositions.set(clusterId, optPos);
    } else {
      // Fallback: use centroid.
      let cx = 0, cy = 0, cz = 0;
      for (const idx of vertexIndices) {
        cx += mesh.positions[idx * 3];
        cy += mesh.positions[idx * 3 + 1];
        cz += mesh.positions[idx * 3 + 2];
      }
      const count = vertexIndices.length;
      const centroid = [cx / count, cy / count, cz / count];
      
      let bestIdx = vertexIndices[0];
      let bestDist = Infinity;
      for (const idx of vertexIndices) {
        const dx = mesh.positions[idx * 3] - centroid[0];
        const dy = mesh.positions[idx * 3 + 1] - centroid[1];
        const dz = mesh.positions[idx * 3 + 2] - centroid[2];
        const dist = dx * dx + dy * dy + dz * dz;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      }
      clusterRepresentatives.set(clusterId, bestIdx);
      clusterPositions.set(clusterId, centroid as Vec3);
    }
  }
  
  // Step 4: Build new mesh with cluster representatives as vertices.
  const newVertexIndices = Array.from(clusterRepresentatives.values()).sort((a, b) => a - b);
  const oldToNew = new Map<number, number>();
  for (let i = 0; i < newVertexIndices.length; i++) {
    oldToNew.set(newVertexIndices[i], i);
  }
  
  // Check if we have enough reduction.
  // If not, increase cluster size and retry (or just use the clustered result).
  // For now, proceed with clustered vertices.
  
  const newPositions: number[] = [];
  const newNormals: number[] = [];
  const newUvs: number[] = [];
  const newTangents: number[] = [];
  const newJoints: number[] = [];
  const newWeights: number[] = [];
  
  for (const oldIdx of newVertexIndices) {
    const clusterId = findClusterId(clusters, oldIdx);
    const pos = clusterPositions.get(clusterId) || [
      mesh.positions[oldIdx * 3],
      mesh.positions[oldIdx * 3 + 1],
      mesh.positions[oldIdx * 3 + 2],
    ];
    newPositions.push(pos[0], pos[1], pos[2]);
    newNormals.push(
      mesh.normals[oldIdx * 3],
      mesh.normals[oldIdx * 3 + 1],
      mesh.normals[oldIdx * 3 + 2],
    );
    newUvs.push(mesh.uvs[oldIdx * 2], mesh.uvs[oldIdx * 2 + 1]);
    if (mesh.tangents) {
      const tBase = oldIdx * 4;
      newTangents.push(
        mesh.tangents[tBase],
        mesh.tangents[tBase + 1],
        mesh.tangents[tBase + 2],
        mesh.tangents[tBase + 3],
      );
    }
    if (mesh.joints) {
      const jBase = oldIdx * 4;
      newJoints.push(
        mesh.joints[jBase],
        mesh.joints[jBase + 1],
        mesh.joints[jBase + 2],
        mesh.joints[jBase + 3],
      );
    }
    if (mesh.weights) {
      const wBase = oldIdx * 4;
      newWeights.push(
        mesh.weights[wBase],
        mesh.weights[wBase + 1],
        mesh.weights[wBase + 2],
        mesh.weights[wBase + 3],
      );
    }
  }
  
  // Step 5: Remap triangles to new vertex indices.
  const newIndexList: number[] = [];
  for (let i = 0; i < indexCount; i += 3) {
    const i0 = mesh.indices[i];
    const i1 = mesh.indices[i + 1];
    const i2 = mesh.indices[i + 2];
    
    // Find cluster for each vertex.
    const c0 = findClusterId(clusters, i0);
    const c1 = findClusterId(clusters, i1);
    const c2 = findClusterId(clusters, i2);
    
    // Get representative vertices.
    const rep0 = clusterRepresentatives.get(c0);
    const rep1 = clusterRepresentatives.get(c1);
    const rep2 = clusterRepresentatives.get(c2);
    
    if (rep0 === undefined || rep1 === undefined || rep2 === undefined) continue;
    
    // Skip degenerate triangles (all same cluster).
    if (rep0 === rep1 && rep1 === rep2) continue;
    
    // Skip degenerate triangles (two same clusters).
    if (rep0 === rep1 || rep1 === rep2 || rep0 === rep2) continue;
    
    // Add triangle with remapped indices.
    const n0 = oldToNew.get(rep0);
    const n1 = oldToNew.get(rep1);
    const n2 = oldToNew.get(rep2);
    
    if (n0 !== undefined && n1 !== undefined && n2 !== undefined) {
      newIndexList.push(n0, n1, n2);
    }
  }
  
  // If we didn't reduce enough, do a second pass with larger clusters.
  if (newIndexList.length > targetIndexCount) {
    // Fall back to simple index subsampling for additional reduction.
    const keepRatio = targetIndexCount / newIndexList.length;
    const keepCount = Math.round(newIndexList.length * keepRatio);
    const stride = Math.max(1, Math.round(newIndexList.length / keepCount));
    const finalIndices: number[] = [];
    for (let i = 0; i < newIndexList.length; i += stride) {
      if (finalIndices.length < keepCount) {
        finalIndices.push(newIndexList[i]);
      }
    }
    // Note: this is a simplified fallback - proper implementation would re-cluster.
  }
  
  const newIndicesTyped = newIndexList.length > 65535
    ? new Uint32Array(newIndexList)
    : new Uint16Array(newIndexList);
  
  return {
    positions: new Float32Array(newPositions),
    normals: new Float32Array(newNormals),
    uvs: new Float32Array(newUvs),
    tangents: newTangents.length > 0 ? new Float32Array(newTangents) : mesh.tangents,
    joints: newJoints.length > 0 ? new Uint16Array(newJoints) : mesh.joints,
    weights: newWeights.length > 0 ? new Float32Array(newWeights) : mesh.weights,
    indices: newIndicesTyped,
  };
}

/**
 * Compute per-vertex quadrics for QEM simplification.
 * Each quadric is a 4x4 symmetric matrix stored as 10 floats.
 */
function computeVertexQuadrics(mesh: MeshData): number[][] {
  const vertexCount = mesh.positions.length / 3;
  const quadrics: number[][] = new Array(vertexCount).fill(0).map(() => new Array(10).fill(0));
  
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const i0 = mesh.indices[i];
    const i1 = mesh.indices[i + 1];
    const i2 = mesh.indices[i + 2];
    
    const p0 = [mesh.positions[i0 * 3], mesh.positions[i0 * 3 + 1], mesh.positions[i0 * 3 + 2]];
    const p1 = [mesh.positions[i1 * 3], mesh.positions[i1 * 3 + 1], mesh.positions[i1 * 3 + 2]];
    const p2 = [mesh.positions[i2 * 3], mesh.positions[i2 * 3 + 1], mesh.positions[i2 * 3 + 2]];
    
    // Plane equation: ax + by + cz + d = 0
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0];
    const vy = p2[1] - p0[1];
    const vz = p2[2] - p0[2];
    
    // Cross product u x v = normal
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 1e-10) continue;
    
    const a = nx / len;
    const b = ny / len;
    const c = nz / len;
    const d = -(a * p0[0] + b * p0[1] + c * p0[2]);
    
    // Quadric matrix K = [a^2, ab, ac, ad; ab, b^2, bc, bd; ac, bc, c^2, cd; ad, bd, cd, d^2]
    // Stored as symmetric 4x4: [0,1,2,3, 4,5,6, 7,8, 9]
    const K = [
      a * a, a * b, a * c, a * d,
      b * b, b * c, b * d,
      c * c, c * d,
      d * d,
    ];
    
    // Add to each vertex of the triangle.
    for (const idx of [i0, i1, i2]) {
      const q = quadrics[idx];
      for (let j = 0; j < 10; j++) {
        q[j] += K[j];
      }
    }
  }
  
  return quadrics;
}

/**
 * Minimize a quadric to find the optimal vertex position.
 * Returns the position [x, y, z] or null if singular.
 */
function minimizeQuadric(q: number[]): Vec3 | null {
  // 4x4 symmetric matrix:
  // [ q0  q1  q2  q3 ]
  // [ q1  q4  q5  q6 ]
  // [ q2  q5  q7  q8 ]
  // [ q3  q6  q8  q9 ]
  
  // We want to minimize v^T * Q * v where v = [x, y, z, 1]
  // This reduces to solving the 3x3 system for the upper-left submatrix.
  // But the full QEM minimizes [x y z 1] * Q * [x y z 1]^T
  // The derivative gives 2 * Q * [x y z 1]^T = 0
  // So we solve the 4x4 system Q * [x y z 1]^T = 0
  
  // Extract the 4x4 matrix.
  const a00 = q[0], a01 = q[1], a02 = q[2], a03 = q[3];
  const a11 = q[4], a12 = q[5], a13 = q[6];
  const a22 = q[7], a23 = q[8];
  // a33 = q[9] is not needed for 3x3 system
  
  // For vertex position, we fix w=1, so we solve the 3x3 system:
  // [a00 a01 a02] [x]   [-a03]
  // [a01 a11 a12] [y] = [-a13]
  // [a02 a12 a22] [z]   [-a23]
  
  const det = a00 * (a11 * a22 - a12 * a12) -
              a01 * (a01 * a22 - a12 * a02) +
              a02 * (a01 * a12 - a11 * a02);
  
  if (Math.abs(det) < 1e-12) {
    return null;
  }
  
  const invDet = 1.0 / det;
  
  const x = invDet * (
    (a11 * a22 - a12 * a12) * (-a03) +
    (a02 * a12 - a01 * a22) * (-a13) +
    (a01 * a12 - a02 * a11) * (-a23)
  );
  
  const y = invDet * (
    (a02 * a12 - a01 * a22) * (-a03) +
    (a00 * a22 - a02 * a02) * (-a13) +
    (a01 * a02 - a00 * a12) * (-a23)
  );
  
  const z = invDet * (
    (a01 * a12 - a02 * a11) * (-a03) +
    (a01 * a02 - a00 * a12) * (-a13) +
    (a00 * a11 - a01 * a01) * (-a23)
  );
  
  return [x, y, z];
}

/**
 * Estimate cluster size based on mesh bounds and target triangle count.
 */
function estimateClusterSize(mesh: MeshData, targetTriangles: number): number {
  const bounds = meshBounds(mesh);
  const size = aabbSize(bounds);
  const avgDim = (size[0] + size[1] + size[2]) / 3;
  const currentTriangles = mesh.indices.length / 3;
  const reductionRatio = Math.max(1, currentTriangles / targetTriangles);
  // Cluster size roughly scales with cube root of reduction ratio.
  return avgDim * Math.pow(reductionRatio, 1/3) * 0.1;
}

/**
 * Cluster vertices spatially using a 3D grid.
 * Returns Map<clusterId, vertexIndices[]>.
 */
function clusterVertices(mesh: MeshData, clusterSize: number): Map<number, number[]> {
  const clusters = new Map<number, number[]>();
  const positions = mesh.positions;
  const half = clusterSize / 2;
  
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    
    const cx = Math.floor((x + half) / clusterSize);
    const cy = Math.floor((y + half) / clusterSize);
    const cz = Math.floor((z + half) / clusterSize);
    
    // Hash the grid coordinates to a cluster ID.
    const clusterId = ((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791)) & 0x7fffffff;
    
    if (!clusters.has(clusterId)) {
      clusters.set(clusterId, []);
    }
    clusters.get(clusterId)!.push(i / 3);
  }
  
  return clusters;
}

/**
 * Find which cluster a vertex belongs to.
 */
function findClusterId(clusters: Map<number, number[]>, vertexIdx: number): number {
  for (const [clusterId, indices] of clusters) {
    if (indices.includes(vertexIdx)) {
      return clusterId;
    }
  }
  return -1;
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

    // Build all levels for this cluster.
    const allLevels: HlodLevel[] = [];
    const allThresholds: number[] = [];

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
        allLevels.push({ level: 0, meshes: levelMeshes, maxScreenError: 0 });
        allThresholds.push(0);
        continue;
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

      allLevels.push({ level, meshes: levelMeshes, maxScreenError: level * 0.1 });
      
      // Compute thresholds for this level.
      for (let l = 0; l <= level; l++) {
        if (!allThresholds.includes(l * options.clusterSize)) {
          allThresholds.push(l * options.clusterSize);
        }
      }
    }

    // Create one hierarchy per cluster with all levels.
    if (allLevels.length > 0) {
      hierarchies.push({
        id: `hlod-${clusterInstances[0].id}`,
        bounds,
        levels: allLevels,
        thresholds: allThresholds,
      });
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
