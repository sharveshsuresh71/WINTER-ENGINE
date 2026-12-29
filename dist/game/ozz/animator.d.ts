import type { OzzClip, OzzRuntime, OzzSkeleton } from './ozz.js';
/** Column-major 4x4 multiply: returns a * b. */
export declare function mul4(a: Float32Array, b: Float32Array): Float32Array;
/**
 * Poses one skeleton with one clip using ozz. ozz returns model-space joint matrices, so the
 * skinning palette is model * inverseBind, the same contract as WINTER's `buildSkinPalette`.
 */
export interface OzzAnimatorOptions {
    /** Inverse bind matrix per glTF skin joint (skin order), 16 floats each. */
    inverseBind?: readonly Float32Array[];
    /** ozzToSkin[j] = glTF skin joint index for Ozz joint j (see matchJointOrder). Default: identity. */
    ozzToSkin?: readonly number[];
    /** Static transform above the single skeleton root (SkinSkeleton.rootTransform). Default: identity. */
    rootTransform?: Float32Array;
}
export declare class OzzAnimator {
    private readonly sampler;
    readonly skeleton: OzzSkeleton;
    readonly clip: OzzClip;
    private readonly inverseBind?;
    private readonly ozzToSkin?;
    private readonly rootTransform?;
    constructor(runtime: OzzRuntime, skeleton: OzzSkeleton, clip: OzzClip, options?: OzzAnimatorOptions | readonly Float32Array[]);
    /** Skinning palette in skin-joint order at `timeSeconds` (wrapped to the clip length). */
    palette(timeSeconds: number): Float32Array[];
    /**
     * Writes the flat skinning palette (skin-joint order, 16 floats per joint) into `out`.
     * `out` must hold jointCount * 16 floats; nothing is truncated.
     */
    paletteInto(timeSeconds: number, out: Float32Array): void;
    dispose(): void;
}
