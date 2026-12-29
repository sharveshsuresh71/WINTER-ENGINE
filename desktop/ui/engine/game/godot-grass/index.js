function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function generateGrass(o) { if (!Number.isInteger(o.count) || o.count < 0)
    throw new RangeError('count must be a non-negative integer'); if (o.area.width <= 0 || o.area.depth <= 0)
    throw new RangeError('area dimensions must be positive'); const r = rng(o.seed ?? 1), out = []; for (let i = 0, attempts = 0; i < o.count && attempts < Math.max(o.count * 20, 100); attempts++) {
    const x = (r() - .5) * o.area.width, z = (r() - .5) * o.area.depth, y = o.sampleHeight?.(x, z) ?? 0, n = o.sampleNormal?.(x, z) ?? { x: 0, y: 1, z: 0 };
    const slope = Math.acos(Math.max(-1, Math.min(1, n.y / Math.hypot(n.x, n.y, n.z)))) * 180 / Math.PI;
    if (slope > (o.maxSlopeDegrees ?? 90))
        continue;
    i++;
    out.push({ position: { x, y, z }, scale: (o.minScale ?? .8) + r() * ((o.maxScale ?? 1.2) - (o.minScale ?? .8)), yaw: r() * Math.PI * 2 });
} return out; }
export function chunkGrass(instances, chunkSize) { if (chunkSize <= 0)
    throw new RangeError('chunkSize must be positive'); const chunks = new Map(); for (const g of instances) {
    const key = `${Math.floor(g.position.x / chunkSize)},${Math.floor(g.position.z / chunkSize)}`;
    const list = chunks.get(key) ?? [];
    list.push(g);
    chunks.set(key, list);
} return chunks; }
