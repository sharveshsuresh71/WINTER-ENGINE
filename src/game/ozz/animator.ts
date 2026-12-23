import type { OzzClip, OzzRuntime, OzzSampler, OzzSkeleton } from './ozz.js';

/** Column-major 4x4 multiply: returns a * b. */
export function mul4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/**
 * Poses one skeleton with one clip using ozz. ozz returns model-space joint matrices, so the
 * skinning palette is model * inverseBind, the same contract as WINTER's `buildSkinPalette`.
 */
export class OzzAnimator {
  private readonly sampler: OzzSampler;
  readonly skeleton: OzzSkeleton;
  readonly clip: OzzClip;

  constructor(runtime: OzzRuntime, skeleton: OzzSkeleton, clip: OzzClip, private readonly inverseBind?: readonly Float32Array[]) {
    if (inverseBind && inverseBind.length !== skeleton.jointCount) {
      throw new RangeError(`inverse bind count ${inverseBind.length} does not match ${skeleton.jointCount} joints`);
    }
    this.skeleton = skeleton;
    this.clip = clip;
    this.sampler = runtime.createSampler(skeleton, clip);
  }

  /** Skinning palette at `timeSeconds` (wrapped to the clip length). */
  palette(timeSeconds: number): Float32Array[] {
    const flat = this.sampler.sample(timeSeconds);
    const n = this.skeleton.jointCount;
    const out: Float32Array[] = [];
    for (let j = 0; j < n; j++) {
      const model = flat.subarray(j * 16, j * 16 + 16);
      out.push(this.inverseBind ? mul4(model, this.inverseBind[j]!) : new Float32Array(model));
    }
    return out;
  }

  dispose(): void { this.sampler.dispose(); }
}
