// Constraint authoring logic (batch 3, items 29-30): desktop/ui/constraints.js, the module the
// editor inspector is wired to. The rules are checked here AND against the backend's own scene
// validation, so the UI can never build a scene the backend would refuse on save. Plain Node, no DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  constraintTargets, bodyEntities, canConstrain, defaultConstraint, validateConstraint,
  validateSceneConstraints, pruneConstraints, degreesToRadians, radiansToDegrees, listConstraints,
} from "../desktop/ui/constraints.js";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");

const entity = (id, extra = {}) => ({
  id,
  name: `e${id}`,
  parent: null,
  transform: { position: [id, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  ...extra,
});
const body = (motion = "dynamic") => ({ motion, shape: "box", halfExtents: [0.5, 0.5, 0.5] });
const scene = (entities, nextId = 10) => ({ formatVersion: 1, name: "s", nextId, entities });

test("targets are every other entity with a body", () => {
  const s = scene([entity(1, { body: body() }), entity(2, { body: body() }), entity(3), entity(4, { body: body("static") })]);
  assert.deepEqual(constraintTargets(s, s.entities[0]).map((t) => t.id), [2, 4]);
  assert.deepEqual(constraintTargets(s, s.entities[2]).map((t) => t.id), [1, 2, 4]);
  assert.deepEqual(bodyEntities(s).map((t) => t.id), [1, 2, 4]);
  assert.equal(canConstrain(s, s.entities[0]), true);
  const alone = scene([entity(1, { body: body() })]);
  assert.deepEqual(constraintTargets(alone, alone.entities[0]), []);
  assert.equal(canConstrain(alone, alone.entities[0]), false);
});

test("default constraints join the two body centres", () => {
  const s = scene([entity(1, { body: body() }), entity(2, { body: body() })]);
  const h = defaultConstraint(s, s.entities[0], "hinge");
  assert.ok(h.ok);
  assert.deepEqual(h.constraint, { kind: "hinge", target: 2, anchor: [1, 0, 0], axis: [0, 1, 0] });
  const d = defaultConstraint(s, s.entities[0], "distance");
  assert.ok(d.ok);
  assert.deepEqual(d.constraint, { kind: "distance", target: 2, anchorA: [1, 0, 0], anchorB: [2, 0, 0] });
  // An explicit target is honoured.
  const h2 = defaultConstraint(s, s.entities[0], "hinge", 2);
  assert.equal(h2.constraint.target, 2);
});

test("a constraint without a second body, or without a body, is refused by the builder", () => {
  const alone = scene([entity(1, { body: body() })]);
  const r = defaultConstraint(alone, alone.entities[0], "hinge");
  assert.equal(r.ok, false);
  assert.match(r.error, /add a second body/);
  const noBody = scene([entity(1), entity(2, { body: body() })]);
  const r2 = defaultConstraint(noBody, noBody.entities[0], "hinge");
  assert.equal(r2.ok, false);
  assert.match(r2.error, /needs a body/);
  const twoBodies = scene([entity(1, { body: body() }), entity(2, { body: body() })]);
  const badKind = defaultConstraint(twoBodies, twoBodies.entities[0], "weld");
  assert.equal(badKind.ok, false);
  assert.match(badKind.error, /kind must be/);
});

test("every constraint the UI can build is accepted by the backend validator", () => {
  // Hinge with no limits.
  let s = scene([entity(1, { body: body() }), entity(2, { body: body() })]);
  s.entities[0].constraint = defaultConstraint(s, s.entities[0], "hinge").constraint;
  project.validateScene(s);
  // Hinge with degree limits converted to radians.
  s.entities[0].constraint = { ...s.entities[0].constraint, limits: degreesToRadians(-45, 90) };
  project.validateScene(s);
  const text = JSON.stringify(s);
  assert.deepEqual(project.parseScene(text).entities[0].constraint.limits, degreesToRadians(-45, 90));
  // Distance with limits, target static.
  s = scene([entity(1, { body: body() }), entity(2, { body: body("static") })]);
  s.entities[0].constraint = { ...defaultConstraint(s, s.entities[0], "distance").constraint, minDistance: 0.5, maxDistance: 2 };
  project.validateScene(s);
  project.parseScene(JSON.stringify(s));
  // The whole-scene check agrees with the backend on valid scenes.
  assert.ok(validateSceneConstraints(s).ok);
});

test("the UI validator refuses exactly what the backend refuses", () => {
  const bad = [
    // [scene, entity index, error fragment]
    [scene([entity(1, { body: body(), constraint: { kind: "hinge", target: 1, anchor: [0, 0, 0], axis: [0, 1, 0] } })]), 0, /itself/],
    [scene([entity(1, { body: body(), constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 1, 0] } }), entity(2)]), 0, /has no body/],
    [scene([entity(1, { body: body(), constraint: { kind: "hinge", target: 9, anchor: [0, 0, 0], axis: [0, 1, 0] } })]), 0, /does not exist/],
    [scene([entity(1, { body: body(), constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 0, 0] } }), entity(2, { body: body() })]), 0, /zero vector/],
    [scene([entity(1, { body: body(), constraint: { kind: "weld", target: 2, anchor: [0, 0, 0], axis: [0, 1, 0] } }), entity(2, { body: body() })]), 0, /kind must be/],
    [scene([entity(1, { constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 1, 0] } }), entity(2, { body: body() })]), 0, /needs a body/],
    [scene([entity(1, { body: body(), constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 1, 0], limits: [2, -2] } }), entity(2, { body: body() })]), 0, /min <= max/],
    [scene([entity(1, { body: body(), constraint: { kind: "distance", target: 2, anchorA: [0, 0, 0], anchorB: [1, 0] } }), entity(2, { body: body() })]), 0, /anchorB/],
    [scene([entity(1, { body: body(), constraint: { kind: "distance", target: 2, anchorA: [0, 0, 0], anchorB: [1, 0, 0], minDistance: -1 } }), entity(2, { body: body() })]), 0, /minDistance/],
    [scene([entity(1, { body: body(), constraint: { kind: "distance", target: 2, anchorA: [0, 0, 0], anchorB: [1, 0, 0], minDistance: 2, maxDistance: 1 } }), entity(2, { body: body() })]), 0, /maxDistance/],
  ];
  for (const [s, index, fragment] of bad) {
    const r = validateConstraint(s, s.entities[index]);
    assert.equal(r.ok, false, `expected a refusal for ${fragment}`);
    assert.match(r.error, fragment);
    // The backend refuses the same scene, so a bad constraint can never reach disk through the UI.
    assert.throws(() => project.validateScene(s), `backend accepted a scene the UI validator refused: ${fragment}`);
    assert.equal(validateSceneConstraints(s).ok, false);
  }
});

