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
export interface OzzAnimatorOptions {
  /** Inverse bind matrix per glTF skin joint (skin order), 16 floats each. */
  inverseBind?: readonly Float32Array[];
  /** ozzToSkin[j] = glTF skin joint index for Ozz joint j, or -1 for an Ozz joint outside the skin (see matchJointOrder). Default: identity. */
  ozzToSkin?: readonly number[];
  /** Static transform above the single skeleton root (SkinSkeleton.rootTransform). Default: identity. */
  rootTransform?: Float32Array;
}

export class OzzAnimator {
  private readonly sampler: OzzSampler;
  readonly skeleton: OzzSkeleton;
  readonly clip: OzzClip;
  private readonly inverseBind?: readonly Float32Array[];
  private readonly ozzToSkin?: readonly number[];
  private readonly rootTransform?: Float32Array;
  /** Number of glTF skin joints: the palette has one matrix per skin joint, not per Ozz joint. */
  readonly skinJointCount: number;

  constructor(runtime: OzzRuntime, skeleton: OzzSkeleton, clip: OzzClip, options: OzzAnimatorOptions | readonly Float32Array[] = {}) {
    const opts: OzzAnimatorOptions = Array.isArray(options) ? { inverseBind: options as readonly Float32Array[] } : (options as OzzAnimatorOptions);
    const n = skeleton.jointCount;
    if (opts.ozzToSkin && opts.ozzToSkin.length !== n) {
      throw new RangeError("ozzToSkin must have one entry per Ozz joint");
    }
    // The skin's joints are the Ozz joints mapped to a skin index. They must cover 0..skinCount-1 once each.
    const mapped = opts.ozzToSkin ? opts.ozzToSkin.filter((k) => k >= 0) : null;
    const skinCount = mapped ? mapped.length : n;
    if (mapped && (new Set(mapped).size !== skinCount || mapped.some((k) => k >= skinCount))) {
      throw new RangeError("ozzToSkin must map the skin joints 0..n-1 to distinct Ozz joints");
    }
    if (opts.inverseBind && opts.inverseBind.length !== skinCount) {
      throw new RangeError(`inverse bind count ${opts.inverseBind.length} does not match ${skinCount} skin joints`);
    }
    this.skinJointCount = skinCount;
    this.skeleton = skeleton;
    this.clip = clip;
    this.inverseBind = opts.inverseBind;
    this.ozzToSkin = opts.ozzToSkin;
    this.rootTransform = opts.rootTransform;
    this.sampler = runtime.createSampler(skeleton, clip);
  }

  /** Skinning palette in skin-joint order at `timeSeconds` (wrapped to the clip length). */
  palette(timeSeconds: number): Float32Array[] {
    const n = this.skinJointCount;
    const flat = new Float32Array(n * 16);
    this.paletteInto(timeSeconds, flat);
    const out: Float32Array[] = [];
    for (let k = 0; k < n; k++) out.push(flat.slice(k * 16, k * 16 + 16));
    return out;
  }

  /**
   * Writes the flat skinning palette (skin-joint order, 16 floats per joint) into `out`.
   * `out` must hold jointCount * 16 floats; nothing is truncated.
   */
  paletteInto(timeSeconds: number, out: Float32Array): void {
    const n = this.skinJointCount;
    if (out.length !== n * 16) throw new RangeError(`palette buffer needs ${n * 16} floats, got ${out.length}`);
    const model = this.sampler.sample(timeSeconds);
    for (let j = 0; j < this.skeleton.jointCount; j++) {
      const k = this.ozzToSkin ? this.ozzToSkin[j]! : j;
      if (k < 0) continue; // an Ozz joint outside the skin (a converter-added ancestor) does not skin anything
      let m = model.subarray(j * 16, j * 16 + 16);
      if (this.rootTransform) m = mul4(this.rootTransform, m);
      const target = out.subarray(k * 16, k * 16 + 16);
      if (this.inverseBind) target.set(mul4(m, this.inverseBind[k]!));
      else target.set(m);
    }
  }

  dispose(): void { this.sampler.dispose(); }
}
