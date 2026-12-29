// Deterministic 2D Perlin noise with fBm. Original implementation of the classic
// algorithm (Ken Perlin, 1985/2002). Not a port of FastNoiseLite; see PHASE2_REPORT.md.
export function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const GRADIENTS = [
    [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1],
];
function fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
}
export class PerlinNoise2D {
    constructor(seed) {
        this.perm = new Uint8Array(512);
        const rnd = mulberry32(seed);
        const table = Array.from({ length: 256 }, (_, i) => i);
        for (let i = 255; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1));
            [table[i], table[j]] = [table[j], table[i]];
        }
        for (let i = 0; i < 512; i++)
            this.perm[i] = table[i & 255];
    }
    /** Returns a value in roughly [-1, 1]. Same seed and input always give the same output. */
    noise(x, y) {
        const xi = Math.floor(x), yi = Math.floor(y);
        const xf = x - xi, yf = y - yi;
        const X = xi & 255, Y = yi & 255;
        const grad = (h, dx, dy) => {
            const g = GRADIENTS[h & 7];
            return g[0] * dx + g[1] * dy;
        };
        const aa = this.perm[this.perm[X] + Y];
        const ab = this.perm[this.perm[X] + Y + 1];
        const ba = this.perm[this.perm[X + 1] + Y];
        const bb = this.perm[this.perm[X + 1] + Y + 1];
        const u = fade(xf), v = fade(yf);
        const n00 = grad(aa, xf, yf);
        const n10 = grad(ba, xf - 1, yf);
        const n01 = grad(ab, xf, yf - 1);
        const n11 = grad(bb, xf - 1, yf - 1);
        const nx0 = n00 + u * (n10 - n00);
        const nx1 = n01 + u * (n11 - n01);
        return (nx0 + v * (nx1 - nx0)) * Math.SQRT1_2 * 2;
    }
    /** Fractal sum of octaves, normalised to roughly [-1, 1]. */
    fbm(x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
        let amp = 1, freq = 1, sum = 0, norm = 0;
        for (let i = 0; i < octaves; i++) {
            sum += amp * this.noise(x * freq, y * freq);
            norm += amp;
            amp *= gain;
            freq *= lacunarity;
        }
        return norm > 0 ? sum / norm : 0;
    }
}
