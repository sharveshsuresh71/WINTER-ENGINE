import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scatter, dialogic, skills, mapAnything } from '../dist/game/dsm/index.js';

test('scatter is deterministic for a seed and honours bounds and scale', () => {
  const rule = { count: 50, seed: 42, area: { min: [-5, 0, -5], max: [5, 0, 5] }, scale: { min: 0.8, max: 1.2 } };
  const a = scatter.generateScatter(rule), b = scatter.generateScatter(rule);
  assert.deepEqual(a, b);
  assert.equal(a.length, 50);
  for (const i of a) {
    assert.ok(i.position[0] >= -5 && i.position[0] <= 5);
    assert.ok(i.scale >= 0.8 && i.scale <= 1.2);
  }
});

test('scatter slope filter keeps only samples inside the slope band', () => {
  // Terrain tilted in x: normal leans by slope = atan(0.5 * x), so |x| controls steepness.
  const terrain = {
    height: (x) => 0.5 * x,
    normal: (x) => { const len = Math.hypot(0.5, 1); return [-0.5 / len, 1 / len, 0]; },
  };
  const flatOnly = scatter.generateScatter({ count: 20, seed: 3, area: { min: [-4, 0, -4], max: [4, 0, 4] }, terrain, slope: { minDegrees: 0, maxDegrees: 1 } });
  // Constant 26.57 degree slope is outside [0,1], so nothing may be placed.
  assert.equal(flatOnly.length, 0);
  const steep = scatter.generateScatter({ count: 20, seed: 3, area: { min: [-4, 0, -4], max: [4, 0, 4] }, terrain, slope: { minDegrees: 20, maxDegrees: 30 } });
  assert.equal(steep.length, 20);
  for (const i of steep) assert.equal(i.position[1], 0.5 * i.position[0]);
});

test('scatter rejects a slope filter without terrain', () => {
  assert.throws(() => scatter.generateScatter({ count: 1, area: { min: [0, 0, 0], max: [1, 0, 1] }, slope: { minDegrees: 0, maxDegrees: 10 } }), RangeError);
});

test('dialogue runtime walks lines, choices and ends', () => {
  const d = new dialogic.DialogueRuntime([
    { id: 'start', events: [{ type: 'line', speaker: 'Guide', text: 'Welcome.' }, { type: 'choice', options: [{ id: 'a', text: 'Yes', next: 'yes' }, { id: 'b', text: 'No', next: 'no' }] }] },
    { id: 'yes', events: [{ type: 'line', text: 'Great.' }], next: 'done' },
    { id: 'no', events: [{ type: 'line', text: 'Okay.' }], next: 'done' },
    { id: 'done', events: [{ type: 'end' }] },
  ], 'start');
  assert.equal(d.next().text, 'Welcome.');
  assert.equal(d.next().type, 'choice');
  d.choose('a');
  assert.equal(d.next().text, 'Great.');
  assert.equal(d.next().type, 'end');
  assert.equal(d.isEnded, true);
});

test('dialogue runtime rejects duplicate and unknown nodes', () => {
  assert.throws(() => new dialogic.DialogueRuntime([{ id: 'x', events: [] }, { id: 'x', events: [] }], 'x'), /duplicate/);
  assert.throws(() => new dialogic.DialogueRuntime([{ id: 'x', events: [] }], 'missing'), /unknown/);
});

test('dialogue runtime survives a long chain of empty nodes without recursion', () => {
  const nodes = [];
  for (let i = 0; i < 5000; i++) nodes.push({ id: `n${i}`, events: [], next: i < 4999 ? `n${i + 1}` : undefined });
  nodes.push({ id: 'end', events: [{ type: 'line', text: 'deep' }] });
  nodes[4999].next = 'end';
  const d = new dialogic.DialogueRuntime(nodes, 'n0');
  assert.equal(d.next().text, 'deep');
});

test('skill registry registers, sorts and searches', () => {
  const r = new skills.SkillRegistry();
  r.register({ name: 'b-skill', description: 'Writes docs', sourcePath: 'b.md', instructions: 'docs' });
  r.register({ name: 'a-skill', description: 'Draws', sourcePath: 'a.md', instructions: 'art' });
  assert.deepEqual(r.list().map(s => s.name), ['a-skill', 'b-skill']);
  assert.equal(r.search('docs')[0].name, 'b-skill');
  assert.throws(() => r.register({ name: 'a-skill', description: '', sourcePath: '', instructions: '' }), /already/);
});

test('MapAnything client validates endpoint and reports service errors', async () => {
  assert.throws(() => new mapAnything.MapAnythingClient('ftp://x'), /absolute HTTP/);
  const ok = new mapAnything.MapAnythingClient('http://svc/', async (url, init) => {
    assert.equal(url, 'http://svc/reconstruct');
    assert.equal(init.method, 'POST');
    return new Response(JSON.stringify({ points: [[0, 0, 0]], cameraPoses: [[1]] }), { status: 200 });
  });
  const res = await ok.reconstruct({ images: ['a.png'] });
  assert.equal(res.points.length, 1);
  const bad = new mapAnything.MapAnythingClient('http://svc', async () => new Response('down', { status: 503 }));
  await assert.rejects(bad.reconstruct({ images: ['a.png'] }), /503/);
});
