// Play-mode skinned character: Ozz skeleton and clip bytes, plus the glTF skin of the mesh they
// drive. Used by the desktop editor (and any runtime) so the rendered mesh follows Ozz samples.
//
// Nothing here guesses: the Ozz joint order is matched to the glTF skin by pose (matchJointOrder),
// and any mismatch in joint count, joint match or skin index throws before the character is shown.
import type { AnimationClip, Skeleton } from "../runtime/animation.js";
import type { OzzClip, OzzRuntime, OzzSkeleton } from "./ozz.js";
import { OzzAnimator } from "./animator.js";
import { matchJointOrder, referencePose } from "./joint-map.js";
import { CharacterPlayer, MAX_SKIN_JOINTS, checkSkinIndices } from "./playback.js";

/** The parts of a parsed glTF skin that the Ozz character needs (see render/gltf.ts). */
export interface PlaySkinSource {
  skeleton: Skeleton;
  clips: AnimationClip[];
  joints: readonly number[];
  inverseBindMatrices: Float32Array;   // 16 floats per joint, skin order
  rootTransform: Float32Array;
}

/** A skinned primitive's per-vertex joint data, to check that every index is inside the skin. */
export interface PlaySkinnedPrimitive {
  joints: Uint16Array;
  weights: Float32Array;
}

export class PlayAnimation {
  private skeletonHandle: OzzSkeleton | null;
  private clipHandle: OzzClip | null;

  private constructor(readonly player: CharacterPlayer, skeleton: OzzSkeleton, clip: OzzClip) {
    this.skeletonHandle = skeleton;
    this.clipHandle = clip;
  }

  /**
   * Builds the character from Ozz archives. `primitives` are the skinned primitives that will be
   * drawn with this palette; their joint indices are checked against the skin.
   */
  static create(
    runtime: OzzRuntime,
    skeletonBytes: Uint8Array,
    clipBytes: Uint8Array,
    skin: PlaySkinSource,
    primitives: readonly PlaySkinnedPrimitive[] = [],
  ): PlayAnimation {
    const skeleton = runtime.loadSkeleton(skeletonBytes);
    let clip: OzzClip | null = null;
    try {
      clip = runtime.loadAnimation(clipBytes);
      if (skeleton.jointCount !== skin.joints.length) {
        throw new RangeError(`Ozz skeleton has ${skeleton.jointCount} joints; the glTF skin has ${skin.joints.length}`);
      }
      if (skin.joints.length > MAX_SKIN_JOINTS) {
        throw new RangeError(`the skin has ${skin.joints.length} joints; the renderer supports ${MAX_SKIN_JOINTS}`);
      }
      if (skin.clips.length === 0) throw new RangeError("the glTF skin has no animation clip to match joints against");
      // Match Ozz joints to glTF skin joints on the reference clip at time 0 (throws if ambiguous).
      // Ozz poses are relative to the skeleton root, so the match ignores the static rootTransform.
      const ozzFirst = runtime.createSampler(skeleton, clip);
      const ozzToSkin = (() => {
        try {
          return matchJointOrder(referencePose(skin.skeleton, skin.clips[0]!, 0), ozzFirst.sample(0));
        } finally {
          ozzFirst.dispose();
        }
      })();
      for (const p of primitives) checkSkinIndices(p.joints, p.weights, skin.joints.length);
      const animator = new OzzAnimator(runtime, skeleton, clip, {
        inverseBind: Array.from({ length: skin.joints.length }, (_, k) => skin.inverseBindMatrices.subarray(k * 16, k * 16 + 16)),
        ozzToSkin,
        rootTransform: skin.rootTransform,
      });
      const player = new CharacterPlayer(animator);
      return new PlayAnimation(player, skeleton, clip);
    } catch (err) {
      clip?.dispose();
      skeleton.dispose();
      throw err;
    }
  }

  /** Advances the character clock by `dt` seconds and returns the skin palette (skin order, flat). */
  update(dt: number): Float32Array {
    return this.player.update(dt);
  }

  /** Current flat palette without advancing time. */
  get palette(): Float32Array { return this.player.palette; }

  get jointCount(): number { return this.player.animator.skeleton.jointCount; }

  /** Frees the Ozz sampler, skeleton and clip. Safe to call more than once. */
  dispose(): void {
    if (this.skeletonHandle === null) return;
    this.player.dispose();
    this.clipHandle?.dispose();
    this.skeletonHandle.dispose();
    this.clipHandle = null;
    this.skeletonHandle = null;
  }
}
