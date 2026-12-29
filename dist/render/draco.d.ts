export interface DracoMeshData {
    count: number;
    positions: Float32Array;
    normals?: Float32Array;
    uvs?: Float32Array;
    indices: Uint32Array;
}
/** Decodes one Draco buffer. `attributes` maps glTF semantics to Draco unique attribute ids. */
export type DracoDecodeFn = (bytes: Uint8Array, attributes: Record<string, number>) => DracoMeshData;
/** Factory signature of Google's Draco decoder module (browser or Node build). */
export type DracoModuleFactory = (options?: Record<string, unknown>) => Promise<any>;
export declare function createDracoDecoder(factory: DracoModuleFactory, options?: Record<string, unknown>): Promise<DracoDecodeFn>;
