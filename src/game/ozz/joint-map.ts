// Matches Ozz joints to glTF skin joints. Ozz orders joints its own way, while the glTF mesh's
// JOINTS_0 values use skin.joints order. Both are compared on one pose (time 0 of the clip), so the
// match is checked by data, not assumed. An ambiguous or missing match is an error.
import type { Pose, Skeleton } from "../runtime/animation.js";
import { sampleClip } from "../runtime/animation.js";
import type { AnimationClip } from "../runtime/animation.js";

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
 * Returns ozzToSkin: for each Ozz joint j, the glTF skin joint index k it corresponds to, or -1 for an
 * Ozz joint that is not in the skin. The converter (gltf2ozz) also writes the non-skin ancestors above
 * the skin (for example "RootNode" and "Rig" in the UAL rig), so the Ozz skeleton may hold more joints
 * than the skin, never fewer. `ozzModel` holds Ozz model-space matrices (16 floats per joint, column-major).
 * One pose is enough when the joints differ in pose; use matchJointOrderOverTime when they do not.
 */
export function matchJointOrder(skinWorld: readonly Float32Array[], ozzModel: Float32Array): number[] {
  const perJoint: Float32Array[] = [];
  for (let j = 0; j < ozzModel.length / 16; j++) perJoint.push(ozzModel.slice(j * 16, j * 16 + 16));
  return matchJointOrderOverTime([skinWorld], [perJoint]);
}

/**
 * Matches Ozz joints to glTF skin joints over several poses of the same clip. A joint that is static
 * (an ancestor that does not move) matches the skin joint it sits on in one pose and stops matching in
 * another, so several poses separate them. `skinSamples[s][k]` is glTF skin joint k in pose s,
 * `ozzSamples[s][j]` is Ozz joint j in pose s; both are model-space, column-major.
 */
export function matchJointOrderOverTime(skinSamples: readonly (readonly Float32Array[])[], ozzSamples: readonly (readonly Float32Array[])[]): number[] {
  if (skinSamples.length === 0 || skinSamples.length !== ozzSamples.length) throw new RangeError("the same poses are needed for both skeletons");
  const n = skinSamples[0]!.length;
  const m = ozzSamples[0]!.length;
  if (m < n) throw new RangeError(`Ozz has ${m} joints, glTF skin has ${n}; the Ozz skeleton may add joints but cannot lack any`);
  // The pair (glTF joint k, Ozz joint j) is a candidate when they agree in every pose.
  const agrees = (k: number, j: number): { ok: boolean; worst: number } => {
    let worst = 0;
    for (let s = 0; s < skinSamples.length; s++) {
      const sk = skinSamples[s]![k]!, oj = ozzSamples[s]![j]!;
      for (let i = 0; i < 16; i++) worst = Math.max(worst, Math.abs(oj[i]! - sk[i]!));
    }
    return { ok: worst <= EPS_MATRIX, worst };
  };
  const map = new Array<number>(m).fill(-1);
  const usedOzz = new Set<number>();
  for (let k = 0; k < n; k++) {
    const matches: number[] = [];
    let closest = Infinity;
    for (let j = 0; j < m; j++) {
      if (usedOzz.has(j)) continue;
      const r = agrees(k, j);
      if (r.ok) matches.push(j);
      else closest = Math.min(closest, r.worst);
    }
    if (matches.length === 0) {
      const detail = Number.isFinite(closest) ? ` (closest Ozz joint differs by ${closest.toFixed(5)})` : "";
      throw new Error(`glTF joint ${k} has no Ozz joint that matches it in every sampled pose${detail}`);
    }
    if (matches.length > 1) throw new Error(`glTF joint ${k} matches ${matches.length} Ozz joints in every sampled pose; the match is ambiguous`);
    usedOzz.add(matches[0]!);
    map[matches[0]!] = k;
  }
  return map;
}

/**
 * Matches by joint name, when both sides have usable names: every glTF joint name is present and unique,
 * and every Ozz name is unique. Returns null when names cannot identify the joints, so the caller falls back
 * to pose matching. A glTF joint whose name is missing from the Ozz skeleton is an error.
 */
export function matchJointOrderByName(skinNames: readonly (string | undefined)[], ozzNames: readonly string[]): number[] | null {
  const present = skinNames.filter((x): x is string => typeof x === "string" && x.length > 0);
  if (present.length !== skinNames.length) return null;
  if (new Set(present).size !== present.length || new Set(ozzNames).size !== ozzNames.length) return null;
  const ozzIndex = new Map(ozzNames.map((name, j) => [name, j]));
  const map = new Array<number>(ozzNames.length).fill(-1);
  skinNames.forEach((name, k) => {
    const j = ozzIndex.get(name as string);
    if (j === undefined) throw new Error(`glTF joint "${name}" is not in the Ozz skeleton`);
    map[j] = k;
  });
  return map;
}

/**
 * Checks a joint mapping against the data: every mapped pair agrees in every sampled pose, and the Ozz
 * parent of each mapped joint is the Ozz joint of its glTF parent (or, for a glTF root, an Ozz joint outside
 * the skin). Throws naming the joint that disagrees. Names or the first match can be wrong; this catches it.
 */
export function checkJointOrder(
  ozzToSkin: readonly number[],
  skinSamples: readonly (readonly Float32Array[])[],
  ozzSamples: readonly (readonly Float32Array[])[],
  skinParents: readonly number[],
  ozzParents: readonly number[],
): void {
  const skinToOzz = new Map<number, number>();
  ozzToSkin.forEach((k, j) => { if (k >= 0) skinToOzz.set(k, j); });
  for (const [k, j] of skinToOzz) {
    for (let s = 0; s < skinSamples.length; s++) {
      const sk = skinSamples[s]![k]!, oj = ozzSamples[s]![j]!;
      let worst = 0;
      for (let i = 0; i < 16; i++) worst = Math.max(worst, Math.abs(oj[i]! - sk[i]!));
      if (worst > EPS_MATRIX) throw new Error(`glTF joint ${k} and Ozz joint ${j} differ by ${worst.toFixed(5)} in a sampled pose`);
    }
    const p = skinParents[k] ?? -1;
    const op = ozzParents[j] ?? -1;
    if (p < 0) {
      if (op >= 0 && ozzToSkin[op]! >= 0) throw new Error(`glTF root joint ${k} sits under skin joint ${ozzToSkin[op]} in the Ozz skeleton`);
    } else {
      const expected = skinToOzz.get(p);
      if (expected === undefined) throw new Error(`glTF joint ${k} has parent ${p}, which is not matched to an Ozz joint`);
      if (op !== expected) throw new Error(`glTF joint ${k} is under joint ${p} in the glTF but under Ozz joint ${op} in the Ozz skeleton`);
    }
  }
}
