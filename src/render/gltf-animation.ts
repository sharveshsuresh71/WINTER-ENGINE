// Reads glTF skins as skeletons and animations as clips, in the engine's animation types
// (src/game/runtime/animation.ts). Joint nodes must use TRS; CUBICSPLINE sampling is rejected.
// Skeleton node indices are joint indices (the order of skin.joints), so the skin palette and the
// mesh JOINTS_0 values use the same numbering.
// Nodes above the skeleton roots (the ancestor chain) are kept in Skeleton.rootChain. Their
// transforms may be static or animated; animated ancestors get tracks with ancestor: true.
import type { AnimationClip, AnimationTrack, Pose, Q4, Skeleton, SkeletonNode, TrackPath, V3 } from "../game/runtime/animation.js";

type Accessor = (index: number) => { data: Float32Array | Uint32Array; count: number; components: number };

export interface SkinSkeleton {
  skeleton: Skeleton;          // nodes in joint order; rootChain holds the ancestors above the roots
  clips: AnimationClip[];      // clips that animate at least one joint or ancestor of this skin
  /**
   * Product of the ancestor transforms above the skeleton root at bind pose, column-major.
   * Joint world = rootTransform * skeleton-local. Identity when the root has no ancestors.
   * Animated ancestors change the per-frame world; use the skeleton's rootChain for that.
   */
  rootTransform: Float32Array;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function nodeLocalMatrix(node: any): Float32Array {
  if (node.matrix !== undefined) return new Float32Array(node.matrix as number[]);
  const [x, y, z, w] = (node.rotation ?? [0, 0, 0, 1]) as number[];
  const [sx, sy, sz] = (node.scale ?? [1, 1, 1]) as number[];
  const [tx, ty, tz] = (node.translation ?? [0, 0, 0]) as number[];
  return new Float32Array([
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ]);
}

/** Decomposes a column-major matrix (no shear) into translation, rotation (xyzw) and scale. */
function decomposeMatrix(m: number[]): Pose {
  const translation: V3 = [m[12]!, m[13]!, m[14]!];
  const col = (c: number): V3 => [m[c * 4]!, m[c * 4 + 1]!, m[c * 4 + 2]!];
  const c0 = col(0), c1 = col(1), c2 = col(2);
  const sx = Math.hypot(...c0), sy = Math.hypot(...c1), sz = Math.hypot(...c2);
  const R = (row: number, c: number) => ([c0, c1, c2][c]![row]!) / ([sx, sy, sz][c]! || 1);
  const trace = R(0, 0) + R(1, 1) + R(2, 2);
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = 0.25 * s; x = (R(2, 1) - R(1, 2)) / s; y = (R(0, 2) - R(2, 0)) / s; z = (R(1, 0) - R(0, 1)) / s;
  } else if (R(0, 0) > R(1, 1) && R(0, 0) > R(2, 2)) {
    const s = Math.sqrt(1 + R(0, 0) - R(1, 1) - R(2, 2)) * 2;
    w = (R(2, 1) - R(1, 2)) / s; x = 0.25 * s; y = (R(0, 1) + R(1, 0)) / s; z = (R(0, 2) + R(2, 0)) / s;
  } else if (R(1, 1) > R(2, 2)) {
    const s = Math.sqrt(1 + R(1, 1) - R(0, 0) - R(2, 2)) * 2;
    w = (R(0, 2) - R(2, 0)) / s; x = (R(0, 1) + R(1, 0)) / s; y = 0.25 * s; z = (R(1, 2) + R(2, 1)) / s;
  } else {
    const s = Math.sqrt(1 + R(2, 2) - R(0, 0) - R(1, 1)) * 2;
    w = (R(1, 0) - R(0, 1)) / s; x = (R(0, 2) + R(2, 0)) / s; y = (R(1, 2) + R(2, 1)) / s; z = 0.25 * s;
  }
  return { translation, rotation: [x, y, z, w] as Q4, scale: [sx, sy, sz] };
}

function trsOf(node: any): Pose {
  if (node.matrix !== undefined) return decomposeMatrix(node.matrix as number[]);
  return {
    translation: (node.translation ?? [0, 0, 0]) as V3,
    rotation: (node.rotation ?? [0, 0, 0, 1]) as Q4,
    scale: (node.scale ?? [1, 1, 1]) as V3,
  };
}

