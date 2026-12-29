import type { OzzAnimator } from "./animator.js";
/** Must match the renderer's skin palette size (uBones[48] in the WebGL2 shader). */
export declare const MAX_SKIN_JOINTS = 48;
export declare class CharacterPlayer {
    readonly animator: OzzAnimator;
    /** Current clip time in seconds. */
    time: number;
    /** Playback speed multiplier (negative plays backwards). */
    speed: number;
    /** Wrap at the end of the clip (true) or stop there (false). */
    loop: boolean;
    /** True while the clock advances. */
    playing: boolean;
    /** Flat skinning palette in skin-joint order, 16 floats per joint. Reused every update. */
    readonly palette: Float32Array;
    constructor(animator: OzzAnimator);
    get duration(): number;
    play(): void;
    pause(): void;
    /** Stops playback and returns to the start of the clip. */
    stop(): void;
    /** Jumps to `seconds`, wrapped (loop) or clamped (no loop) to the clip. */
    seek(seconds: number): void;
    /** Advances the clock by `dt` seconds (when playing) and refreshes the palette. Returns it. */
    update(dt: number): Float32Array;
    dispose(): void;
    private clampTime;
}
/**
 * Checks that every skin index in a mesh's JOINTS_0 refers to an existing joint, and that the
 * weights are finite and non-negative. Out-of-range indices are an error, never clamped.
 */
export declare function checkSkinIndices(joints: Uint16Array, weights: Float32Array, jointCount: number): void;
