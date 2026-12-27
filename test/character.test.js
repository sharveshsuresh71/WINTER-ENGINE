// Character animation on the Khronos CesiumMan sample (CC-BY 4.0): glTF skin -> Ozz -> skin palette.
// These are Node tests. Browser evidence for the rendered character is in character.browser.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGltf } from "../dist/render/gltf.js";
import { OzzRuntime, OzzAnimator, OzzError, CharacterPlayer, MAX_SKIN_JOINTS, checkSkinIndices, matchJointOrder, referencePose, jointWorldMatrices } from "../dist/game/ozz/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "assets/characters/CesiumMan");

async function loadAll() {
  const model = parseGltf(new Uint8Array(await readFile(join(assets, "CesiumMan.glb"))));
  const skin = model.skins[0];
  const rt = await OzzRuntime.create(await readFile(join(root, "assets/wasm/ozz.wasm")));
  const skel = rt.loadSkeleton(new Uint8Array(await readFile(join(assets, "skeleton.ozz"))));
  const clip = rt.loadAnimation(new Uint8Array(await readFile(join(assets, "clip_animation_0.ozz"))));
  const ozzModel0 = rt.createSampler(skel, clip).sample(0);
  const ozzToSkin = matchJointOrder(referencePose(skin.skeleton, skin.clips[0], 0), ozzModel0);
  const animator = new OzzAnimator(rt, skel, clip, { inverseBind: [...Array(skin.joints.length)].map((_, k) => skin.inverseBindMatrices.subarray(k * 16, k * 16 + 16)), ozzToSkin, rootTransform: skin.rootTransform });
  return { model, skin, rt, skel, clip, animator, ozzToSkin };
}

test("the static ancestors above the skeleton root are read (CesiumMan's Z_UP and Armature matrices)", async () => {
  const { skin } = await loadAll();
  // Without them the root joint sits flat; the transform must be a real rotation, not identity.
  const r = skin.rootTransform;
  assert.ok(Math.abs(r[5] - 1) > 0.5 || Math.abs(r[0] - 1) > 0.5 || Math.abs(r[10] - 1) > 0.5 || Math.abs(r[1]) > 0.5 || Math.abs(r[4]) > 0.5, "root transform is not identity");
});

test("bind pose: the rest chain times the inverse bind matrices is identity (IBM matches the skeleton chain)", async () => {
  const { skin } = await loadAll();
  // Inverse bind matrices are the inverse of the joint chain alone. Static ancestors above the root
  // are applied once, in the palette (see the next test), not inside this product.
  const world = jointWorldMatrices(skin.skeleton, skin.skeleton.nodes.map(n => n.bindPose));
  for (let k = 0; k < skin.joints.length; k++) {
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let q = 0; q < 4; q++) s += world[k][q * 4 + r] * skin.inverseBindMatrices[k * 16 + c * 4 + q];
      assert.ok(Math.abs(s - (c === r ? 1 : 0)) < 1e-4, `joint ${k} entry (${r},${c}) = ${s}`);
    }
  }
});

test("joint hierarchy: one root, every parent is a valid joint, and the tree has no cycle", async () => {
  const { skin } = await loadAll();
  const nodes = skin.skeleton.nodes;
  assert.equal(nodes.length, 19);
  assert.equal(nodes.filter(n => n.parent < 0).length, 1, "one root joint");
  for (const n of nodes) assert.ok(n.parent < nodes.length && n.parent !== nodes.indexOf(n));
  for (let i = 0; i < nodes.length; i++) {
    let p = i, steps = 0;
    while (nodes[p].parent >= 0) { p = nodes[p].parent; if (++steps > nodes.length) assert.fail("cycle"); }
  }
});

test("Ozz joints match glTF joints one-to-one by pose, and the order really differs", async () => {
  const { skin, ozzToSkin } = await loadAll();
  assert.equal(new Set(ozzToSkin).size, 19, "every glTF joint is used exactly once");
  assert.ok(ozzToSkin.some((k, j) => k !== j), "Ozz order differs from glTF order, so the mapping is needed");
});

test("GPU palette: Ozz samples through the joint map match the glTF reference at many times", async () => {
  const { skin, animator, clip } = await loadAll();
  const out = new Float32Array(19 * 16);
  for (const t of [0, 0.25, 0.5, 1.0, 1.37, 1.9, 2.0, 3.1]) {
    animator.paletteInto(t, out);
    const ref = referencePose(skin.skeleton, skin.clips[0], t, skin.rootTransform);
    for (let k = 0; k < 19; k++) {
      const ibm = skin.inverseBindMatrices.subarray(k * 16, k * 16 + 16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let q = 0; q < 4; q++) s += ref[k][q * 4 + r] * ibm[c * 4 + q];
        assert.ok(Math.abs(out[k * 16 + c * 4 + r] - s) < 2e-3, `t=${t} joint ${k} entry (${r},${c}): ${out[k * 16 + c * 4 + r]} vs ${s}`);
      }
    }
  }
});

