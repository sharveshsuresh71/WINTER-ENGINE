// Picking: turns a screen position into a world ray and finds the closest surface along it, using the
// triangle BVH (src/physics/bvh.ts). The ray maths is plain column-major 4x4 matrices, the same layout as
// the renderer's.
import type { TriangleBVH } from "../../physics/bvh.js";

export type Vec3 = [number, number, number];
export interface Ray { origin: Vec3; direction: Vec3 }
export interface SurfaceHit { distance: number; point: Vec3; normal: Vec3; triangle: number }

function transform(m: ArrayLike<number>, p: readonly [number, number, number, number]): [number, number, number, number] {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * p[3],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * p[3],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * p[3],
    m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15] * p[3],
  ];
}

/**
 * World ray through a point on the screen. ndcX and ndcY run from -1 to 1 (left to right, bottom to top).
 * inverseViewProjection is the inverse of projection times view.
 */
export function screenRay(inverseViewProjection: ArrayLike<number>, ndcX: number, ndcY: number): Ray {
  if (!(Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1)) throw new RangeError("screen coordinates must be between -1 and 1");
  const near = transform(inverseViewProjection, [ndcX, ndcY, -1, 1]);
  const far = transform(inverseViewProjection, [ndcX, ndcY, 1, 1]);
  const origin: Vec3 = [near[0] / near[3], near[1] / near[3], near[2] / near[3]];
  const towards: Vec3 = [far[0] / far[3] - origin[0], far[1] / far[3] - origin[1], far[2] / far[3] - origin[2]];
  const len = Math.hypot(towards[0], towards[1], towards[2]);
  if (!(len > 0)) throw new RangeError("the ray has no direction");
  return { origin, direction: [towards[0] / len, towards[1] / len, towards[2] / len] };
}

/** Closest surface along the ray, within maxDistance. Null when the ray misses. */
export function pickSurface(bvh: TriangleBVH, ray: Ray, maxDistance = Infinity): SurfaceHit | null {
  const [ox, oy, oz] = ray.origin;
  const [dx, dy, dz] = ray.direction;
  const hit = bvh.raycast(ox, oy, oz, dx, dy, dz, maxDistance);
  if (!hit) return null;
  return {
    distance: hit.t,
    point: [ox + dx * hit.t, oy + dy * hit.t, oz + dz * hit.t],
    normal: bvh.triangleNormal(hit.triangle),
    triangle: hit.triangle,
  };
}

export interface PickableEntity {
  id: number;
  bvh: TriangleBVH;
  inverseWorldMatrix: ArrayLike<number>;
  worldMatrix: ArrayLike<number>;
}

export interface EntityHit extends SurfaceHit {
  entityId: number;
}

function transformDirection(m: ArrayLike<number>, d: Vec3): Vec3 {
  return [
    m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
    m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
    m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
  ];
}

function transformNormalInverseTranspose(inv: ArrayLike<number>, n: Vec3): Vec3 {
  // Transpose of inverse upper-3x3: row i of inv^T is column i of inv, i.e. [inv[0..2], inv[4..6], inv[8..10]]
  return [
    inv[0] * n[0] + inv[1] * n[1] + inv[2] * n[2],
    inv[4] * n[0] + inv[5] * n[1] + inv[6] * n[2],
    inv[8] * n[0] + inv[9] * n[1] + inv[10] * n[2],
  ];
}

/**
 * Picks the closest entity along a world-space ray across multiple overlapping entities.
 * Each entity provides its TriangleBVH, worldMatrix, and inverseWorldMatrix (column-major 4x4).
 */
export function pickSceneEntities(
  entities: readonly PickableEntity[],
  ray: Ray,
  maxDistance = Infinity,
): EntityHit | null {
  let best: EntityHit | null = null;
  let bestDist = maxDistance;
  for (const entity of entities) {
    const o4 = transform(entity.inverseWorldMatrix, [ray.origin[0], ray.origin[1], ray.origin[2], 1]);
    const localOrigin: Vec3 = [o4[0] / o4[3], o4[1] / o4[3], o4[2] / o4[3]];
    const localDir = transformDirection(entity.inverseWorldMatrix, ray.direction);
    const hit = entity.bvh.raycast(
      localOrigin[0], localOrigin[1], localOrigin[2],
      localDir[0], localDir[1], localDir[2],
      Infinity,
    );
    if (!hit) continue;
    const localPoint: Vec3 = [
      localOrigin[0] + localDir[0] * hit.t,
      localOrigin[1] + localDir[1] * hit.t,
      localOrigin[2] + localDir[2] * hit.t,
    ];
    const wp4 = transform(entity.worldMatrix, [localPoint[0], localPoint[1], localPoint[2], 1]);
    const worldPoint: Vec3 = [wp4[0] / wp4[3], wp4[1] / wp4[3], wp4[2] / wp4[3]];
    const dist = Math.hypot(
      worldPoint[0] - ray.origin[0],
      worldPoint[1] - ray.origin[1],
      worldPoint[2] - ray.origin[2],
    );
    if (dist < bestDist) {
      bestDist = dist;
      const localNormal = entity.bvh.triangleNormal(hit.triangle);
      const wn = transformNormalInverseTranspose(entity.inverseWorldMatrix, localNormal);
      const nLen = Math.hypot(wn[0], wn[1], wn[2]) || 1;
      best = {
        entityId: entity.id,
        distance: dist,
        point: worldPoint,
        normal: [wn[0] / nLen, wn[1] / nLen, wn[2] / nLen],
        triangle: hit.triangle,
      };
    }
  }
  return best;
}
