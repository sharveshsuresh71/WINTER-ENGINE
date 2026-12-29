export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
export interface TreeOptions {
    seed?: number;
    height?: number;
    trunkRadius?: number;
    levels?: number;
    branchesPerLevel?: number;
    branchLength?: number;
    foliagePerBranch?: number;
}
export interface TreeGeometry {
    vertices: Vec3[];
    indices: number[];
    foliage: Vec3[];
}
export declare function generateTree(o?: TreeOptions): TreeGeometry;
