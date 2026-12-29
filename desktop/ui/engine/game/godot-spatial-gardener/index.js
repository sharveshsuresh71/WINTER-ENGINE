function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const distance2 = (a, b) => { const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z; return x * x + y * y + z * z; };
export function scatterSurface(o) { if (!Number.isInteger(o.count) || o.count < 0)
    throw new RangeError('count must be a non-negative integer'); if (o.bounds.maxX <= o.bounds.minX || o.bounds.maxZ <= o.bounds.minZ)
    throw new RangeError('bounds must have positive area'); const rand = rng(o.seed ?? 1), out = [], min2 = (o.minSpacing ?? 0) ** 2, maxSlope = (o.maxSlopeDegrees ?? 90) * Math.PI / 180, attempts = o.maxAttempts ?? Math.max(100, o.count * 40); for (let a = 0; a < attempts && out.length < o.count; a++) {
    const x = o.bounds.minX + rand() * (o.bounds.maxX - o.bounds.minX), z = o.bounds.minZ + rand() * (o.bounds.maxZ - o.bounds.minZ), hit = o.sample(x, z);
    if (!hit)
        continue;
    const n = hit.normal, nl = Math.hypot(n.x, n.y, n.z);
    if (!nl)
        continue;
    const normal = { x: n.x / nl, y: n.y / nl, z: n.z / nl }, slope = Math.acos(Math.max(-1, Math.min(1, normal.y)));
    if (slope > maxSlope)
        continue;
    if (min2 > 0 && out.some(p => distance2(p.position, hit.position) < min2))
        continue;
    const [s0, s1] = o.scale ?? [1, 1], yaw = (rand() - .5) * 2 * (o.rotationJitter ?? Math.PI);
    out.push({ position: { ...hit.position }, normal: o.alignToNormal === false ? { x: 0, y: 1, z: 0 } : normal, scale: s0 + rand() * (s1 - s0), yaw, ...(hit.surfaceId ? { surfaceId: hit.surfaceId } : {}) });
} return out; }
export class BrushSession {
    constructor(options) {
        this.options = options;
        this.points = [];
    }
    stroke(samples) { const placed = scatterSurface({ ...this.options, count: samples * this.options.countPerStroke }); this.points.push(...placed); return placed; }
    undoLastStroke() { const n = this.options.countPerStroke; return this.points.splice(Math.max(0, this.points.length - n), n); }
    all() { return this.points.map(p => ({ ...p, position: { ...p.position }, normal: { ...p.normal } })); }
    clear() { this.points = []; }
}
