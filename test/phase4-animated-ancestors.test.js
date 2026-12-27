// Phase 4: an animated node above the skeleton root moves every joint below it.
// Synthetic glTF input (hand-built JSON and accessors, no engine mocks). Inverse bind matrices are identity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSkinSkeleton } from '../dist/render/gltf-animation.js';
import { sampleClip, buildSkinPalette } from '../dist/game/runtime/index.js';

const IDENTITY = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

// accessors: 0 = keyframe times [0, 1]; 1 = RootNode translation values (0,0,0) at t=0, (0,2,0) at t=1; 2 = identity matrices
const accessors = [
  { data: new Float32Array([0, 1]), count: 2, components: 1 },
  { data: new Float32Array([0,0,0, 0,2,0]), count: 2, components: 3 },
  { data: new Float32Array(IDENTITY), count: 1, components: 16 },
];
const readAccessor = (i) => accessors[i];

function gltf({ animated }) {
  return {
    nodes: [
      { name: 'RootNode', children: [1] },
      { name: 'Rig', children: [2] },
      { name: 'hips' },
    ],
    skins: [{ joints: [2], inverseBindMatrices: 2 }],
    animations: animated ? [{
      name: 'rise',
      channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }],
    }] : [],
  };
}

test('an animated ancestor is accepted and recorded as an ancestor track', () => {
  const sk = readSkinSkeleton(gltf({ animated: true }), 0, readAccessor);
  assert.equal(sk.skeleton.rootChain.length, 2, 'RootNode and Rig are in the chain');
  assert.equal(sk.clips.length, 1);
  const track = sk.clips[0].tracks[0];
  assert.equal(track.ancestor, true);
  assert.equal(track.node, 0, 'RootNode is chain index 0 (top)');
});

test('the animated ancestor moves the joint palette over time', () => {
  const sk = readSkinSkeleton(gltf({ animated: true }), 0, readAccessor);
  const skel = sk.skeleton;
  const clip = sk.clips[0];
  // Time 0: RootNode at the origin, so the joint palette translation is zero.
  const p0 = buildSkinPalette(skel, sampleClip(skel, clip, 0))[0];
  assert.deepEqual([p0[12], p0[13], p0[14]].map(v => Math.round(v * 1e6) / 1e6), [0, 0, 0]);
  // Time 0.5: RootNode is halfway up (y = 1), the joint follows it.
  const p1 = buildSkinPalette(skel, sampleClip(skel, clip, 0.5))[0];
  assert.ok(Math.abs(p1[13] - 1) < 1e-5, `joint y ${p1[13]} should be 1 at t=0.5`);
  assert.ok(Math.abs(p1[12]) < 1e-6 && Math.abs(p1[14]) < 1e-6);
});

test('a static ancestor does not produce an ancestor track', () => {
  const sk = readSkinSkeleton(gltf({ animated: false }), 0, readAccessor);
  assert.equal(sk.clips.length, 0);
  assert.equal(sk.skeleton.rootChain.length, 2);
});
