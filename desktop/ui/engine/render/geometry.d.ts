export interface MeshData {
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    /** Optional tangent frame (xyz tangent, w handedness). */
    tangents?: Float32Array;
    /** Optional four-joint indices and normalized weights for GPU skinning. */
    joints?: Uint16Array;
    weights?: Float32Array;
    /** 16-bit when every index fits, otherwise 32-bit (WebGL 2 supports both). */
    indices: Uint16Array | Uint32Array;
}
export declare function boxGeometry(sx: number, sy: number, sz: number): MeshData;
export declare function planeGeometry(size: number): MeshData;
/**
 * UV sphere centred on the origin. `segments` is the number of longitude slices (min 3); the
 * latitude count is half of that (min 2). Used for level-of-detail meshes, so fewer segments
 * means a visibly coarser silhouette.
 */
export declare function sphereGeometry(radius: number, segments: number): MeshData;
