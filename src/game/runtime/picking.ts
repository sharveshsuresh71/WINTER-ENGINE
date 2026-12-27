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
