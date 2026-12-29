export class HeightField {
    constructor(width, depth, heights, cellSize = 1) { if (width < 2 || depth < 2 || heights.length !== width * depth || cellSize <= 0)
        throw new Error('Invalid heightfield dimensions/data'); this.width = width; this.depth = depth; this.heights = Float32Array.from(heights); this.cellSize = cellSize; }
    get(x, z) { const ix = Math.max(0, Math.min(this.width - 1, Math.round(x))), iz = Math.max(0, Math.min(this.depth - 1, Math.round(z))); return this.heights[iz * this.width + ix]; }
    sample(x, z) { const gx = Math.max(0, Math.min(this.width - 1, x / this.cellSize)), gz = Math.max(0, Math.min(this.depth - 1, z / this.cellSize)), x0 = Math.floor(gx), z0 = Math.floor(gz), x1 = Math.min(this.width - 1, x0 + 1), z1 = Math.min(this.depth - 1, z0 + 1), tx = gx - x0, tz = gz - z0; const a = this.get(x0, z0) * (1 - tx) + this.get(x1, z0) * tx, b = this.get(x0, z1) * (1 - tx) + this.get(x1, z1) * tx; return a * (1 - tz) + b * tz; }
    normal(x, z) { const e = this.cellSize, dx = (this.sample(x + e, z) - this.sample(x - e, z)) / (2 * e), dz = (this.sample(x, z + e) - this.sample(x, z - e)) / (2 * e), l = Math.hypot(dx, 1, dz); return { x: -dx / l, y: 1 / l, z: -dz / l }; }
    raycast(origin, direction, maxDistance = 1000, step = .25) { const len = Math.hypot(direction.x, direction.y, direction.z); if (!len || step <= 0)
        return; const d = { x: direction.x / len, y: direction.y / len, z: direction.z / len }; for (let t = 0; t <= maxDistance; t += step) {
        const x = origin.x + d.x * t, z = origin.z + d.z * t, y = origin.y + d.y * t;
        if (x < 0 || z < 0 || x > (this.width - 1) * this.cellSize || z > (this.depth - 1) * this.cellSize)
            continue;
        if (y <= this.sample(x, z))
            return { x, y: this.sample(x, z), z };
    } return; }
    toGridMesh() { const vertices = [], indices = []; for (let z = 0; z < this.depth; z++)
        for (let x = 0; x < this.width; x++)
            vertices.push({ x: x * this.cellSize, y: this.get(x, z), z: z * this.cellSize }); for (let z = 0; z < this.depth - 1; z++)
        for (let x = 0; x < this.width - 1; x++) {
            const a = z * this.width + x, b = a + 1, c = a + this.width, d = c + 1;
            indices.push(a, c, b, b, c, d);
        } return { vertices, indices }; }
}
