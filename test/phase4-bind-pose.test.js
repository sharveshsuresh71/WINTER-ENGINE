// Phase 4: the skinning palette at the bind (rest) pose must be the identity for every joint.
// Real glTF parse of the unmodified UAL asset. No mocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGltf } from '../dist/render/gltf.js';
import { buildSkinPalette } from '../dist/game/runtime/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const model = parseGltf(readFileSync(join(root, 'assets/characters/UAL/ual.glb')));
const skeleton = model.skins[0].skeleton;
const TOL = 1e-4;

function identityDeviation(m) {
  let worst = 0;
  for (let c = 0; c < 16; c++) {
    const expected = c % 5 === 0 ? 1 : 0; // column-major identity: diagonal entries 0, 5, 10, 15
    worst = Math.max(worst, Math.abs(m[c] - expected));
  }
  return worst;
}

test('the bind-pose palette has one matrix per joint', () => {
  const bind = skeleton.nodes.map((n) => n.bindPose);
  const palette = buildSkinPalette(skeleton, bind);
  assert.equal(palette.length, 53);
  for (const m of palette) assert.equal(m.length, 16);
});

test('every joint palette matrix is the identity at the bind pose', () => {
  const bind = skeleton.nodes.map((n) => n.bindPose);
  const palette = buildSkinPalette(skeleton, bind);
  const worst = Math.max(...palette.map(identityDeviation));
  assert.ok(worst < TOL, `largest deviation from identity ${worst}`);
});
