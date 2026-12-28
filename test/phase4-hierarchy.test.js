// Phase 4: skeleton hierarchy edge cases, read through the real skeleton reader.
// The glTF JSON below is hand-built input data (no engine mocks). Accessors return identity inverse-bind matrices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSkinSkeleton } from '../dist/render/gltf-animation.js';

const IDENTITY = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const readAccessor = () => ({ data: new Float32Array(IDENTITY), count: 1, components: 16 });

function skinJson({ nodes, joints, animations = [] }) {
  return { nodes, skins: [{ joints, inverseBindMatrices: 0 }], animations };
}

test('multi-root skeleton with the same ancestor chain loads, with both roots recorded', () => {
  // RootNode(0) -> Rig(1) -> { hips(2), other(3) }: two roots under one shared static chain.
  const json = skinJson({
    nodes: [
      { name: 'RootNode', children: [1] },
      { name: 'Rig', children: [2, 3] },
      { name: 'hips' },
      { name: 'other' },
    ],
    joints: [2, 3],
  });
  const sk = readSkinSkeleton(json, 0, readAccessor);
  assert.equal(sk.skeleton.nodes.length, 2);
  assert.deepEqual(sk.skeleton.nodes.map(n => n.parent), [-1, -1]);
});

test('mixed-depth roots with different ancestor chains are rejected with a clear error', () => {
  // hipsRoot sits under RootNode -> Rig; sideRoot sits only under RootNode. Different chains.
  const json = skinJson({
    nodes: [
      { name: 'RootNode', children: [1, 3] },
      { name: 'Rig', children: [2] },
      { name: 'hips' },
      { name: 'side' },
    ],
    joints: [2, 3],
  });
  assert.throws(() => readSkinSkeleton(json, 0, readAccessor),
    /skeleton roots have different ancestor transforms/);
});

test('a joint whose parent is a joint is linked to that parent, not treated as a root', () => {
  const json = skinJson({
    nodes: [
      { name: 'RootNode', children: [1] },
      { name: 'Rig', children: [2] },
      { name: 'hips', children: [3] },
      { name: 'spine' },
    ],
    joints: [2, 3],
  });
  const sk = readSkinSkeleton(json, 0, readAccessor);
  assert.deepEqual(sk.skeleton.nodes.map(n => n.parent), [-1, 0]);
});

test('a joint that uses a matrix instead of translation/rotation/scale is accepted (glTF allows it)', () => {
  // glTF nodes may carry a matrix. The loader decomposes it, so the joint loads with its parent intact.
  const json = skinJson({
    nodes: [{ name: 'RootNode', children: [1] }, { name: 'hips', matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] }],
    joints: [1],
  });
  const sk = readSkinSkeleton(json, 0, readAccessor);
  // Only the listed joints form the skeleton; RootNode is not a joint, so the joint has no joint parent.
  assert.equal(sk.skeleton.nodes.length, 1);
  assert.equal(sk.skeleton.nodes[0].parent, -1);
});

test('a joint listed before its parent is read, then rejected when the palette is built', async () => {
  const { buildSkinPalette } = await import('../dist/game/runtime/index.js');
  const json = skinJson({
    nodes: [
      { name: 'RootNode', children: [1] },
      { name: 'Rig', children: [2] },
      { name: 'hips', children: [3] },
      { name: 'spine' },
    ],
    joints: [3, 2],        // spine (child) listed before hips (its parent)
  });
  const sk = readSkinSkeleton(json, 0, readAccessor);
  assert.deepEqual(sk.skeleton.nodes.map(n => n.parent), [1, -1]);
  assert.throws(() => buildSkinPalette(sk.skeleton, sk.skeleton.nodes.map(n => n.bindPose)),
    /parent-before-child/);
});

test('a skin with no animations loads with zero clips and a valid skeleton', () => {
  const json = { nodes: [{ name: 'RootNode', children: [1] }, { name: 'hips' }], skins: [{ joints: [1], inverseBindMatrices: 0 }] };
  const sk = readSkinSkeleton(json, 0, readAccessor);
  assert.equal(sk.skeleton.nodes.length, 1);
  assert.deepEqual(sk.clips, []);
});
