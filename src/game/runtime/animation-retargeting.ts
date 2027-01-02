// Animation Retargeting — glTF clip remapping pipeline for WINTER ENGINE
//
// Remaps animation clips from a source skeleton to a target skeleton with different joint
// hierarchies, proportions, or naming conventions. Uses joint name matching, pose similarity,
// and bone length scaling to produce valid target-space clips.
//
// Pipeline:
//   1. Load source skeleton + clips (from glTF/Ozz)
//   2. Load target skeleton (from glTF/Ozz)
//   3. Build joint correspondence map (name-based + pose-based fallback)
//   4. Compute bone length ratios for scaling
//   5. Remap each clip track-by-track with proper coordinate transforms
//   6. Validate remapped clips against target skeleton constraints

import type {
  AnimationClip,
  AnimationTrack,
  Skeleton,
  SkeletonNode,
  Pose,
  V3,
  Q4,
  TrackPath,
} from "./animation.js";

export interface RetargetOptions {
  /** Source skeleton joint names (order = joint index in source clips) */
  sourceJointNames: string[];
  /** Target skeleton joint names (order = joint index in target skeleton) */
  targetJointNames: string[];
  /** Optional explicit joint name remapping (targetName -> sourceName) */
  nameRemap?: Record<string, string>;
  /** Whether to scale bone lengths to match target proportions */
  scaleBoneLengths?: boolean;
  /** Root joint name for coordinate system alignment */
  rootJointName?: string;
  /** Similarity threshold for pose-based matching (0-1) */
  poseMatchThreshold?: number;
}

export interface JointCorrespondence {
  sourceIndex: number;
  targetIndex: number;
  name: string;
  boneLengthRatio: number;
}

export interface RetargetResult {
  clips: AnimationClip[];
  correspondences: JointCorrespondence[];
  unmappedSource: string[];
  unmappedTarget: string[];
  warnings: string[];
}

interface JointData {
  name: string;
  index: number;
  parentIndex: number;
  bindPose: Pose;
  children: number[];
}

/**
 * Builds joint correspondence map between source and target skeletons.
 * Uses name matching first, then pose similarity as fallback.
 */
export function buildJointCorrespondence(
  sourceSkeleton: Skeleton,
  targetSkeleton: Skeleton,
  options: RetargetOptions
): { correspondences: JointCorrespondence[]; unmappedSource: string[]; unmappedTarget: string[]; warnings: string[] } {
  const correspondences: JointCorrespondence[] = [];
  const warnings: string[] = [];
  const usedTarget = new Set<number>();

  // Build joint data arrays with parent relationships
  const sourceJoints = buildJointData(sourceSkeleton, options.sourceJointNames);
  const targetJoints = buildJointData(targetSkeleton, options.targetJointNames);

  // Step 1: Name-based matching (with optional remap)
  const nameMap = options.nameRemap ?? {};
  for (const src of sourceJoints) {
    let targetName = nameMap[src.name] ?? src.name;
    const targetIdx = targetJoints.findIndex(t => t.name === targetName);
    if (targetIdx >= 0 && !usedTarget.has(targetIdx)) {
      const ratio = computeBoneLengthRatio(src, targetJoints[targetIdx], options.scaleBoneLengths);
      correspondences.push({
        sourceIndex: src.index,
        targetIndex: targetIdx,
        name: src.name,
        boneLengthRatio: ratio,
      });
      usedTarget.add(targetIdx);
    }
  }

  // Step 2: Pose-based matching for unmapped joints
  const threshold = options.poseMatchThreshold ?? 0.85;
  for (const src of sourceJoints) {
    if (correspondences.some(c => c.sourceIndex === src.index)) continue;
    let bestMatch = -1;
    let bestScore = 0;

    for (let i = 0; i < targetJoints.length; i++) {
      if (usedTarget.has(i)) continue;
      const score = computePoseSimilarity(src, targetJoints[i]);
      if (score > bestScore && score >= threshold) {
        bestScore = score;
        bestMatch = i;
      }
    }

    if (bestMatch >= 0) {
      const ratio = computeBoneLengthRatio(src, targetJoints[bestMatch], options.scaleBoneLengths);
      correspondences.push({
        sourceIndex: src.index,
        targetIndex: bestMatch,
        name: src.name,
        boneLengthRatio: ratio,
      });
      usedTarget.add(bestMatch);
      warnings.push(`Joint "${src.name}" matched by pose similarity (${(bestScore * 100).toFixed(1)}%)`);
    }
  }

  const unmappedSource = sourceJoints
    .filter(j => !correspondences.some(c => c.sourceIndex === j.index))
    .map(j => j.name);
  const unmappedTarget = targetJoints
    .filter(j => !usedTarget.has(j.index))
    .map(j => j.name);

  if (unmappedSource.length) warnings.push(`Source joints unmapped: ${unmappedSource.join(", ")}`);
  if (unmappedTarget.length) warnings.push(`Target joints unmapped: ${unmappedTarget.join(", ")}`);

  return { correspondences, unmappedSource, unmappedTarget, warnings };
}

