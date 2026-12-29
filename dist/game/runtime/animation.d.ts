/** Deterministic glTF-style skeletal animation runtime. Times are seconds; quaternions are xyzw. */
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];
export type Pose = {
    translation: V3;
    rotation: Q4;
    scale: V3;
};
export type TrackPath = 'translation' | 'rotation' | 'scale';
export interface AnimationTrack {
    node: number;
    path: TrackPath;
    times: Float32Array;
    values: Float32Array;
    interpolation?: 'LINEAR' | 'STEP';
}
export interface AnimationClip {
    name: string;
    duration: number;
    tracks: AnimationTrack[];
}
export interface SkeletonNode {
    name?: string;
    parent: number;
    bindPose: Pose;
}
export interface Skeleton {
    nodes: SkeletonNode[];
    inverseBindMatrices?: Float32Array[];
}
export declare function identityPose(): Pose;
export declare function slerp(a: Q4, b: Q4, t: number): Q4;
export declare function sampleClip(skeleton: Skeleton, clip: AnimationClip, time: number): Pose[];
export declare function blendPoses(a: Pose[], b: Pose[], weight: number): Pose[];
export declare function poseMatrices(skeleton: Skeleton, pose: Pose[]): Float32Array[];
export declare class AnimationMixer {
    readonly skeleton: Skeleton;
    private time;
    private current?;
    private next?;
    private fade;
    private fadeDuration;
    constructor(skeleton: Skeleton);
    play(clip: AnimationClip, fadeSeconds?: number): void;
    update(dt: number): Pose[];
}
/** Produces the joint palette expected by the renderer: joint world matrix × inverse bind matrix. */
export declare function buildSkinPalette(skeleton: Skeleton, pose: Pose[]): Float32Array[];
