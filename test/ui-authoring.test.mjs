import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUiDocument } from '../dist/ui/authoring.js';

test('UI authoring document validation catches duplicate ids and unsupported kinds', () => {
  const doc = { version: 1, name: 'HUD', root: { id: 'root', kind: 'panel', children: [{ id: 'same', kind: 'button' }, { id: 'same', kind: 'slider' }] } };
  const issues = validateUiDocument(doc);
  assert.ok(issues.some(x => x.message.includes('duplicate id')));
  assert.ok(issues.some(x => x.message.includes('unsupported UI node kind')));
});