function buildJointData(skeleton: Skeleton, jointNames: string[]): JointData[] {
  const allNodes = [...skeleton.nodes, ...(skeleton.rootChain ?? [])];
  return allNodes.map((node, i) => {
    const parentIdx = node.parent >= 0
      ? allNodes.findIndex((n, idx) => idx === node.parent)
      : -1;
    const children = allNodes
      .map((n, idx) => n.parent === i ? idx : -1)
      .filter(idx => idx >= 0);
    return {
      name: jointNames[i] ?? node.name ?? `joint_${i}`,
      index: i,
      parentIndex: parentIdx,
      bindPose: node.bindPose,
      children,
    };
  });
}

function computeBoneLengthRatio(src: JointData, tgt: JointData, scale: boolean = true): number {
  if (!scale) return 1;
  const srcLen = boneLength(src.bindPose.translation, src.parentIndex >= 0 ? src.bindPose.translation : [0, 0, 0]);
  const tgtLen = boneLength(tgt.bindPose.translation, tgt.parentIndex >= 0 ? tgt.bindPose.translation : [0, 0, 0]);
  return srcLen > 1e-6 && tgtLen > 1e-6 ? tgtLen / srcLen : 1;
}

function boneLength(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function computePoseSimilarity(a: JointData, b: JointData): number {
  // Compare local bind poses (translation + rotation)
  const transSim = translationSimilarity(a.bindPose.translation, b.bindPose.translation);
  const rotSim = rotationSimilarity(a.bindPose.rotation, b.bindPose.rotation);
  return (transSim + rotSim) / 2;
}

function translationSimilarity(a: V3, b: V3): number {
  const da = Math.hypot(...a), db = Math.hypot(...b);
  if (da < 1e-6 && db < 1e-6) return 1;
  if (da < 1e-6 || db < 1e-6) return 0;
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.max(0, dot / (da * db));
}

function rotationSimilarity(a: Q4, b: Q4): number {
  // Quaternion dot product gives cosine of half-angle between rotations
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return Math.min(1, dot * 2 - 1); // Map [0.5, 1] -> [0, 1]
}

/**
 * Remaps a single animation clip from source to target skeleton.
 */
export function retargetClip(
  clip: AnimationClip,
  correspondences: JointCorrespondence[],
  sourceSkeleton: Skeleton,
  targetSkeleton: Skeleton
): AnimationClip {
  const tracks: AnimationTrack[] = [];
  const corrBySrc = new Map(correspondences.map(c => [c.sourceIndex, c]));

  for (const track of clip.tracks) {
    const corr = corrBySrc.get(track.node);
    if (!corr) continue; // Skip unmapped tracks

    const srcNode = getNode(sourceSkeleton, track.node);
    const tgtNode = getNode(targetSkeleton, corr.targetIndex);
    if (!srcNode || !tgtNode) continue;

    const remappedTrack = remapTrack(track, corr, srcNode, tgtNode);
    if (remappedTrack) tracks.push(remappedTrack);
  }

  return {
    name: clip.name,
    duration: clip.duration,
    tracks,
    loop: clip.loop,
  };
}

function getNode(skeleton: Skeleton, index: number): SkeletonNode | null {
  const allNodes = [...skeleton.nodes, ...(skeleton.rootChain ?? [])];
  return allNodes[index] ?? null;
}

function remapTrack(
  track: AnimationTrack,
  corr: JointCorrespondence,
  srcNode: SkeletonNode,
  tgtNode: SkeletonNode
): AnimationTrack | null {
  // Compute coordinate transform from source to target bind space
  const srcBind = srcNode.bindPose;
  const tgtBind = tgtNode.bindPose;

  // For translation tracks, scale by bone length ratio and transform to target space
  // For rotation tracks, convert from source local space to target local space
  // For scale tracks, apply bone length ratio

  let values: Float32Array;
  const stride = track.interpolation === "CUBICSPLINE" ? (track.path === "rotation" ? 12 : 9) : (track.path === "rotation" ? 4 : 3);

  switch (track.path) {
    case "translation": {
      values = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += stride) {
        const idx = i / stride;
        const srcPos: V3 = [track.values[i]!, track.values[i + 1]!, track.values[i + 2]!];
        // Transform from source bind space to target bind space
        const tgtPos = transformPosition(srcPos, srcBind, tgtBind, corr.boneLengthRatio);
        values[i] = tgtPos[0];
        values[i + 1] = tgtPos[1];
        values[i + 2] = tgtPos[2];
        if (track.interpolation === "CUBICSPLINE") {
          // Copy tangents (indices 3-5 and 6-8 for CUBICSPLINE)
          values[i + 3] = track.values[i + 3]! * corr.boneLengthRatio;
          values[i + 4] = track.values[i + 4]! * corr.boneLengthRatio;
          values[i + 5] = track.values[i + 5]! * corr.boneLengthRatio;
          values[i + 6] = track.values[i + 6]! * corr.boneLengthRatio;
          values[i + 7] = track.values[i + 7]! * corr.boneLengthRatio;
          values[i + 8] = track.values[i + 8]! * corr.boneLengthRatio;
        }
      }
      break;
    }
    case "rotation": {
      values = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += stride) {
        const srcRot: Q4 = [track.values[i]!, track.values[i + 1]!, track.values[i + 2]!, track.values[i + 3]!];
        // Convert rotation from source local space to target local space
        const tgtRot = transformRotation(srcRot, srcBind.rotation, tgtBind.rotation);
        values[i] = tgtRot[0];
        values[i + 1] = tgtRot[1];
        values[i + 2] = tgtRot[2];
        values[i + 3] = tgtRot[3];
        if (track.interpolation === "CUBICSPLINE") {
          // Tangents are quaternions too - transform them
          const inTan: Q4 = [track.values[i + 4]!, track.values[i + 5]!, track.values[i + 6]!, track.values[i + 7]!];
          const outTan: Q4 = [track.values[i + 8]!, track.values[i + 9]!, track.values[i + 10]!, track.values[i + 11]!];
          const tgtIn = transformRotation(inTan, srcBind.rotation, tgtBind.rotation);
          const tgtOut = transformRotation(outTan, srcBind.rotation, tgtBind.rotation);
          values[i + 4] = tgtIn[0]; values[i + 5] = tgtIn[1]; values[i + 6] = tgtIn[2]; values[i + 7] = tgtIn[3];
          values[i + 8] = tgtOut[0]; values[i + 9] = tgtOut[1]; values[i + 10] = tgtOut[2]; values[i + 11] = tgtOut[3];
        }
      }
      break;
    }
    case "scale": {
      values = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += stride) {
        const srcScale: V3 = [track.values[i]!, track.values[i + 1]!, track.values[i + 2]!];
        // Apply bone length ratio to scale
        const tgtScale: V3 = [
          srcScale[0] * corr.boneLengthRatio,
          srcScale[1] * corr.boneLengthRatio,
          srcScale[2] * corr.boneLengthRatio,
        ];
        values[i] = tgtScale[0];
        values[i + 1] = tgtScale[1];
        values[i + 2] = tgtScale[2];
        if (track.interpolation === "CUBICSPLINE") {
          values[i + 3] = track.values[i + 3]! * corr.boneLengthRatio;
          values[i + 4] = track.values[i + 4]! * corr.boneLengthRatio;
          values[i + 5] = track.values[i + 5]! * corr.boneLengthRatio;
          values[i + 6] = track.values[i + 6]! * corr.boneLengthRatio;
          values[i + 7] = track.values[i + 7]! * corr.boneLengthRatio;
          values[i + 8] = track.values[i + 8]! * corr.boneLengthRatio;
        }
      }
      break;
    }
    default:
      return null;
  }

  return {
    node: corr.targetIndex,
    ancestor: track.ancestor,
    path: track.path,
    times: track.times,
    values,
    interpolation: track.interpolation,
  };
}

