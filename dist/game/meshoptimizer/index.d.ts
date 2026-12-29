export interface Mesh {
    positions: Float32Array | number[];
    indices: Uint32Array | number[];
    normals?: Float32Array | number[];
    uvs?: Float32Array | number[];
}
export interface RemapResult {
    mesh: Mesh;
    oldToNew: Uint32Array;
}
export declare function generateVertexRemap(m: Mesh, epsilon?: number): RemapResult;
export declare function optimizeVertexCache(indices: ArrayLike<number>, vertexCount: number, cacheSize?: number): Uint32Array;
export declare function optimizeOverdrawOrder(indices: ArrayLike<number>, positions: ArrayLike<number>): Uint32Array;
export declare function quantizePositions(positions: ArrayLike<number>, bits?: number): Uint16Array;
