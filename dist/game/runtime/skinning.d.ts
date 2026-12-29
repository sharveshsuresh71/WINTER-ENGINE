/** CPU reference skinning path used for validation and low-count tools; GPU path can mirror this math. */
export interface SkinAttributes {
    positions: Float32Array;
    normals?: Float32Array;
    joints: Uint16Array;
    weights: Float32Array;
}
export declare function skinPositions(attributes: SkinAttributes, palette: readonly Float32Array[]): Float32Array;