function transformPosition(srcPos: V3, srcBind: Pose, tgtBind: Pose, scale: number): V3 {
  // Convert from source bind space to world, then to target bind space
  // world = srcBind * srcPos
  // target = tgtBind^-1 * world
  const srcMat = poseToMatrix(srcBind);
  const tgtMat = poseToMatrix(tgtBind);
  const tgtInv = invertMatrix(tgtMat);

  // Apply scale
  const scaled: V3 = [srcPos[0] * scale, srcPos[1] * scale, srcPos[2] * scale];

  // srcBind * scaled
  const world = multiplyMatrixVector(srcMat, scaled);
  // tgtInv * world
  const local = multiplyMatrixVector(tgtInv, world);
  return local;
}

function transformRotation(srcRot: Q4, srcBindRot: Q4, tgtBindRot: Q4): Q4 {
  // Convert from source local space to target local space
  // target = tgtBind^-1 * srcBind * srcRot
  const srcBindConj = quatConjugate(srcBindRot);
  const tgtBindConj = quatConjugate(tgtBindRot);

  // srcBind * srcRot
  const combined = quatMultiply(srcBindRot, srcRot);
  // tgtBind^-1 * combined
  return quatMultiply(tgtBindConj, combined);
}

function poseToMatrix(pose: Pose): Float32Array {
  const [x, y, z, w] = pose.rotation;
  const [sx, sy, sz] = pose.scale;
  return new Float32Array([
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    pose.translation[0], pose.translation[1], pose.translation[2], 1,
  ]);
}

