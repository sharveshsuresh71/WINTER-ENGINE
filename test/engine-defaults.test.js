import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OzzRuntime, OzzAnimator, mul4 } from '../dist/game/ozz/index.js';
import { chooseEffectBackend, EffekseerBackend, ParticleBackend } from '../dist/game/effects/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fx = (n) => readFile(join(here, 'fixtures', 'ozz', n));
const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

test('mul4 multiplies column-major matrices', () => {
  const t = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 5,6,7,1]);
  const r = mul4(t, t);
  assert.deepEqual([...r.subarray(12, 15)], [10, 12, 14]);
  assert.deepEqual([...mul4(identity(), t)], [...t]);
});

test('OzzAnimator returns one palette matrix per joint, model * inverseBind', async () => {
  const rt = await OzzRuntime.create(await readFile(join(here, '..', 'assets', 'wasm', 'ozz.wasm')));
  const skel = rt.loadSkeleton(new Uint8Array(await fx('cesium-skeleton.ozz')));
  const clip = rt.loadAnimation(new Uint8Array(await fx('cesium-walk.ozz')));
  const plain = new OzzAnimator(rt, skel, clip);
  const palette = plain.palette(0.2);
  assert.equal(palette.length, 19);
  assert.equal(palette[0].length, 16);
  // With identity inverse-bind, the palette equals the model matrices.
  const ib = Array.from({ length: 19 }, identity);
  const bound = new OzzAnimator(rt, skel, clip, ib).palette(0.2);
  for (let j = 0; j < 19; j++) for (let k = 0; k < 16; k++) assert.ok(Math.abs(bound[j][k] - palette[j][k]) < 1e-5);
  assert.throws(() => new OzzAnimator(rt, skel, clip, [identity()]), RangeError);
  plain.dispose(); bound.length; new OzzAnimator(rt, skel, clip, ib).dispose();
});

test('effect selection prefers Effekseer and reports a fallback reason otherwise', () => {
  const presets = { spark: { rate: 20, lifetime: [0.2, 0.4], speed: [1, 2], seed: 1 } };
  const none = chooseEffectBackend({ particlePresets: presets });
  assert.equal(none.backend.name, 'particles');
  assert.match(none.fallbackReason, /not provided/);

  const calls = [];
  const ctx = {
    loadEffect: (url) => { calls.push(['load', url]); return { url }; },
    play: (e, x, y, z) => { calls.push(['play', e.url, x, y, z]); return 1; },
    update() {}, draw() {}, setProjectionMatrix() {}, setCameraMatrix() {},
  };
  const choice = chooseEffectBackend({ effekseer: { context: ctx, urls: { boom: 'fx/boom.efk' } }, particlePresets: presets });
  assert.equal(choice.backend.name, 'effekseer');
  assert.equal(choice.fallbackReason, undefined);
  choice.backend.play('boom', [1, 2, 3]);
  assert.deepEqual(calls.at(-1), ['play', 'fx/boom.efk', 1, 2, 3]);
  assert.throws(() => choice.backend.play('missing', [0, 0, 0]), /unknown Effekseer effect/);
});

test('a failing Effekseer load falls back to particles with the error', () => {
  const ctx = { loadEffect: (url, s, ok, err) => { throw new Error('404 ' + url); }, play() {}, update() {}, draw() {}, setProjectionMatrix() {}, setCameraMatrix() {} };
  const choice = chooseEffectBackend({ effekseer: { context: ctx, urls: { a: 'x.efk' } }, particlePresets: { a: { rate: 1, lifetime: [1, 2], speed: [0, 1] } } });
  assert.equal(choice.backend.name, 'particles');
  assert.match(choice.fallbackReason, /404 x.efk/);
});

test('particle fallback emits and expires particles on update', () => {
  const b = new ParticleBackend({ puff: { rate: 100, lifetime: [0.1, 0.2], speed: [1, 1], seed: 7 } });
  b.play('puff', [0, 0, 0]);
  b.update(0.05);
  assert.ok(b.activeParticles > 0);
  // Emission is continuous, so the population must stay bounded by rate x max lifetime (+ one frame).
  for (let i = 0; i < 20; i++) b.update(0.05);
  assert.ok(b.activeParticles <= 100 * 0.2 + 10, `population ${b.activeParticles} is unbounded`);
});
