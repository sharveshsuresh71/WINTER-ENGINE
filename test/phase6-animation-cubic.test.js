import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identityPose, sampleClip } from '../dist/game/runtime/animation.js';

test('glTF CUBICSPLINE translation samples Hermite tangents and clamps non-looping clips', () => {
  const skeleton = { nodes: [{ parent: -1, bindPose: identityPose() }] };
  // glTF output order per key is [in tangent, value, out tangent].
  const clip = { name: 'cubic', duration: 1, loop: false, tracks: [{
    node: 0, path: 'translation', interpolation: 'CUBICSPLINE',
    times: new Float32Array([0, 1]),
    values: new Float32Array([
      0,0,0, 0,0,0, 2,0,0,
      0,0,0, 1,0,0, 0,0,0,
    ]),
  }] };
  const middle = sampleClip(skeleton, clip, 0.5)[0];
  assert.ok(Math.abs(middle.translation[0] - 0.75) < 1e-6);
  assert.equal(sampleClip(skeleton, clip, 5)[0].translation[0], 1);
});

test('glTF CUBICSPLINE quaternion samples remain normalized', () => {
  const skeleton = { nodes: [{ parent: -1, bindPose: identityPose() }] };
  const clip = { name: 'rotation', duration: 1, tracks: [{
    node: 0, path: 'rotation', interpolation: 'CUBICSPLINE', times: new Float32Array([0,1]),
    values: new Float32Array([0,0,0,0, 0,0,0,1, 0,0,0,0, 0,0,0,0, 0,0.7071068,0,0.7071068, 0,0,0,0]),
  }] };
  const q = sampleClip(skeleton, clip, 0.5)[0].rotation;
  assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-5);
});

import { readSkinSkeleton } from '../dist/render/gltf-animation.js';

test('glTF importer preserves CUBICSPLINE sampler interpolation', () => {
  const accessors = [
    { data: new Float32Array([0, 1]), count: 2, components: 1 },
    { data: new Float32Array([0,0,0, 0,0,0, 2,0,0, 0,0,0, 1,0,0, 0,0,0]), count: 6, components: 3 },
  ];
  const json = {
    skins: [{ joints: [0] }],
    nodes: [{ name: 'Root' }],
    animations: [{ name: 'CubicMove', samplers: [{ input: 0, output: 1, interpolation: 'CUBICSPLINE' }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }],
  };
  const skin = readSkinSkeleton(json, 0, (i) => accessors[i]);
  assert.equal(skin.clips[0].tracks[0].interpolation, 'CUBICSPLINE');
  assert.equal(skin.clips[0].duration, 1);
});
