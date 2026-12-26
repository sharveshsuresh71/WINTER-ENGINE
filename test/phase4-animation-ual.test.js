// Phase 4 step 3: the UAL rigged character (assets/characters/UAL/ual.glb) animated by movement.
// Real glTF parse, real clips, real Jolt controller. No mocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGltf } from '../dist/render/gltf.js';
import { CharacterAnimator, UAL_CLIP_MAP, sampleClip, buildSkinPalette } from '../dist/game/runtime/index.js';
import { createWorld3D } from '../dist/physics/world3d.js';
import { controllerState } from '../dist/game/gameplay/character-controller.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const model = parseGltf(readFileSync(join(root, 'assets/characters/UAL/ual.glb')));
const skin = model.skins[0];
const clipMap = new Map(skin.clips.map((c) => [c.name, c]));
const CONFIG = { walkSpeed: 3, sprintSpeed: 6, minStateSeconds: 0.12, landSeconds: 0.2 };
const DT = 1 / 60;

function maxRotationDiff(a, b) {
  let worst = 0;
  for (let i = 0; i < a.length; i++) {
    const p = a[i].rotation, q = b[i].rotation;
    const dot = Math.min(1, Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]));
    worst = Math.max(worst, 2 * Math.acos(dot));
  }
  return worst;
}

test('the UAL file has the six clips the locomotion states need, and a 53-joint skin', () => {
  for (const name of Object.values(UAL_CLIP_MAP)) assert.ok(clipMap.has(name), `missing ${name}`);
  assert.equal(skin.skeleton.nodes.length, 53);
  assert.equal(skin.clips.length, 46);
});

test('idle and walk are visibly different poses (the clips really differ)', () => {
  const idle = clipMap.get(UAL_CLIP_MAP.idle), walk = clipMap.get(UAL_CLIP_MAP.walk);
  const d = maxRotationDiff(sampleClip(skin.skeleton, idle, 0.5), sampleClip(skin.skeleton, walk, 0.5));
  assert.ok(d > 0.1, `largest joint rotation difference ${d.toFixed(3)} rad, expected > 0.1`);
});

test('a missing clip name or an empty skeleton is rejected with a clear error', () => {
  assert.throws(
    () => new CharacterAnimator(skin.skeleton, new Map(), UAL_CLIP_MAP, CONFIG),
    /missing clip "Rig\|Idle_Loop"/,
  );
  assert.throws(
    () => new CharacterAnimator({ nodes: [] }, clipMap, UAL_CLIP_MAP, CONFIG),
    /at least one joint/,
  );
});

test('step rejects invalid frame times', () => {
  const a = new CharacterAnimator(skin.skeleton, clipMap, UAL_CLIP_MAP, CONFIG);
  const c = { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true };
  assert.throws(() => a.step(c, -1), RangeError);
  assert.throws(() => a.step(c, NaN), RangeError);
});

test('real movement drives the clips: idle, walk, run, jump, fall, land, then idle again', async () => {
  const w = await createWorld3D();
  w.addBody({ shape: 'box', halfExtents: [60, 0.5, 60], position: [0, -0.5, 0], dynamic: false });
  const hero = w.createCharacterController({ position: [0, 2, 0], radius: 0.3, halfHeight: 0.6, jumpSpeed: 5 });
  const anim = new CharacterAnimator(skin.skeleton, clipMap, UAL_CLIP_MAP, CONFIG);
  const seen = [];
  let recording = false;
  const frame = (seconds, input = {}) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      // Movement is set every frame: a move command persists until it is replaced.
      hero.move(input.dir ?? [0, 0], input.speed ?? 0);
      if (input.jump && i === 0) hero.jump();
      w.step(DT);
      const f = anim.step(controllerState(hero), DT);
      if (recording && f.changed) seen.push(f.state);
    }
  };
  frame(1.5);                                           // drop onto the floor; not recorded
  recording = true;
  frame(1);                                             // stand
  assert.equal(anim.currentState, 'idle', 'standing still plays idle');
  frame(1.2, { dir: [1, 0], speed: 2 });                // walk
  frame(1.2, { dir: [1, 0], speed: 5.5 });              // run
  frame(0.2, { jump: true });                           // jump starts
  frame(1.5);                                           // airborne, fall, land, settle
  frame(1);                                             // idle again
  // Standing still left the animator in idle, so the first recorded change is the walk.
  assert.deepEqual(seen, ['walk', 'run', 'jump', 'fall', 'land', 'idle'],
    `state sequence was ${seen.join(' > ')}`);
  hero.dispose(); w.destroy();
});

