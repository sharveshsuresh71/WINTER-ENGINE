import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OzzRuntime, OzzError } from '../dist/game/ozz/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = join(here, '..', 'assets', 'wasm', 'ozz.wasm');
const fixture = (name) => readFile(join(here, 'fixtures', 'ozz', name));

async function runtime() {
  return OzzRuntime.create(await readFile(wasmPath));
}

test('ozz loads a skeleton and clip produced by gltf2ozz from a glTF skin', async () => {
  const rt = await runtime();
  const skel = rt.loadSkeleton(new Uint8Array(await fixture('cesium-skeleton.ozz')));
  const clip = rt.loadAnimation(new Uint8Array(await fixture('cesium-walk.ozz')));
  assert.equal(skel.jointCount, 19, 'CesiumMan has 19 joints');
  assert.ok(clip.duration > 0.5, `clip duration ${clip.duration}`);
});

test('ozz samples finite, time-varying model-space matrices', async () => {
  const rt = await runtime();
  const skel = rt.loadSkeleton(new Uint8Array(await fixture('cesium-skeleton.ozz')));
  const clip = rt.loadAnimation(new Uint8Array(await fixture('cesium-walk.ozz')));
  const sampler = rt.createSampler(skel, clip);
  const a = sampler.sample(0);
  const b = sampler.sample(clip.duration * 0.5);
  assert.equal(a.length, skel.jointCount * 16);
  assert.ok(a.every(Number.isFinite) && b.every(Number.isFinite));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
  assert.ok(diff > 1e-3, 'pose must change over the clip');
  // Each joint matrix's last row is (0,0,0,1) for an affine transform.
  for (let j = 0; j < skel.jointCount; j++) {
    const o = j * 16;
    assert.ok(Math.abs(a[o + 3]) < 1e-5 && Math.abs(a[o + 7]) < 1e-5 && Math.abs(a[o + 11]) < 1e-5 && Math.abs(a[o + 15] - 1) < 1e-5, `joint ${j} affine`);
  }
  sampler.dispose();
  assert.throws(() => sampler.sample(0), OzzError);
});

test('ozz wraps time: sampling one loop later matches the same pose', async () => {
  const rt = await runtime();
  const skel = rt.loadSkeleton(new Uint8Array(await fixture('cesium-skeleton.ozz')));
  const clip = rt.loadAnimation(new Uint8Array(await fixture('cesium-walk.ozz')));
  const sampler = rt.createSampler(skel, clip);
  const t = clip.duration * 0.3;
  const a = sampler.sample(t), b = sampler.sample(t + clip.duration);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-4);
});

test('ozz rejects corrupt archives with a clear error', async () => {
  const rt = await runtime();
  assert.throws(() => rt.loadSkeleton(new Uint8Array([1, 2, 3, 4])), OzzError);
  assert.throws(() => rt.loadAnimation(new Uint8Array(0)), OzzError);
  const skel = rt.loadSkeleton(new Uint8Array(await fixture('cesium-skeleton.ozz')));
  const clipBytes = new Uint8Array(await fixture('cesium-walk.ozz'));
  // A truncated clip archive must fail to load rather than produce a broken clip.
  assert.throws(() => rt.loadAnimation(clipBytes.subarray(0, 64)), OzzError);
  assert.equal(skel.jointCount, 19);
});
