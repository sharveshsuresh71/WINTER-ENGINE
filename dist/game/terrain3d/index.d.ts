export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
export declare class HeightField {
    readonly width: number;
    readonly depth: number;
    readonly heights: Float32Array;
    readonly cellSize: number;
    constructor(width: number, depth: number, heights: ArrayLike<number>, cellSize?: number);
    get(x: number, z: number): number;
    sample(x: number, z: number): number;
    normal(x: number, z: number): Vec3;
    raycast(origin: Vec3, direction: Vec3, maxDistance?: number, step?: number): Vec3 | undefined;
    toGridMesh(): {
        vertices: Vec3[];
        indices: number[];
    };
}
