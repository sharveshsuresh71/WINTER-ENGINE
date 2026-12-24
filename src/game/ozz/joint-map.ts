// Matches Ozz joints to glTF skin joints. Ozz orders joints its own way, while the glTF mesh's
// JOINTS_0 values use skin.joints order. Both are compared on one pose (time 0 of the clip), so the
// match is checked by data, not assumed. An ambiguous or missing match is an error.
import type { Pose, Skeleton } from "../runtime/animation.js";
import { sampleClip } from "../runtime/animation.js";
import type { AnimationClip } from "../runtime/animation.js";

const EPS_POSITION = 1e-3;
const EPS_MATRIX = 1e-3;   // orientation check; ozz runtime quantization is about 3e-4 on CesiumMan

/** Model-space matrices (column-major) of every joint, in joint order, for one pose. Any order. */
export function jointWorldMatrices(skeleton: Skeleton, pose: Pose[], rootTransform?: Float32Array): Float32Array[] {
  const world: (Float32Array | undefined)[] = new Array(skeleton.nodes.length);
  const local = (p: Pose): Float32Array => {
    const [x, y, z, w] = p.rotation, [sx, sy, sz] = p.scale, [tx, ty, tz] = p.translation;
    return new Float32Array([
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ]);
  };
  const mul = (a: Float32Array, b: Float32Array): Float32Array => {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      o[c * 4 + r] = s;
    }
    return o;
  };
  const resolve = (i: number, depth: number): Float32Array => {
    if (depth > skeleton.nodes.length) throw new Error("skeleton has a parent cycle");
    const done = world[i];
    if (done) return done;
    const node = skeleton.nodes[i]!;
    const m = node.parent < 0
      ? (rootTransform ? mul(rootTransform, local(pose[i]!)) : local(pose[i]!))
      : mul(resolve(node.parent, depth + 1), local(pose[i]!));
    world[i] = m;
    return m;
  };
  for (let i = 0; i < skeleton.nodes.length; i++) resolve(i, 0);
  return world as Float32Array[];
}

/** Model-space matrices of the glTF joints at `timeSeconds` of `clip` (the reference pose). */
export function referencePose(skeleton: Skeleton, clip: AnimationClip, timeSeconds: number, rootTransform?: Float32Array): Float32Array[] {
  return jointWorldMatrices(skeleton, sampleClip(skeleton, clip, timeSeconds), rootTransform);
}

/**
 * Returns ozzToSkin: for each Ozz joint j, the glTF skin joint index k it corresponds to.
 * `ozzModel` holds Ozz model-space matrices (16 floats per joint, column-major).
 */
export function matchJointOrder(skinWorld: readonly Float32Array[], ozzModel: Float32Array): number[] {
  const n = skinWorld.length;
  if (ozzModel.length !== n * 16) throw new RangeError(`Ozz has ${ozzModel.length / 16} joints, glTF skin has ${n}`);
  const used = new Set<number>();
  const map: number[] = [];
  for (let j = 0; j < n; j++) {
    const o = j * 16;
    const tx = ozzModel[o + 12]!, ty = ozzModel[o + 13]!, tz = ozzModel[o + 14]!;
    let best = -1, bestD = Infinity;
    for (let k = 0; k < n; k++) {
      const s = skinWorld[k]!;
      const d = Math.hypot(s[12]! - tx, s[13]! - ty, s[14]! - tz);
      if (d < bestD) { bestD = d; best = k; }
    }
    if (best < 0 || bestD > EPS_POSITION) throw new Error(`Ozz joint ${j} has no glTF joint at its position (closest ${bestD.toFixed(5)})`);
    if (used.has(best)) throw new Error(`Ozz joint ${j} and another Ozz joint both match glTF joint ${best}`);
    // The full matrix must agree too, not only the translation.
    let md = 0;
    for (let i = 0; i < 16; i++) md = Math.max(md, Math.abs(ozzModel[o + i]! - skinWorld[best]![i]!));
    if (md > EPS_MATRIX) throw new Error(`Ozz joint ${j} matches glTF joint ${best} by position but not by orientation (max diff ${md.toFixed(5)})`);
    used.add(best);
    map.push(best);
  }
  return map;
}
