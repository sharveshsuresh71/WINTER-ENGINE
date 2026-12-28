import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NavigationAgent } from '../dist/game/recast-navigation/navigation-agent.js';
import { collectNavigationGeometry } from '../dist/game/recast-navigation/scene-bake.js';

const nav = {
  findPath(start, end) { return { status: 'ok', complete: true, points: [start, [0, 0, 2], end] }; },
};

test('navigation agent follows Detour waypoints and stops at its destination', () => {
  const agent = new NavigationAgent(nav, [-2, 0, 0], { speed: 4, acceleration: 20, stoppingDistance: 0.1 });
  assert.equal(agent.setDestination([2, 0, 0]), true);
  for (let i = 0; i < 240; i++) agent.update(1 / 60);
  const state = agent.state;
  assert.equal(state.moving, false);
  assert.ok(Math.abs(state.position[0] - 2) < 0.001);
  assert.ok(Math.abs(state.position[2]) < 0.001);
});

test('navigation agent rejects invalid dt and unreachable routes', () => {
  const agent = new NavigationAgent({ findPath: () => ({ status: 'unreachable', complete: false, points: [] }) }, [0, 0, 0]);
  assert.equal(agent.setDestination([4, 0, 0]), false);
  assert.throws(() => agent.update(-1), /deltaSeconds/);
});

test('scene geometry baker applies world transforms and offsets indices', () => {
  const mesh = (name, tx) => ({ name, getVerticesData: () => [0, 0, 0, 1, 0, 0, 0, 0, 1], getIndices: () => [0, 1, 2], getWorldMatrix: () => ({ m: [1,0,0,0, 0,1,0,0, 0,0,1,0, tx,0,0,1] }) });
  const result = collectNavigationGeometry([mesh('ground-a', 3), mesh('ground-b', 7)]);
  assert.deepEqual([...result.indices], [0, 1, 2, 3, 4, 5]);
  assert.equal(result.positions[0], 3);
  assert.equal(result.positions[9], 7);
  assert.deepEqual(result.sourceMeshes, ['ground-a', 'ground-b']);
});
