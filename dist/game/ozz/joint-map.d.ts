import type { Pose, Skeleton } from "../runtime/animation.js";
import type { AnimationClip } from "../runtime/animation.js";
/** Model-space matrices (column-major) of every joint, in joint order, for one pose. Any order. */
export declare function jointWorldMatrices(skeleton: Skeleton, pose: Pose[], rootTransform?: Float32Array): Float32Array[];
/** Model-space matrices of the glTF joints at `timeSeconds` of `clip` (the reference pose). */
export declare function referencePose(skeleton: Skeleton, clip: AnimationClip, timeSeconds: number, rootTransform?: Float32Array): Float32Array[];
/**
 * Returns ozzToSkin: for each Ozz joint j, the glTF skin joint index k it corresponds to.
 * `ozzModel` holds Ozz model-space matrices (16 floats per joint, column-major).
 */
export declare function matchJointOrder(skinWorld: readonly Float32Array[], ozzModel: Float32Array): number[];