function invertMatrix(m: Float32Array): Float32Array {
  // Assumes rigid transform (rotation + translation, uniform scale)
  const out = new Float32Array(16);
  // Transpose rotation part (inverse = transpose for orthonormal)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[c * 4 + r] = m[r * 4 + c];
    }
  }
  // Inverse translation: -R^T * t
  const tx = m[12], ty = m[13], tz = m[14];
  out[12] = -(out[0] * tx + out[4] * ty + out[8] * tz);
  out[13] = -(out[1] * tx + out[5] * ty + out[9] * tz);
  out[14] = -(out[2] * tx + out[6] * ty + out[10] * tz);
  out[15] = 1;
  return out;
}

function multiplyMatrixVector(m: Float32Array, v: V3): V3 {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
  ];
}

// Re-export quaternion math from ik.ts
function quatMultiply(a: Q4, b: Q4): Q4 {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function quatConjugate(q: Q4): Q4 { return [-q[0], -q[1], -q[2], q[3]]; }

/**
 * High-level retargeting pipeline: remap all clips from source to target skeleton.
 */
export function retargetAnimations(
  sourceSkeleton: Skeleton,
  targetSkeleton: Skeleton,
  sourceClips: AnimationClip[],
  options: RetargetOptions
): RetargetResult {
  const { correspondences, unmappedSource, unmappedTarget, warnings } =
    buildJointCorrespondence(sourceSkeleton, targetSkeleton, options);

  const clips = sourceClips.map(clip => retargetClip(clip, correspondences, sourceSkeleton, targetSkeleton));

  return { clips, correspondences, unmappedSource, unmappedTarget, warnings };
}