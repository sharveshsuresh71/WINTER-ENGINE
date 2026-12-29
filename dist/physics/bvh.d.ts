export interface BVHHit {
    t: number;
    triangle: number;
}
export declare class TriangleBVH {
    private readonly positions;
    private readonly indices;
    private readonly leafSize;
    private readonly nodes;
    private readonly order;
    private readonly centroids;
    constructor(positions: Float32Array, indices: Uint32Array, leafSize?: number);
    get triangleCount(): number;
    get nodeCount(): number;
    private build;
    /** Closest hit along the ray origin + t*dir for 0 <= t <= maxT, or null. dir need not be normalised. */
    raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT?: number): BVHHit | null;
    private hitBox;
    private hitTriangle;
}