test("the pose changes over the clip (the animation really moves joints)", async () => {
  const { animator } = await loadAll();
  const a = new Float32Array(19 * 16), b = new Float32Array(19 * 16);
  animator.paletteInto(0.2, a); animator.paletteInto(1.2, b);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
  assert.ok(diff > 1, `pose difference ${diff}`);
});

test("playback: play advances time, pause holds it, resume continues, stop returns to the start", async () => {
  const { animator } = await loadAll();
  const p = new CharacterPlayer(animator);
  p.update(0.5); assert.equal(p.time, 0, "not playing yet");
  p.play(); p.update(0.5); assert.ok(Math.abs(p.time - 0.5) < 1e-9);
  p.pause(); p.update(0.5); assert.ok(Math.abs(p.time - 0.5) < 1e-9, "paused clock holds");
  p.play(); p.update(0.25); assert.ok(Math.abs(p.time - 0.75) < 1e-9, "resume continues");
  p.stop(); assert.equal(p.time, 0); assert.equal(p.playing, false);
  p.dispose();
});

test("playback: looping wraps at the clip end; no-loop stops at the end", async () => {
  const { animator } = await loadAll();
  const p = new CharacterPlayer(animator);
  p.play(); p.update(2.5);
  assert.ok(Math.abs(p.time - 0.5) < 1e-9, `loop wraps to 0.5, got ${p.time}`);
  p.loop = false; p.seek(1.9); p.update(0.5);
  assert.equal(p.time, p.duration, "no-loop clamps at the end");
  assert.equal(p.playing, false, "no-loop stops at the end");
  p.dispose();
});

test("playback: speed scales the clock and negative speed plays backwards", async () => {
  const { animator } = await loadAll();
  const p = new CharacterPlayer(animator);
  p.speed = 2; p.play(); p.update(0.5);
  assert.ok(Math.abs(p.time - 1.0) < 1e-9);
  p.speed = -1; p.update(0.25);
  assert.ok(Math.abs(p.time - 0.75) < 1e-9);
  p.dispose();
});

test("playback rejects invalid times instead of producing a bad pose", async () => {
  const { animator } = await loadAll();
  const p = new CharacterPlayer(animator);
  assert.throws(() => p.seek(NaN), RangeError);
  assert.throws(() => p.update(-1), RangeError);
  assert.throws(() => p.update(Infinity), RangeError);
  p.dispose();
});

test("unsupported skeleton size is rejected, not truncated", () => {
  const fake = { skeleton: { jointCount: MAX_SKIN_JOINTS + 1 }, skinJointCount: MAX_SKIN_JOINTS + 1, clip: { duration: 1 }, paletteInto() {}, dispose() {} };
  assert.throws(() => new CharacterPlayer(fake), new RegExp(`supports ${MAX_SKIN_JOINTS}`));
});

test("joint indices outside the skin are rejected, not clamped", () => {
  assert.throws(() => checkSkinIndices(Uint16Array.from([0, 0, 0, 19]), Float32Array.from([1, 0, 0, 0]), 19), /outside the 19 joints/);
  assert.throws(() => checkSkinIndices(Uint16Array.from([0, 0, 0, 0]), Float32Array.from([-1, 0, 0, 0]), 19), /non-negative/);
  checkSkinIndices(Uint16Array.from([0, 18, 0, 0]), Float32Array.from([0.5, 0.5, 0, 0]), 19);
});

test("the CesiumMan mesh's skin indices are all valid for its 19 joints", async () => {
  const { model } = await loadAll();
  for (const prim of model.primitives) {
    if (prim.skin === undefined) continue;
    checkSkinIndices(prim.mesh.joints, prim.mesh.weights, model.skins[prim.skin].joints.length);
  }
});

test("two characters animate independently", async () => {
  const a = await loadAll(), b = await loadAll();
  const pa = new CharacterPlayer(a.animator), pb = new CharacterPlayer(b.animator);
  pa.play(); pb.play();
  pa.update(0.4); pb.update(0.9);
  assert.ok(Math.abs(pa.time - 0.4) < 1e-9 && Math.abs(pb.time - 0.9) < 1e-9, "each keeps its own clock");
  assert.notEqual(pa.palette, pb.palette, "separate palettes");
  pa.dispose(); pb.dispose();
});

test("cleanup: after dispose a character cannot be sampled, and disposing twice is safe", async () => {
  const { animator } = await loadAll();
  const p = new CharacterPlayer(animator);
  p.dispose();
  assert.throws(() => animator.paletteInto(0, p.palette), OzzError);
  p.dispose();
});
