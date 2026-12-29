import { quatConjugate, quatMultiply, quatNormalize, quatRotate } from "../runtime/ik.js";
const IDENTITY = [0, 0, 0, 1];
/** Lower-case bone name without common namespace prefixes ("mixamorig:Hips" -> "hips"). */
export function normalizeBoneName(name) {
    if (!name)
        return "";
    const trimmed = name.trim().toLowerCase();
    const sep = Math.max(trimmed.lastIndexOf(":"), trimmed.lastIndexOf("|"));
    return sep >= 0 ? trimmed.slice(sep + 1) : trimmed;
}
export function buildRetargetMap(source, target, opts = {}) {
    const sourceIndex = new Map();
    source.nodes.forEach((n, i) => {
        const key = normalizeBoneName(n.name);
        if (key && !sourceIndex.has(key))
            sourceIndex.set(key, i);
    });
    const aliases = opts.aliases ?? {};
    const targetToSource = [];
    const unmatchedTargets = [];
    target.nodes.forEach((node, i) => {
        let key = normalizeBoneName(node.name);
        if (aliases[key])
            key = normalizeBoneName(aliases[key]);
        const j = key ? sourceIndex.get(key) : undefined;
        targetToSource.push(j ?? null);
        if (j === undefined && node.parent < 0) {
            throw new Error(`cannot retarget: target root bone "${node.name ?? i}" has no matching source bone`);
        }
        if (j === undefined)
            unmatchedTargets.push(node.name ?? `#${i}`);
        else if (opts.requireAll === true) { /* matched */ }
    });
    if (opts.requireAll) {
        const missing = target.nodes.filter((_, i) => targetToSource[i] === null).map((n, k) => n.name ?? `#${k}`);
        if (missing.length)
            throw new Error(`cannot retarget: no source bone for ${missing.join(", ")}`);
    }
    if (!targetToSource.some((j) => j !== null))
        throw new Error("cannot retarget: the skeletons share no bone names");
    return { targetToSource, unmatchedTargets };
}
/** Local rotations of every node in world space. Parents need not come before children. */
function worldRotations(skeleton, local) {
    const nodes = skeleton.nodes;
    const out = new Array(nodes.length);
    const visiting = new Set();
    const visit = (i) => {
        const done = out[i];
        if (done)
            return done;
        if (visiting.has(i))
            throw new Error(`skeleton has a cycle at node ${i}`);
        visiting.add(i);
        const parent = nodes[i].parent;
        const rot = parent >= 0 ? quatNormalize(quatMultiply(visit(parent), local[i] ?? IDENTITY)) : quatNormalize(local[i] ?? IDENTITY);
        visiting.delete(i);
        out[i] = rot;
        return rot;
    };
    for (let i = 0; i < nodes.length; i++)
        visit(i);
    return out;
}
function worldPositions(skeleton, worlds) {
    const nodes = skeleton.nodes;
    const out = new Array(nodes.length);
    const visit = (i) => {
        const done = out[i];
        if (done)
            return done;
        const node = nodes[i];
        const local = node.bindPose.translation;
        const pos = node.parent >= 0
            ? (() => { const p = visit(node.parent); const r = quatRotate(worlds[node.parent], local); return [p[0] + r[0], p[1] + r[1], p[2] + r[2]]; })()
            : [...local];
        out[i] = pos;
        return pos;
    };
    for (let i = 0; i < nodes.length; i++)
        visit(i);
    return out;
}
function bindHeight(skeleton, bindWorldRot) {
    const points = worldPositions(skeleton, bindWorldRot);
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
        lo = Math.min(lo, p[1]);
        hi = Math.max(hi, p[1]);
    }
    const h = hi - lo;
    return Number.isFinite(h) && h > 1e-6 ? h : 1;
}
/**
 * Retargets `sourcePose` (local transforms for source.nodes) onto the target skeleton.
 * - World rotation delta of each mapped source bone (pose * inverse(bind)) is applied to the target bind pose.
 * - Root translation moves by the source delta times the height ratio.
 * - Other joints keep the target's bind translation and scale, so limb lengths do not stretch.
 * Unmapped target bones keep their bind pose (and still follow their parent's rotation).
 */
