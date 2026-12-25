import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OzzRuntime, OzzError } from '../dist/game/ozz/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = join(here, '..', 'assets', 'wasm', 'ozz.wasm');
const fixture = (name) => readFile(join(here, 'fixtures', 'ozz', name));

async function setup() {
  const rt = await OzzRuntime.create(await readFile(wasmPath));
  const skel = rt.loadSkeleton(new Uint8Array(await fixture('cesium-skeleton.ozz')));
  const clip = rt.loadAnimation(new Uint8Array(await fixture('cesium-walk.ozz')));
  const sampler = rt.createSampler(skel, clip);
  return { rt, skel, clip, sampler };
}

const maxDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

test('blend with one full-weight layer reproduces plain sampling', async () => {
  const { rt, skel, clip, sampler } = await setup();
  const t = clip.duration * 0.4;
  const direct = sampler.sample(t);
  const blended = rt.blend(skel, [{ sampler, timeSeconds: t, weight: 1 }]);
  assert.equal(blended.length, skel.jointCount * 16);
  assert.ok(maxDiff(direct, blended) < 1e-4, `max diff ${maxDiff(direct, blended)}`);
  sampler.dispose();
});

test('a zero-weight layer does not affect the result', async () => {
  const { rt, skel, clip, sampler } = await setup();
  const other = rt.createSampler(skel, clip);
  const t = clip.duration * 0.25;
  const solo = rt.blend(skel, [{ sampler, timeSeconds: t, weight: 1 }]);
  const withZero = rt.blend(skel, [
    { sampler, timeSeconds: t, weight: 1 },
    { sampler: other, timeSeconds: clip.duration * 0.8, weight: 0 },
  ]);
  assert.ok(maxDiff(solo, withZero) < 1e-4, `max diff ${maxDiff(solo, withZero)}`);
  sampler.dispose();
  other.dispose();
});

test('an equal mix of two different times differs from both inputs and stays affine', async () => {
  const { rt, skel, clip, sampler } = await setup();
  const t0 = clip.duration * 0.1;
  const t1 = clip.duration * 0.6;
  const a = rt.blend(skel, [{ sampler, timeSeconds: t0, weight: 1 }]);
  const b = rt.blend(skel, [{ sampler, timeSeconds: t1, weight: 1 }]);
  const mix = rt.blend(skel, [
    { sampler, timeSeconds: t0, weight: 0.5 },
    { sampler, timeSeconds: t1, weight: 0.5 },
  ]);
  assert.ok(mix.every(Number.isFinite));
  assert.ok(maxDiff(mix, a) > 1e-3, 'mix must differ from first pose');
  assert.ok(maxDiff(mix, b) > 1e-3, 'mix must differ from second pose');
  for (let j = 0; j < skel.jointCount; j++) {
    const o = j * 16;
    assert.ok(Math.abs(mix[o + 15] - 1) < 1e-4, `joint ${j} homogeneous w`);
  }
  sampler.dispose();
});

test('blend rejects invalid input and disposed samplers', async () => {
  const { rt, skel, clip, sampler } = await setup();
  assert.throws(() => rt.blend(skel, []), OzzError);
  assert.throws(() => rt.blend(skel, [{ sampler, timeSeconds: 0, weight: -1 }]), OzzError);
  assert.throws(() => rt.blend(skel, [{ sampler, timeSeconds: NaN, weight: 1 }]), OzzError);
  sampler.dispose();
  assert.throws(() => rt.blend(skel, [{ sampler, timeSeconds: 0, weight: 1 }]), OzzError);
  void clip;
});
