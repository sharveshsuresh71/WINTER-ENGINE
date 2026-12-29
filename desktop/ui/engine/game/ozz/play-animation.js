import { OzzAnimator } from "./animator.js";
import { checkJointOrder, matchJointOrderByName, matchJointOrderOverTime, referencePose } from "./joint-map.js";
import { readSkeletonArchive } from "./skeleton-archive.js";
// Fractions of the clip at which joints are compared. Not 0 or 1: a loop starts and ends in the same pose.
const MATCH_TIMES = [0.1, 0.3, 0.5, 0.7, 0.9];
import { CharacterPlayer, MAX_SKIN_JOINTS, checkSkinIndices } from "./playback.js";
export class PlayAnimation {
    constructor(player, skeleton, clip) {
        this.player = player;
        this.skeletonHandle = skeleton;
        this.clipHandle = clip;
    }
    /**
     * Builds the character from Ozz archives. `primitives` are the skinned primitives that will be
     * drawn with this palette; their joint indices are checked against the skin.
     */
    static create(runtime, skeletonBytes, clipBytes, skin, primitives = [], referenceClip = skin.clips[0]) {
        const skeleton = runtime.loadSkeleton(skeletonBytes);
        let clip = null;
        try {
            clip = runtime.loadAnimation(clipBytes);
            // The Ozz skeleton may hold extra ancestor joints, never fewer than the skin.
            if (skeleton.jointCount < skin.joints.length) {
                throw new RangeError(`Ozz skeleton has ${skeleton.jointCount} joints; the glTF skin has ${skin.joints.length}`);
            }
            if (skin.joints.length > MAX_SKIN_JOINTS) {
                throw new RangeError(`the skin has ${skin.joints.length} joints; the renderer supports ${MAX_SKIN_JOINTS}`);
            }
            if (skin.clips.length === 0)
                throw new RangeError("the glTF skin has no animation clip to match joints against");
            // Match Ozz joints to glTF skin joints over several poses of the played clip. The reference clip must be
            // the same animation as the Ozz clip: the poses are compared, not the names. Ozz poses are relative to
            // the skeleton root, so the match ignores the static rootTransform.
            if (!referenceClip)
                throw new RangeError("no reference clip to match joints against");
            const ozzFirst = runtime.createSampler(skeleton, clip);
            let ozzToSkin;
            try {
                const duration = clip.duration;
                const times = MATCH_TIMES.map((f) => f * duration);
                const skinSamples = times.map((t) => referencePose(skin.skeleton, referenceClip, t));
                const ozzSamples = times.map((t) => {
                    const flat = ozzFirst.sample(t);
                    const perJoint = [];
                    for (let j = 0; j < skeleton.jointCount; j++)
                        perJoint.push(Float32Array.from(flat.subarray(j * 16, j * 16 + 16)));
                    return perJoint;
                });
                // Names come from the archive when both sides have usable ones; the pose match is the fallback.
                // Either way the mapping is then checked against the data (poses and parents).
                const archive = (() => { try {
                    return readSkeletonArchive(skeletonBytes);
                }
                catch {
                    return null;
                } })();
                const byName = archive ? matchJointOrderByName(skin.skeleton.nodes.map((n) => n.name), archive.names) : null;
                ozzToSkin = byName ?? matchJointOrderOverTime(skinSamples, ozzSamples);
                if (archive) {
                    checkJointOrder(ozzToSkin, skinSamples, ozzSamples, skin.skeleton.nodes.map((n) => n.parent), archive.parents);
                }
            }
            finally {
                ozzFirst.dispose();
            }
            for (const p of primitives)
                checkSkinIndices(p.joints, p.weights, skin.joints.length);
            const animator = new OzzAnimator(runtime, skeleton, clip, {
                inverseBind: Array.from({ length: skin.joints.length }, (_, k) => skin.inverseBindMatrices.subarray(k * 16, k * 16 + 16)),
                ozzToSkin,
                rootTransform: skin.rootTransform,
            });
            const player = new CharacterPlayer(animator);
            return new PlayAnimation(player, skeleton, clip);
        }
        catch (err) {
            clip?.dispose();
            skeleton.dispose();
            throw err;
        }
    }
    /** Advances the character clock by `dt` seconds and returns the skin palette (skin order, flat). */
    update(dt) {
        return this.player.update(dt);
    }
    /** Current flat palette without advancing time. */
    get palette() { return this.player.palette; }
    /** Skin joints: the palette has one matrix per skin joint. */
    get jointCount() { return this.player.animator.skinJointCount; }
    /** Frees the Ozz sampler, skeleton and clip. Safe to call more than once. */
    dispose() {
        if (this.skeletonHandle === null)
            return;
        this.player.dispose();
        this.clipHandle?.dispose();
        this.skeletonHandle.dispose();
        this.clipHandle = null;
        this.skeletonHandle = null;
    }
}
