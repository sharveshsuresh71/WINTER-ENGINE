import type { AnimationClip, Skeleton } from "../runtime/animation.js";
import type { OzzRuntime } from "./ozz.js";
import { CharacterPlayer } from "./playback.js";
/** The parts of a parsed glTF skin that the Ozz character needs (see render/gltf.ts). */
export interface PlaySkinSource {
    skeleton: Skeleton;
    clips: AnimationClip[];
    joints: readonly number[];
    inverseBindMatrices: Float32Array;
    rootTransform: Float32Array;
}
/** A skinned primitive's per-vertex joint data, to check that every index is inside the skin. */
export interface PlaySkinnedPrimitive {
    joints: Uint16Array;
    weights: Float32Array;
}
export declare class PlayAnimation {
    readonly player: CharacterPlayer;
    private skeletonHandle;
    private clipHandle;
    private constructor();
    /**
     * Builds the character from Ozz archives. `primitives` are the skinned primitives that will be
     * drawn with this palette; their joint indices are checked against the skin.
     */
    static create(runtime: OzzRuntime, skeletonBytes: Uint8Array, clipBytes: Uint8Array, skin: PlaySkinSource, primitives?: readonly PlaySkinnedPrimitive[]): PlayAnimation;
    /** Advances the character clock by `dt` seconds and returns the skin palette (skin order, flat). */
    update(dt: number): Float32Array;
    /** Current flat palette without advancing time. */
    get palette(): Float32Array;
    get jointCount(): number;
    /** Frees the Ozz sampler, skeleton and clip. Safe to call more than once. */
    dispose(): void;
}
