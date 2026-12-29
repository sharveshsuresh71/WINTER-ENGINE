// Bridson's Poisson-disk sampling in 2D with a seeded RNG. Original implementation
// of the published algorithm (Bridson, 2007). Not a port of the poisson-disk-sampling npm package.
import { mulberry32 } from "./noise.js";
export function poissonDisk2D(width, height, radius, seed = 1, k = 30) {
    if (!(radius > 0) || !(width > 0) || !(height > 0))
        throw new Error("poissonDisk2D: width, height and radius must be positive");
    const rnd = mulberry32(seed);
    const cell = radius / Math.SQRT2;
    const gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
    const grid = new Int32Array(gw * gh).fill(-1);
    const points = [];
    const active = [];
    const place = (p) => {
        points.push(p);
        const idx = points.length - 1;
        active.push(idx);
        grid[Math.floor(p[1] / cell) * gw + Math.floor(p[0] / cell)] = idx;
    };
    const conflicts = (x, y) => {
        const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        for (let j = Math.max(0, cy - 2); j <= Math.min(gh - 1, cy + 2); j++) {
            for (let i = Math.max(0, cx - 2); i <= Math.min(gw - 1, cx + 2); i++) {
                const pi = grid[j * gw + i];
                if (pi < 0)
                    continue;
                const [px, py] = points[pi];
                const dx = px - x, dy = py - y;
                if (dx * dx + dy * dy < radius * radius)
                    return true;
            }
        }
        return false;
    };
    place([rnd() * width, rnd() * height]);
    while (active.length > 0) {
        const ai = Math.floor(rnd() * active.length);
        const base = points[active[ai]];
        let found = false;
        for (let attempt = 0; attempt < k; attempt++) {
            const angle = rnd() * Math.PI * 2;
            const r = radius * (1 + rnd());
            const x = base[0] + Math.cos(angle) * r;
            const y = base[1] + Math.sin(angle) * r;
            if (x < 0 || y < 0 || x >= width || y >= height)
                continue;
            if (conflicts(x, y))
                continue;
            place([x, y]);
            found = true;
            break;
        }
        if (!found) {
            active[ai] = active[active.length - 1];
            active.pop();
        }
    }
    return points;
}