export function retargetPose(source, sourcePose, target, map, opts = {}) {
    if (sourcePose.length < source.nodes.length)
        throw new Error("source pose has fewer entries than source bones");
    if (map.targetToSource.length !== target.nodes.length)
        throw new Error("retarget map does not match the target skeleton");
    const srcBindLocal = source.nodes.map((n) => n.bindPose.rotation);
    const srcPoseLocal = source.nodes.map((_, i) => sourcePose[i].rotation);
    const srcBindWorld = worldRotations(source, srcBindLocal);
    const srcPoseWorld = worldRotations(source, srcPoseLocal);
    const tgtBindLocal = target.nodes.map((n) => n.bindPose.rotation);
    const tgtBindWorld = worldRotations(target, tgtBindLocal);
    const srcHeight = bindHeight(source, srcBindWorld);
    const tgtHeight = bindHeight(target, tgtBindWorld);
    const scale = opts.scale ?? tgtHeight / srcHeight;
    if (!Number.isFinite(scale) || scale <= 0)
        throw new RangeError("retarget scale must be a positive finite number");
    const nonRoot = opts.nonRootTranslationScale ?? 0;
    // Target world rotations first (memoised: parents need not come before children). An unmapped
    // bone keeps its local bind rotation and so follows its parent's retargeted motion.
    const tgtPoseWorld = new Array(target.nodes.length);
    const worldOf = (i) => {
        const done = tgtPoseWorld[i];
        if (done)
            return done;
        const node = target.nodes[i];
        const parentWorld = node.parent >= 0 ? worldOf(node.parent) : IDENTITY;
        const j = map.targetToSource[i];
        let world;
        if (j === null || j === undefined) {
            world = quatNormalize(quatMultiply(parentWorld, tgtBindLocal[i]));
        }
        else {
            if (j < 0 || j >= source.nodes.length)
                throw new RangeError(`retarget map points at missing source bone ${j}`);
            const delta = quatMultiply(srcPoseWorld[j], quatConjugate(srcBindWorld[j]));
            world = quatNormalize(quatMultiply(delta, tgtBindWorld[i]));
        }
        tgtPoseWorld[i] = world;
        return world;
    };
    for (let i = 0; i < target.nodes.length; i++)
        worldOf(i);
    const pose = target.nodes.map((node, i) => {
        const j = map.targetToSource[i];
        const bind = node.bindPose;
        const parentWorld = node.parent >= 0 ? tgtPoseWorld[node.parent] : IDENTITY;
        const rotation = quatNormalize(quatMultiply(quatConjugate(parentWorld), tgtPoseWorld[i]));
        let translation = [...bind.translation];
        if (j !== null && j !== undefined) {
            const srcBindT = source.nodes[j].bindPose.translation;
            const srcPoseT = sourcePose[j].translation;
            const k = node.parent < 0 ? scale : nonRoot;
            translation = [
                bind.translation[0] + (srcPoseT[0] - srcBindT[0]) * k,
                bind.translation[1] + (srcPoseT[1] - srcBindT[1]) * k,
                bind.translation[2] + (srcPoseT[2] - srcBindT[2]) * k,
            ];
        }
        return { translation, rotation, scale: [...bind.scale] };
    });
    return { pose, transform: { scale, sourceHeight: srcHeight, targetHeight: tgtHeight } };
}
/** Convenience: build the map and retarget in one call. */
export function retargetPoseByName(source, sourcePose, target, opts = {}) {
    const map = buildRetargetMap(source, target, { requireAll: opts.requireAll, aliases: opts.aliases });
    const { pose, transform } = retargetPose(source, sourcePose, target, map, { scale: opts.scale, nonRootTranslationScale: opts.nonRootTranslationScale });
    return { pose, transform, map };
}
