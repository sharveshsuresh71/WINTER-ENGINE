// Reads glTF skins as skeletons and animations as clips, in the engine's animation types
// (src/game/runtime/animation.ts). Joint nodes must use TRS; CUBICSPLINE sampling is rejected.
// Skeleton node indices are joint indices (the order of skin.joints), so the skin palette and the
// mesh JOINTS_0 values use the same numbering.
import type { AnimationClip, AnimationTrack, Pose, Q4, Skeleton, SkeletonNode, TrackPath, V3 } from "../game/runtime/animation.js";

type Accessor = (index: number) => { data: Float32Array | Uint32Array; count: number; components: number };

export interface SkinSkeleton {
  skeleton: Skeleton;          // nodes in joint order
  clips: AnimationClip[];      // clips that animate at least one joint of this skin
  /**
   * Product of the static (non-joint) ancestor transforms above the skeleton root, column-major.
   * Joint world = rootTransform * skeleton-local. Identity when the root has no transformed ancestors.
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
    if (node.matrix !== undefined) throw new Error(`joint node "${node.name ?? n}" uses a matrix; joints must use translation/rotation/scale`);
    const bindPose: Pose = {
      translation: (node.translation ?? [0, 0, 0]) as V3,
      rotation: (node.rotation ?? [0, 0, 0, 1]) as Q4,
      scale: (node.scale ?? [1, 1, 1]) as V3,
    };
    // Walk up the glTF tree to the nearest joint ancestor; -1 if none.
    let p = parentNode.get(n), parent = -1;
    while (p !== undefined) {
      const k = jointOf.get(p);
      if (k !== undefined) { parent = k; break; }
      p = parentNode.get(p);
    }
    return { name: node.name, parent, bindPose };
  });
  const skeleton: Skeleton = { nodes };

  // Static ancestors of each root joint (nodes above the skeleton root that are not joints).
  const ancestorsOf = (node: number): number[] => {
    const chain: number[] = [];
    let p = parentNode.get(node);
    while (p !== undefined) { chain.push(p); p = parentNode.get(p); }
    return chain;   // nearest first
  };
  const roots = joints.filter((n, k) => nodes[k]!.parent < 0);
  const rootChains = roots.map(n => ancestorsOf(n));
  const allAncestors = new Set(rootChains.flat());
  const sameChain = rootChains.every(c => c.length === rootChains[0]!.length && c.every((v, i) => v === rootChains[0]![i]));
  if (!sameChain) throw new Error("skeleton roots have different ancestor transforms; this is not supported yet");
  let rootTransform: Float32Array = new Float32Array(IDENTITY);
  // Multiply from the top ancestor down: world = top * ... * nearest.
  for (let i = (rootChains[0] ?? []).length - 1; i >= 0; i--) rootTransform = mulMat(rootTransform, nodeLocalMatrix(json.nodes[rootChains[0]![i]!]));

  const clips: AnimationClip[] = [];
  for (const anim of json.animations ?? []) {
    const tracks: AnimationTrack[] = [];
    let duration = 0;
    for (const ch of anim.channels ?? []) {
      if (allAncestors.has(ch.target?.node)) throw new Error("an animated node sits above the skeleton root; only static ancestors are supported");
      const joint = jointOf.get(ch.target?.node);
      if (joint === undefined) continue;                       // channel targets a non-joint node
      const path = ch.target.path as string;
      if (path === "weights") throw new Error("morph-target animation is not supported");
      if (path !== "translation" && path !== "rotation" && path !== "scale") continue;
      const sampler = anim.samplers[ch.sampler];
      if (sampler.interpolation === "CUBICSPLINE") throw new Error("CUBICSPLINE animation sampling is not supported");
      const times = readAccessor(sampler.input).data;
      const values = readAccessor(sampler.output).data;
      const expected = path === "rotation" ? 4 : 3;
      if (values.length !== times.length * expected) throw new Error(`animation "${anim.name ?? ""}" output size does not match its keyframes`);
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      tracks.push({
        node: joint,
        path: path as TrackPath,
        times: Float32Array.from(times),
        values: Float32Array.from(values),
        interpolation: sampler.interpolation === "STEP" ? "STEP" : "LINEAR",
      });
    }
    if (tracks.length) clips.push({ name: anim.name ?? `animation${clips.length}`, duration, tracks });
  }
  return { skeleton, clips, rootTransform };
}
