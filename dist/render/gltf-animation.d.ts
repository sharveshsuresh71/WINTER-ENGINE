import type { AnimationClip, Skeleton } from "../game/runtime/animation.js";
type Accessor = (index: number) => {
    data: Float32Array | Uint32Array;
    count: number;
    components: number;
};
export interface SkinSkeleton {
    skeleton: Skeleton;
    clips: AnimationClip[];
    /**
     * Product of the static (non-joint) ancestor transforms above the skeleton root, column-major.
     * Joint world = rootTransform * skeleton-local. Identity when the root has no transformed ancestors.
     */
    rootTransform: Float32Array;
}
export declare function readSkinSkeleton(json: any, skinIndex: number, readAccessor: Accessor): SkinSkeleton;
export {};
