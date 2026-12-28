// Skeleton retargeting: carries a pose animated on one skeleton onto a different skeleton by bone
// name. Rotations are transferred as world-space deltas from each bone's bind pose, so target
// proportions are kept; root motion is scaled by the ratio of skeleton heights. Pure data in, pure
// data out (no GPU), so it is testable in Node and usable by any animation host.
import type { Pose, Q4, Skeleton, V3 } from "../runtime/animation.js";
import { quatConjugate, quatMultiply, quatNormalize, quatRotate } from "../runtime/ik.js";

const IDENTITY: Q4 = [0, 0, 0, 1];

export interface RetargetOptions {
  /** Throw when a target bone has no source bone with the same name. Default false. */
  requireAll?: boolean;
  /** Extra name mapping: target bone name (normalised) -> source bone name (normalised). */
  aliases?: Record<string, string>;
}

export interface RetargetMap {
  /** For each target node, the index of the source node it reads from (or null to keep bind pose). */
  targetToSource: (number | null)[];
  /** Target bone names that had no source match. */
  unmatchedTargets: string[];
}

/** Lower-case bone name without common namespace prefixes ("mixamorig:Hips" -> "hips"). */
export function normalizeBoneName(name: string | undefined): string {
  if (!name) return "";
  const trimmed = name.trim().toLowerCase();
  const sep = Math.max(trimmed.lastIndexOf(":"), trimmed.lastIndexOf("|"));
  return sep >= 0 ? trimmed.slice(sep + 1) : trimmed;
}

export function buildRetargetMap(source: Skeleton, target: Skeleton, opts: RetargetOptions = {}): RetargetMap {
  const sourceIndex = new Map<string, number>();
  source.nodes.forEach((n, i) => {
    const key = normalizeBoneName(n.name);
    if (key && !sourceIndex.has(key)) sourceIndex.set(key, i);
  });
  const aliases = opts.aliases ?? {};
  const targetToSource: (number | null)[] = [];
  const unmatchedTargets: string[] = [];
  target.nodes.forEach((node, i) => {
    let key = normalizeBoneName(node.name);
    if (aliases[key]) key = normalizeBoneName(aliases[key]);
    const j = key ? sourceIndex.get(key) : undefined;
    targetToSource.push(j ?? null);
    if (j === undefined && node.parent < 0) {
      throw new Error(`cannot retarget: target root bone "${node.name ?? i}" has no matching source bone`);
    }
    if (j === undefined) unmatchedTargets.push(node.name ?? `#${i}`);
    else if (opts.requireAll === true) { /* matched */ }
  });
  if (opts.requireAll) {
    const missing = target.nodes.filter((_, i) => targetToSource[i] === null).map((n, k) => n.name ?? `#${k}`);
    if (missing.length) throw new Error(`cannot retarget: no source bone for ${missing.join(", ")}`);
  }
  if (!targetToSource.some((j) => j !== null)) throw new Error("cannot retarget: the skeletons share no bone names");
  return { targetToSource, unmatchedTargets };
}

/** Local rotations of every node in world space. Parents need not come before children. */
function worldRotations(skeleton: Skeleton, local: readonly Q4[]): Q4[] {
  const nodes = skeleton.nodes;
  const out: (Q4 | undefined)[] = new Array(nodes.length);
  const visiting = new Set<number>();
  const visit = (i: number): Q4 => {
    const done = out[i];
    if (done) return done;
    if (visiting.has(i)) throw new Error(`skeleton has a cycle at node ${i}`);
    visiting.add(i);
    const parent = nodes[i]!.parent;
    const rot = parent >= 0 ? quatNormalize(quatMultiply(visit(parent), local[i] ?? IDENTITY)) : quatNormalize(local[i] ?? IDENTITY);
    visiting.delete(i);
    out[i] = rot;
    return rot;
  };
  for (let i = 0; i < nodes.length; i++) visit(i);
  return out as Q4[];
}

function worldPositions(skeleton: Skeleton, worlds: readonly Q4[]): V3[] {
  const nodes = skeleton.nodes;
  const out: (V3 | undefined)[] = new Array(nodes.length);
  const visit = (i: number): V3 => {
    const done = out[i];
    if (done) return done;
    const node = nodes[i]!;
    const local = node.bindPose.translation;
    const pos = node.parent >= 0
      ? (() => { const p = visit(node.parent); const r = quatRotate(worlds[node.parent]!, local); return [p[0] + r[0], p[1] + r[1], p[2] + r[2]] as V3; })()
      : ([...local] as V3);
    out[i] = pos;
    return pos;
  };
  for (let i = 0; i < nodes.length; i++) visit(i);
  return out as V3[];
}

function bindHeight(skeleton: Skeleton, bindWorldRot: readonly Q4[]): number {
  const points = worldPositions(skeleton, bindWorldRot);
  let lo = Infinity, hi = -Infinity;
  for (const p of points) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const h = hi - lo;
  return Number.isFinite(h) && h > 1e-6 ? h : 1;
}

