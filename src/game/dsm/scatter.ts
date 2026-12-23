/** Deterministic procedural scatter (from DSM). Engine-neutral: returns transforms; the renderer places meshes. */
export type Vec3 = readonly [number, number, number];

/** Optional terrain query. When given, the slope filter uses the surface normal at each sample. */
export interface ScatterTerrain {
  height(x: number, z: number): number;
  normal(x: number, z: number): Vec3;
}

export interface ScatterRule {
  count: number;
  seed?: number;
  area: { min: Vec3; max: Vec3 };
  scale?: { min: number; max: number };
  rotationY?: boolean;
  /** Keep only surfaces whose slope (degrees from flat) lies in [minDegrees, maxDegrees]. Needs `terrain`. */
  slope?: { minDegrees: number; maxDegrees: number };
  terrain?: ScatterTerrain;
}

export interface ScatterInstance { position: Vec3; scale: number; rotation: Vec3; }

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Places up to `rule.count` instances. With a slope filter, rejected samples are retried
 * (up to 20 attempts per wanted instance), so the result can hold fewer than `count` items.
 */
export function generateScatter(rule: ScatterRule): ScatterInstance[] {
  if (!Number.isInteger(rule.count) || rule.count < 0) throw new RangeError('count must be a non-negative integer');
  for (let i = 0; i < 3; i++) {
    if (!Number.isFinite(rule.area.min[i]) || !Number.isFinite(rule.area.max[i]) || rule.area.min[i] > rule.area.max[i]) {
      throw new RangeError('invalid scatter area');
    }
  }
  const lo = rule.scale?.min ?? 1, hi = rule.scale?.max ?? 1;
  if (lo <= 0 || hi < lo) throw new RangeError('invalid scale range');
  if (rule.slope && !rule.terrain) throw new RangeError('slope filter requires a terrain');
  if (rule.slope && (rule.slope.minDegrees > rule.slope.maxDegrees || rule.slope.minDegrees < 0)) {
    throw new RangeError('invalid slope range');
  }

  const random = rng(rule.seed ?? 1);
  const out: ScatterInstance[] = [];
  const maxAttempts = rule.slope ? rule.count * 20 : rule.count;
  for (let attempt = 0; attempt < maxAttempts && out.length < rule.count; attempt++) {
    const x = rule.area.min[0] + random() * (rule.area.max[0] - rule.area.min[0]);
    const z = rule.area.min[2] + random() * (rule.area.max[2] - rule.area.min[2]);
    const y = rule.terrain ? rule.terrain.height(x, z) : rule.area.min[1] + random() * (rule.area.max[1] - rule.area.min[1]);
    const scale = lo + random() * (hi - lo);
    const yaw = rule.rotationY === false ? 0 : random() * Math.PI * 2;
    if (rule.slope && rule.terrain) {
      const n = rule.terrain.normal(x, z);
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      const slopeDeg = Math.acos(Math.min(1, Math.max(-1, n[1] / len))) * 180 / Math.PI;
      if (slopeDeg < rule.slope.minDegrees || slopeDeg > rule.slope.maxDegrees) continue;
    }
    out.push({ position: [x, y, z], scale, rotation: [0, yaw, 0] });
  }
  return out;
}
