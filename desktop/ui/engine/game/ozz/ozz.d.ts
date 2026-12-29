/**
 * ozz-animation runtime for Winter (default skeletal animation backend).
 *
 * The C++ runtime is compiled to WebAssembly by scripts/build-ozz.sh. Rigs and clips are .ozz
 * files produced from glTF by tools/bin/gltf2ozz. Sampling returns one column-major 4x4
 * model-space matrix per joint, so the output plugs straight into a skinning palette.
 */
export interface OzzExports {
    memory: WebAssembly.Memory;
    _initialize?: () => void;
    oz_alloc(size: number): number;
    oz_free(ptr: number): void;
    oz_skeleton_load(ptr: number, size: number): number;
    oz_skeleton_joint_count(handle: number): number;
    oz_skeleton_free(handle: number): void;
    oz_animation_load(ptr: number, size: number): number;
    oz_animation_duration(handle: number): number;
    oz_animation_free(handle: number): void;
    oz_sampler_create(skeleton: number, animation: number): number;
    oz_sampler_free(handle: number): void;
    oz_sampler_sample(handle: number, time: number, out: number): number;
}
export declare class OzzError extends Error {
}
export declare class OzzRuntime {
    private readonly x;
    private constructor();
    /** Compiles and instantiates the runtime. Pass the wasm bytes or a URL to ozz.wasm. */
    static create(source: BufferSource | string | URL): Promise<OzzRuntime>;
    private withBytes;
    /** Loads a skeleton from .ozz bytes (output of gltf2ozz). */
    loadSkeleton(bytes: Uint8Array): OzzSkeleton;
    /** Loads an animation clip from .ozz bytes (output of gltf2ozz). */
    loadAnimation(bytes: Uint8Array): OzzClip;
    /** Creates a sampler that poses `skeleton` with `clip`. Dispose it when done. */
    createSampler(skeleton: OzzSkeleton, clip: OzzClip): OzzSampler;
}
export declare class OzzSkeleton {
    private readonly x;
    readonly handle: number;
    readonly jointCount: number;
    constructor(x: OzzExports, handle: number);
    dispose(): void;
}
export declare class OzzClip {
    private readonly x;
    readonly handle: number;
    readonly duration: number;
    constructor(x: OzzExports, handle: number);
    dispose(): void;
}
export declare class OzzSampler {
    private readonly x;
    private readonly handle;
    readonly jointCount: number;
    private out;
    private disposed;
    constructor(x: OzzExports, handle: number, jointCount: number);
    /** Model-space joint matrices (column-major, 16 floats per joint) at `timeSeconds`, wrapped to the clip. */
    sample(timeSeconds: number): Float32Array;
    dispose(): void;
}
