import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OzzRuntime, OzzError, OzzCrossfade } from '../dist/game/ozz/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFile(join(here, 'fixtures', 'ozz', name));
const maxDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

async function setup() {
  const rt = await OzzRuntime.create(await readFile(join(here, '..', 'assets', 'wasm', 'ozz.wasm')));
  const skel = rt.loadSkeleton(new Uint8Array(await fixture('cesium-skeleton.ozz')));
  const clip = rt.loadAnimation(new Uint8Array(await fixture('cesium-walk.ozz')));
  const cf = new OzzCrossfade(rt, skel);
  cf.addState('walk', clip);
  cf.addState('run', clip);
  return { rt, skel, clip, cf };
}

test('play selects a state and its pose matches direct sampling', async () => {
  const { rt, skel, clip, cf } = await setup();
  cf.play('walk');
  cf.update(clip.duration * 0.3);
  assert.equal(cf.currentState, 'walk');
  assert.equal(cf.isFading, false);
  const direct = rt.createSampler(skel, clip).sample(clip.duration * 0.3);
  assert.ok(maxDiff(cf.pose(), direct) < 1e-4);
  cf.dispose();
});

test('a timed transition starts at the old pose and ends at the new state pose', async () => {
  const { rt, skel, clip, cf } = await setup();
  cf.play('walk');
  cf.update(clip.duration * 0.5);
  const oldPose = cf.pose();

  cf.transition('run', 0.4);
  assert.equal(cf.currentState, 'run');
  assert.equal(cf.isFading, true);
  assert.ok(maxDiff(cf.pose(), oldPose) < 1e-4, 'fade must start at the previous pose');

  cf.update(0.2);
  const mid = cf.pose();
  assert.ok(mid.every(Number.isFinite));

  cf.update(0.3); // past the 0.4 s fade
  assert.equal(cf.isFading, false);
  const runOnly = rt.createSampler(skel, clip);
  const expected = runOnly.sample(0.5); // 'run' clock = 0.2 + 0.3 since transition
  assert.ok(maxDiff(cf.pose(), expected) < 1e-3, 'after the fade the pose is the new state alone');
  cf.dispose();
});

test('a zero-duration transition switches instantly', async () => {
  const { cf } = await setup();
  cf.play('walk');
  cf.update(0.1);
  cf.transition('run', 0);
  assert.equal(cf.isFading, false);
  assert.equal(cf.currentState, 'run');
  cf.dispose();
});

test('invalid states, durations and disposal are rejected', async () => {
  const { cf, clip } = await setup();
  cf.play('walk');
  assert.throws(() => cf.transition('jump', 0.2), OzzError);
  assert.throws(() => cf.transition('run', -1), RangeError);
  assert.throws(() => cf.addState('walk', clip), OzzError);
  cf.dispose();
  assert.throws(() => cf.update(0.1), OzzError);
  assert.throws(() => cf.pose(), OzzError);
});