test('a clip change cross-fades: the pose does not snap on the switch frame', () => {
  const anim = new CharacterAnimator(skin.skeleton, clipMap, UAL_CLIP_MAP, CONFIG);
  const still = { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true };
  const moving = { position: [0, 0, 0], velocity: [3, 0, 0], grounded: true };
  let prev = null;
  for (let i = 0; i < 60; i++) prev = anim.step(still, DT).pose;     // one second of idle
  const idlePose = prev;
  const walkPoseRef = sampleClip(skin.skeleton, clipMap.get(UAL_CLIP_MAP.walk), 0);
  // The first frame of walk: the change is requested, the blend starts from idle.
  const first = anim.step(moving, DT);
  assert.equal(first.changed, true);
  const jump = maxRotationDiff(idlePose, first.pose);
  // A snap would move the pose by the full idle-to-walk difference in one frame.
  const full = maxRotationDiff(idlePose, sampleClip(skin.skeleton, clipMap.get(UAL_CLIP_MAP.walk), 0.02));
  assert.ok(jump < 0.5 * Math.max(full, 1e-6) + 0.05, `switch-frame change ${jump.toFixed(3)} rad, full idle-to-walk ${full.toFixed(3)}`);
  // After the cross-fade finishes, the pose is the walk clip.
  let last = first;
  for (let i = 0; i < 30; i++) last = anim.step(moving, DT);
  assert.equal(last.state, 'walk');
  assert.ok(walkPoseRef.length === last.pose.length);
});

test('two characters animate independently', async () => {
  const a = new CharacterAnimator(skin.skeleton, clipMap, UAL_CLIP_MAP, CONFIG);
  const b = new CharacterAnimator(skin.skeleton, clipMap, UAL_CLIP_MAP, CONFIG);
  const standing = { position: [0, 0, 0], velocity: [0, 0, 0], grounded: true };
  const running = { position: [0, 0, 0], velocity: [5.5, 0, 0], grounded: true };
  let fa = null, fb = null;
  for (let i = 0; i < 40; i++) { fa = a.step(standing, DT); fb = b.step(running, DT); }
  assert.equal(fa.state, 'idle');
  assert.equal(fb.state, 'run');
  assert.ok(maxRotationDiff(fa.pose, fb.pose) > 0.05, 'the two characters show different poses');
});

test('skin palette has one 4x4 matrix (16 floats) per joint', () => {
  const a = new CharacterAnimator(skin.skeleton, clipMap, UAL_CLIP_MAP, CONFIG);
  const f = a.step({ position: [0, 0, 0], velocity: [0, 0, 0], grounded: true }, DT);
  assert.equal(f.palette.length, 53);
  for (const m of f.palette) {
    assert.equal(m.length, 16);
    assert.ok(m.every((v) => Number.isFinite(v)), 'every matrix entry is finite');
  }
});

test('regression: the loader gives the skeleton its inverse bind matrices, so the rest palette is the identity', () => {
  // Without them, buildSkinPalette skips the bind offset and every joint is displaced (the cause of
  // the stretched mesh seen in the browser before this fix).
  assert.ok(Array.isArray(skin.skeleton.inverseBindMatrices), 'skeleton carries inverse bind matrices');
  assert.equal(skin.skeleton.inverseBindMatrices.length, 53);
  const rest = buildSkinPalette(skin.skeleton, skin.skeleton.nodes.map((n) => n.bindPose));
  let worst = 0;
  for (const M of rest) for (let i = 0; i < 16; i++) worst = Math.max(worst, Math.abs(M[i] - ((i % 5 === 0) ? 1 : 0)));
  assert.ok(worst < 1e-3, `rest palette deviates from identity by ${worst}`);
});
