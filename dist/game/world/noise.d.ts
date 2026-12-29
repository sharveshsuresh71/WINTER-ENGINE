export declare function mulberry32(seed: number): () => number;
export declare class PerlinNoise2D {
    private readonly perm;
    constructor(seed: number);
    /** Returns a value in roughly [-1, 1]. Same seed and input always give the same output. */
    noise(x: number, y: number): number;
    /** Fractal sum of octaves, normalised to roughly [-1, 1]. */
    fbm(x: number, y: number, octaves?: number, lacunarity?: number, gain?: number): number;
}
