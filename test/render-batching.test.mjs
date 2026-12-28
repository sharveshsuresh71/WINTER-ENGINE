import test from 'node:test';
import assert from 'node:assert/strict';
import { InstanceCuller } from '../dist/game/runtime/render-batching.js';

test('instance culler removes off-frustum items and groups visible instances by LOD', () => {
  const planes = [
    { n:[1,0,0], d:10 }, { n:[-1,0,0], d:10 },
    { n:[0,1,0], d:10 }, { n:[0,-1,0], d:10 },
    { n:[0,0,1], d:10 }, { n:[0,0,-1], d:10 },
  ];
  const culler = new InstanceCuller([{ distance:0, asset:0 }, { distance:5, asset:1 }]);
  const result = culler.collect([
    { id:'near', position:[0,0,0], boundsMin:[-1,-1,-1], boundsMax:[1,1,1], payload:'a' },
    { id:'far', position:[8,0,0], boundsMin:[7,-1,-1], boundsMax:[9,1,1], payload:'b' },
    { id:'outside', position:[30,0,0], boundsMin:[29,-1,-1], boundsMax:[31,1,1], payload:'c' },
  ], planes, [0,0,0]);
  assert.equal(result.visible.length, 2);
  assert.equal(result.culled, 1);
  assert.equal(result.byLod.get(0).length, 1);
  assert.equal(result.byLod.get(1).length, 1);
});
