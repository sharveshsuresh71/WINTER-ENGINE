// Playback control for one skinned character. The clip is sampled by OzzAnimator; this class owns
// the clock (play, pause, stop, seek, speed, loop) and a reused flat palette for the renderer.
import type { OzzAnimator } from "./animator.js";

/** Must match the renderer's skin palette size (uBones[64] in the WebGL2 shader). */
export const MAX_SKIN_JOINTS = 64;

export class CharacterPlayer {
  /** Current clip time in seconds. */
  time = 0;
  /** Playback speed multiplier (negative plays backwards). */
  speed = 1;
  /** Wrap at the end of the clip (true) or stop there (false). */
  loop = true;
  /** True while the clock advances. */
  playing = false;
  /** Flat skinning palette in skin-joint order, 16 floats per joint. Reused every update. */
  readonly palette: Float32Array;

  constructor(readonly animator: OzzAnimator) {
    const n = animator.skeleton.jointCount;
    if (n > MAX_SKIN_JOINTS) {
      throw new RangeError(`skeleton has ${n} joints; the renderer supports ${MAX_SKIN_JOINTS}`);
    }
    this.palette = new Float32Array(n * 16);
    this.animator.paletteInto(0, this.palette);
  }

  get duration(): number { return this.animator.clip.duration; }

  play(): void { this.playing = true; }
  pause(): void { this.playing = false; }

  /** Stops playback and returns to the start of the clip. */
  stop(): void {
    this.playing = false;
    this.time = 0;
    this.animator.paletteInto(this.time, this.palette);
  }

  /** Jumps to `seconds`, wrapped (loop) or clamped (no loop) to the clip. */
  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) throw new RangeError("seek time must be finite");
    this.time = this.clampTime(seconds);
    this.animator.paletteInto(this.time, this.palette);
  }

  /** Advances the clock by `dt` seconds (when playing) and refreshes the palette. Returns it. */
  update(dt: number): Float32Array {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError("dt must be a finite, non-negative number of seconds");
    if (this.playing && this.duration > 0) {
      this.time = this.clampTime(this.time + dt * this.speed);
      if (!this.loop && (this.time >= this.duration || this.time <= 0)) this.playing = false;
    }
    this.animator.paletteInto(this.time, this.palette);
    return this.palette;
  }

  dispose(): void { this.animator.dispose(); }

  private clampTime(t: number): number {
    const d = this.duration;
    if (d <= 0) return 0;
    if (this.loop) return ((t % d) + d) % d;
    return Math.min(Math.max(t, 0), d);
  }
}

/**
 * Checks that every skin index in a mesh's JOINTS_0 refers to an existing joint, and that the
 * weights are finite and non-negative. Out-of-range indices are an error, never clamped.
 */
export function checkSkinIndices(joints: Uint16Array, weights: Float32Array, jointCount: number): void {
  if (joints.length !== weights.length || joints.length % 4 !== 0) throw new RangeError("skin joints and weights must be VEC4 per vertex");
  for (let i = 0; i < joints.length; i++) {
    if (joints[i]! >= jointCount) throw new RangeError(`skin joint index ${joints[i]} is outside the ${jointCount} joints of the skin`);
    if (!Number.isFinite(weights[i]!) || weights[i]! < 0) throw new RangeError("skin weights must be finite and non-negative");
  }
}