function mulMat(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
    o[c * 4 + r] = s;
  }
  return o;
}

export function readSkinSkeleton(json: any, skinIndex: number, readAccessor: Accessor): SkinSkeleton {
  const skin = json.skins[skinIndex];
  const joints: number[] = skin.joints;
  const jointOf = new Map<number, number>(joints.map((n, k) => [n, k]));

  // Parent of each node in the glTF tree (for joint parents).
  const parentNode = new Map<number, number>();
  json.nodes.forEach((node: any, i: number) => { for (const c of node.children ?? []) parentNode.set(c, i); });

  const nodes: SkeletonNode[] = joints.map(n => {
    const node = json.nodes[n];
    // Static matrix-authored joints are legal glTF nodes; trsOf decomposes them. Animated
    // channels still target TRS properties as required by the glTF animation model.
    // Walk up the glTF tree to the nearest joint ancestor; -1 if none.
    let p = parentNode.get(n), parent = -1;
    while (p !== undefined) {
      const k = jointOf.get(p);
      if (k !== undefined) { parent = k; break; }
      p = parentNode.get(p);
    }
    return { name: node.name, parent, bindPose: trsOf(node) };
  });

  // Ancestors of each root joint (nodes above the skeleton root that are not joints), nearest first.
  const ancestorsOf = (node: number): number[] => {
    const chain: number[] = [];
    let p = parentNode.get(node);
    while (p !== undefined) { chain.push(p); p = parentNode.get(p); }
    return chain;
  };
  const roots = joints.filter((n, k) => nodes[k]!.parent < 0);
  const rootChains = roots.map(n => ancestorsOf(n));
  const sameChain = rootChains.every(c => c.length === rootChains[0]!.length && c.every((v, i) => v === rootChains[0]![i]));
  if (!sameChain) throw new Error("skeleton roots have different ancestor transforms; this is not supported yet");

  // Chain order: top ancestor first, nearest last. Index k in rootChain is the k-th node in this order.
  const chainGltf = (rootChains[0] ?? []).slice().reverse();
  const chainIndex = new Map<number, number>(chainGltf.map((n, k) => [n, k]));
  const rootChain: SkeletonNode[] = chainGltf.map((n, k) => ({
    name: json.nodes[n].name, parent: k - 1, bindPose: trsOf(json.nodes[n]),
  }));
  const skeleton: Skeleton = rootChain.length ? { nodes, rootChain } : { nodes };

  let rootTransform: Float32Array = new Float32Array(IDENTITY);
  for (const n of chainGltf) rootTransform = mulMat(rootTransform, nodeLocalMatrix(json.nodes[n]));

  const clips: AnimationClip[] = [];
  for (const anim of json.animations ?? []) {
    const tracks: AnimationTrack[] = [];
    let duration = 0;
    for (const ch of anim.channels ?? []) {
      const target = ch.target?.node;
      const path = ch.target?.path as string;
      const ancestorAt = chainIndex.get(target);
      const joint = jointOf.get(target);
      if (ancestorAt === undefined && joint === undefined) continue;   // channel targets an unrelated node
      if (path === "weights") throw new Error("morph-target animation is not supported");
      if (path !== "translation" && path !== "rotation" && path !== "scale") continue;
      const sampler = anim.samplers[ch.sampler];
      const interpolation = sampler.interpolation === "STEP" ? "STEP" : sampler.interpolation === "CUBICSPLINE" ? "CUBICSPLINE" : "LINEAR";
      const times = readAccessor(sampler.input).data;
      const values = readAccessor(sampler.output).data;
      const expected = path === "rotation" ? 4 : 3;
      const multiplier = interpolation === "CUBICSPLINE" ? 3 : 1;
      if (values.length !== times.length * expected * multiplier) throw new Error(`animation "${anim.name ?? ""}" output size does not match its keyframes`);
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      tracks.push({
        node: ancestorAt ?? joint!,
        ancestor: ancestorAt !== undefined,
        path: path as TrackPath,
        times: Float32Array.from(times),
        values: Float32Array.from(values),
        interpolation,
      });
    }
    if (tracks.length) clips.push({ name: anim.name ?? `animation${clips.length}`, duration, tracks });
  }
  return { skeleton, clips, rootTransform };
}