test("degrees and radians round-trip, and half-entered limits are refused", () => {
  assert.equal(degreesToRadians("", ""), undefined);
  assert.equal(degreesToRadians(null, undefined), undefined);
  assert.deepEqual(degreesToRadians(-90, 90), [-Math.PI / 2, Math.PI / 2]);
  assert.deepEqual(degreesToRadians(0, 0), [0, 0]);
  assert.throws(() => degreesToRadians(-30, ""), /both hinge limits/);
  assert.throws(() => degreesToRadians("", 30), /both hinge limits/);
  assert.throws(() => degreesToRadians(90, -90), /min <= max/);
  assert.throws(() => degreesToRadians("abc", 10), /finite/);
  const deg = radiansToDegrees([-Math.PI / 2, Math.PI / 2]);
  assert.equal(deg.min, "-90");
  assert.equal(deg.max, "90");
  assert.deepEqual(radiansToDegrees(undefined), { min: "", max: "" });
  assert.deepEqual(radiansToDegrees([1, 2, 3]), { min: "", max: "" });
  // Round trip through the stored format.
  const stored = degreesToRadians(-45, 90);
  const back = radiansToDegrees(stored);
  assert.deepEqual(degreesToRadians(back.min, back.max), stored);
});

test("prune clears constraints whose target was deleted or whose body went away", () => {
  const s = scene([
    entity(1, { body: body(), constraint: { kind: "distance", target: 2, anchorA: [0, 0, 0], anchorB: [1, 0, 0] } }),
    entity(2, { body: body() }),
    entity(3, { body: body(), constraint: { kind: "distance", target: 9, anchorA: [0, 0, 0], anchorB: [1, 0, 0] } }),
    entity(4, { constraint: { kind: "distance", target: 2, anchorA: [0, 0, 0], anchorB: [1, 0, 0] } }),
    entity(5, { body: body() }),
  ]);
  const pruned = pruneConstraints(s, new Set([2]));
  assert.deepEqual(pruned.sort(), [1, 3, 4]);
  assert.equal(s.entities[0].constraint, null);
  assert.equal(s.entities[2].constraint, null, "a dangling target is pruned even with a body");
  assert.equal(s.entities[3].constraint, null, "a constraint without a body is pruned");
  assert.equal(s.entities[4].constraint, undefined, "untouched entities keep their shape");
  assert.ok(validateSceneConstraints(s).ok);
  // Pruning with no removals changes nothing.
  const pruned2 = pruneConstraints(s, new Set());
  assert.deepEqual(pruned2, []);
});

test("listConstraints summarises the scene for the diagnostics panel", () => {
  const s = scene([
    entity(1, { body: body(), constraint: { kind: "hinge", target: 2, anchor: [0, 0, 0], axis: [0, 1, 0] } }),
    entity(2, { body: body() }),
    entity(3, { body: body(), constraint: { kind: "distance", target: 1, anchorA: [0, 0, 0], anchorB: [1, 0, 0] } }),
  ]);
  assert.deepEqual(listConstraints(s), [
    { entityId: 1, entityName: "e1", kind: "hinge", target: 2, targetName: "e2" },
    { entityId: 3, entityName: "e3", kind: "distance", target: 1, targetName: "e1" },
  ]);
  assert.deepEqual(listConstraints(scene([entity(1)])), []);
});