// Play-mode skinned character (PlayAnimation) on the real CesiumMan assets: real ozz.wasm, real
// .ozz archives and the real glTF skin from CesiumMan.glb. No mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGltf } from "../dist/render/gltf.js";
import { OzzRuntime, PlayAnimation, OzzError, MAX_SKIN_JOINTS, referencePose } from "../dist/game/ozz/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "assets/characters/CesiumMan");
const JOINTS = 19;

async function fixture() {
  const model = parseGltf(new Uint8Array(await readFile(join(assets, "CesiumMan.glb"))));
  const skinIndex = model.primitives.find((p) => p.skin !== undefined).skin;
  const skin = model.skins[skinIndex];
  const runtime = await OzzRuntime.create(await readFile(join(root, "assets/wasm/ozz.wasm")));
  const skeletonBytes = new Uint8Array(await readFile(join(assets, "skeleton.ozz")));
  const clipBytes = new Uint8Array(await readFile(join(assets, "clip_animation_0.ozz")));
  const primitives = model.primitives.filter((p) => p.skin === skinIndex).map((p) => ({ joints: p.mesh.joints, weights: p.mesh.weights }));
  return { model, skin, runtime, skeletonBytes, clipBytes, primitives };
}

test("PlayAnimation builds a palette with one matrix per skin joint, from the real Ozz clip", async () => {
  const f = await fixture();
  const anim = PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, f.skin, f.primitives);
  assert.equal(anim.jointCount, JOINTS);
  assert.equal(anim.palette.length, JOINTS * 16);
  assert.ok(anim.palette.every((v) => Number.isFinite(v)), "palette holds finite numbers");
  anim.dispose();
});

test("the palette follows the animation clock and matches the glTF reference pose", async () => {
  const f = await fixture();
  const anim = PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, f.skin, f.primitives);
  for (const t of [0.3, 1.1, 1.9]) {
    const palette = anim.player.animator.palette(t);
    const ref = referencePose(f.skin.skeleton, f.skin.clips[0], t, f.skin.rootTransform);
    for (let k = 0; k < JOINTS; k++) {
      const ibm = f.skin.inverseBindMatrices.subarray(k * 16, k * 16 + 16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let q = 0; q < 4; q++) s += ref[k][q * 4 + r] * ibm[c * 4 + q];
        assert.ok(Math.abs(palette[k][c * 4 + r] - s) < 2e-3, `t=${t} joint ${k} (${r},${c})`);
      }
    }
  }
  anim.dispose();
});

test("update() advances the clock and changes the palette the renderer will draw", async () => {
  const f = await fixture();
  const anim = PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, f.skin, f.primitives);
  anim.player.play();
  const before = anim.palette.slice();
  const after = anim.update(0.5);
  assert.ok(Math.abs(anim.player.time - 0.5) < 1e-9, "clock advanced by dt");
  assert.equal(after, anim.palette, "update returns the live palette");
  let diff = 0;
  for (let i = 0; i < before.length; i++) diff += Math.abs(before[i] - after[i]);
  assert.ok(diff > 0.5, `palette changed (diff ${diff})`);
  anim.dispose();
});

test("a skin with more joints than the Ozz skeleton is rejected before any sampling", async () => {
  const f = await fixture();
  const more = { ...f.skin, joints: [...f.skin.joints, f.skin.joints[0]] };
  assert.throws(() => PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, more, f.primitives), /Ozz skeleton has 19 joints; the glTF skin has 20/);
});

test("an Ozz skeleton with extra ancestor joints is accepted, and a skin index past the skin is still refused", async () => {
  // The Ozz skeleton has 19 joints. A skin with one joint fewer is valid for the count check (the extra Ozz
  // joint is an ancestor outside the skin), but a primitive that still refers to the missing joint is refused.
  const f = await fixture();
  const fewer = { ...f.skin, joints: f.skin.joints.slice(0, JOINTS - 1) };
  assert.throws(() => PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, fewer, f.primitives), /outside the 18 joints of the skin/);
});

test("a skin over the renderer's joint limit is rejected", async () => {
  const f = await fixture();
  const big = { ...f.skin, joints: Array.from({ length: MAX_SKIN_JOINTS + 1 }, (_, i) => i) };
  assert.throws(() => PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, big, f.primitives), RangeError);
});

test("an out-of-range skin index in a skinned primitive is rejected, not clamped", async () => {
  const f = await fixture();
  const bad = [{ joints: Uint16Array.from([0, 0, 0, JOINTS]), weights: Float32Array.from([1, 0, 0, 0]) }];
  assert.throws(() => PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, f.skin, bad), /outside the 19 joints/);
});

test("archives of the wrong kind are rejected: a clip passed as a skeleton", async () => {
  const f = await fixture();
  assert.throws(() => PlayAnimation.create(f.runtime, f.clipBytes, f.clipBytes, f.skin, f.primitives), OzzError);
});

test("dispose frees the Ozz handles and is safe to call twice", async () => {
  const f = await fixture();
  const anim = PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, f.skin, f.primitives);
  anim.dispose();
  anim.dispose();
  // Creating again after disposing works, so the runtime is not left in a broken state.
  const again = PlayAnimation.create(f.runtime, f.skeletonBytes, f.clipBytes, f.skin, f.primitives);
  assert.equal(again.jointCount, JOINTS);
  again.dispose();
});
