import type { MeshData } from "./geometry.js";
import type { DracoDecodeFn } from "./draco.js";
import type { AnimationClip, Skeleton } from "../game/runtime/animation.js";
export interface LoadedPrimitive {
    name: string;
    mesh: MeshData;
    baseColor: [number, number, number, number];
    textureImage?: {
        mimeType: string;
        bytes: Uint8Array;
    };
    normalTextureImage?: {
        mimeType: string;
        bytes: Uint8Array;
    };
    metallicRoughnessTextureImage?: {
        mimeType: string;
        bytes: Uint8Array;
    };
    emissiveTextureImage?: {
        mimeType: string;
        bytes: Uint8Array;
    };
    metallicFactor: number;
    roughnessFactor: number;
    emissiveFactor: [number, number, number];
    /** Index into LoadedModel.skins for skinned primitives. */
    skin?: number;
}
export interface LoadedSkin {
    name: string;
    joints: number[];
    inverseBindMatrices: Float32Array;
    skeleton: Skeleton;
    clips: AnimationClip[];
    rootTransform: Float32Array;
}
export interface LoadedModel {
    primitives: LoadedPrimitive[];
    skins?: LoadedSkin[];
    min: [number, number, number];
    max: [number, number, number];
}
export interface ParseOptions {
    draco?: DracoDecodeFn;
}
export declare function toIndexArray(values: ArrayLike<number>): Uint16Array | Uint32Array;
export declare function parseGltf(input: ArrayBuffer | Uint8Array, opts?: ParseOptions): LoadedModel;