export interface RetargetTransform {
  /** Height ratio applied to root translation. */
  scale: number;
  sourceHeight: number;
  targetHeight: number;
}

/**
 * Retargets `sourcePose` (local transforms for source.nodes) onto the target skeleton.
 * - World rotation delta of each mapped source bone (pose * inverse(bind)) is applied to the target bind pose.
 * - Root translation moves by the source delta times the height ratio.
 * - Other joints keep the target's bind translation and scale, so limb lengths do not stretch.
 * Unmapped target bones keep their bind pose (and still follow their parent's rotation).
 */
export function retargetPose(
  source: Skeleton,
  sourcePose: readonly Pose[],
  target: Skeleton,
  map: RetargetMap,
  opts: { scale?: number; nonRootTranslationScale?: number } = {},
): { pose: Pose[]; transform: RetargetTransform } {
  if (sourcePose.length < source.nodes.length) throw new Error("source pose has fewer entries than source bones");
  if (map.targetToSource.length !== target.nodes.length) throw new Error("retarget map does not match the target skeleton");

  const srcBindLocal = source.nodes.map((n) => n.bindPose.rotation);
  const srcPoseLocal = source.nodes.map((_, i) => sourcePose[i]!.rotation);
  const srcBindWorld = worldRotations(source, srcBindLocal);
  const srcPoseWorld = worldRotations(source, srcPoseLocal);

  const tgtBindLocal = target.nodes.map((n) => n.bindPose.rotation);
  const tgtBindWorld = worldRotations(target, tgtBindLocal);
  const srcHeight = bindHeight(source, srcBindWorld);
  const tgtHeight = bindHeight(target, tgtBindWorld);
  const scale = opts.scale ?? tgtHeight / srcHeight;
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError("retarget scale must be a positive finite number");
  const nonRoot = opts.nonRootTranslationScale ?? 0;

  // Target world rotations first (memoised: parents need not come before children). An unmapped
  // bone keeps its local bind rotation and so follows its parent's retargeted motion.
  const tgtPoseWorld: (Q4 | undefined)[] = new Array(target.nodes.length);
  const worldOf = (i: number): Q4 => {
    const done = tgtPoseWorld[i];
    if (done) return done;
    const node = target.nodes[i]!;
    const parentWorld = node.parent >= 0 ? worldOf(node.parent) : IDENTITY;
    const j = map.targetToSource[i];
    let world: Q4;
    if (j === null || j === undefined) {
      world = quatNormalize(quatMultiply(parentWorld, tgtBindLocal[i]!));
    } else {
      if (j < 0 || j >= source.nodes.length) throw new RangeError(`retarget map points at missing source bone ${j}`);
      const delta = quatMultiply(srcPoseWorld[j]!, quatConjugate(srcBindWorld[j]!));
      world = quatNormalize(quatMultiply(delta, tgtBindWorld[i]!));
    }
    tgtPoseWorld[i] = world;
    return world;
  };
  for (let i = 0; i < target.nodes.length; i++) worldOf(i);

  const pose: Pose[] = target.nodes.map((node, i) => {
    const j = map.targetToSource[i];
    const bind = node.bindPose;
    const parentWorld = node.parent >= 0 ? tgtPoseWorld[node.parent]! : IDENTITY;
    const rotation = quatNormalize(quatMultiply(quatConjugate(parentWorld), tgtPoseWorld[i]!));
    let translation: V3 = [...bind.translation] as V3;
    if (j !== null && j !== undefined) {
      const srcBindT = source.nodes[j]!.bindPose.translation;
      const srcPoseT = sourcePose[j]!.translation;
      const k = node.parent < 0 ? scale : nonRoot;
      translation = [
        bind.translation[0] + (srcPoseT[0] - srcBindT[0]) * k,
        bind.translation[1] + (srcPoseT[1] - srcBindT[1]) * k,
        bind.translation[2] + (srcPoseT[2] - srcBindT[2]) * k,
      ];
    }
    return { translation, rotation, scale: [...bind.scale] as V3 };
  });

  return { pose, transform: { scale, sourceHeight: srcHeight, targetHeight: tgtHeight } };
}

/** Convenience: build the map and retarget in one call. */
export function retargetPoseByName(
  source: Skeleton,
  sourcePose: readonly Pose[],
  target: Skeleton,
  opts: RetargetOptions & { scale?: number; nonRootTranslationScale?: number } = {},
): { pose: Pose[]; transform: RetargetTransform; map: RetargetMap } {
  const map = buildRetargetMap(source, target, { requireAll: opts.requireAll, aliases: opts.aliases });
  const { pose, transform } = retargetPose(source, sourcePose, target, map, { scale: opts.scale, nonRootTranslationScale: opts.nonRootTranslationScale });
  return { pose, transform, map };
}
