// Two-bone IK, aim rotations and skeleton retargeting. Pure math tested in Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { solveTwoBoneIK, distance, aimRotation, quatRotate, quatFromTo, lookAtDelta } from "../dist/game/runtime/ik.js";
import { buildRetargetMap, retargetPose, retargetPoseByName, normalizeBoneName } from "../dist/game/ozz/retarget.js";

const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) <= eps, `expected ${a} to be within ${eps} of ${b}`);
const vecNear = (a, b, eps = 1e-5) => { for (let i = 0; i < 3; i++) near(a[i], b[i], eps); };

test("two-bone IK reaches a target inside the reach and keeps both bone lengths", () => {
  const root = [0, 0, 0], mid = [0, 1, 0], end = [0, 2, 0];
  const sol = solveTwoBoneIK(root, mid, end, [1, 1, 0], [0, 0, 1]);
  assert.equal(sol.reachable, true);
  vecNear(sol.end, [1, 1, 0]);
  near(distance(root, sol.mid), 1, 1e-6);
  near(distance(sol.mid, sol.end), 1, 1e-6);
  // Symmetric 90-degree target with pole +Z: the elbow sits at (0.5, 0.5, sqrt(0.5)).
  vecNear(sol.mid, [0.5, 0.5, Math.SQRT1_2]);
});

test("two-bone IK clamps a target that is out of reach and reports it", () => {
  const sol = solveTwoBoneIK([0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 5, 0], [0, 0, 1]);
  assert.equal(sol.reachable, false);
  vecNear(sol.end, [0, 2 - 1e-4, 0]);
  near(distance(sol.mid, sol.end), 1, 1e-6);
  near(distance([0, 0, 0], sol.mid), 1, 1e-6);
});

test("two-bone IK folds to the minimum reach when the target is too close, and rejects zero bones", () => {
  // Bones of length 1 and 0.5 cannot bring the end closer than 0.5 to the root.
  const sol = solveTwoBoneIK([0, 0, 0], [0, 1, 0], [0, 1.5, 0], [0, 0.1, 0], [0, 0, 1]);
  assert.equal(sol.reachable, false);
  near(distance([0, 0, 0], sol.end), 0.5 + 1e-4, 1e-5);
  near(distance([0, 0, 0], sol.mid), 1, 1e-6);
  near(distance(sol.mid, sol.end), 0.5, 1e-6);
  // Equal bones fold all the way in, so a near target stays reachable.
  assert.equal(solveTwoBoneIK([0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 0.05, 0], [0, 0, 1]).reachable, true);
  assert.throws(() => solveTwoBoneIK([0, 0, 0], [0, 0, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1]), /non-zero length/);
});

test("degenerate pole on the root-target line still bends predictably", () => {
  const sol = solveTwoBoneIK([0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 1.5, 0], [0, 1, 0]);
  near(distance([0, 0, 0], sol.mid), 1, 1e-6);
  near(distance(sol.mid, sol.end), 1, 1e-6);
  vecNear(sol.end, [0, 1.5, 0]);
  assert.ok(Math.abs(sol.mid[2]) > 0.1, "a stable perpendicular bend direction is chosen");
});

test("aimRotation points local +Z along a direction while keeping +Y near up", () => {
  for (const dir of [[0, 0, 1], [1, 0, 0], [0, 1, 0], [-1, -1, 0.5], [0, -1, 0]]) {
    const q = aimRotation(dir);
    const z = quatRotate(q, [0, 0, 1]);
    const len = Math.hypot(...dir);
    vecNear(z, dir.map((v) => v / len), 1e-6);
    const y = quatRotate(q, [0, 1, 0]);
    assert.ok(y[1] >= -1e-6, "local up stays in the upper hemisphere");
  }
});

test("quatFromTo rotates one direction onto another, including opposite directions", () => {
  vecNear(quatRotate(quatFromTo([1, 0, 0], [0, 1, 0]), [1, 0, 0]), [0, 1, 0]);
  vecNear(quatRotate(quatFromTo([1, 0, 0], [-1, 0, 0]), [1, 0, 0]), [-1, 0, 0]);
  vecNear(quatRotate(lookAtDelta([0, 0, 1], [1, 1, 1]), [0, 0, 1]), [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)]);
});

// ---- Retargeting ----

const pose = (translation, rotation = [0, 0, 0, 1], scale = [1, 1, 1]) => ({ translation, rotation, scale });
const bone = (name, parent, translation = [0, 0, 0]) => ({ name, parent, bindPose: pose(translation) });
const axisAngleY = (rad) => [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)];
const axisAngleZ = (rad) => [0, 0, Math.sin(rad / 2), Math.cos(rad / 2)];

test("bone names are matched without namespaces and case", () => {
  assert.equal(normalizeBoneName("mixamorig:Hips"), "hips");
  assert.equal(normalizeBoneName("Armature|Spine_01"), "spine_01");
  assert.equal(normalizeBoneName("  Hips "), "hips");
});

test("retargeting transfers world rotation deltas and keeps the target's own bone lengths", () => {
  const source = { nodes: [bone("Hips", -1), bone("Spine", 0, [0, 1, 0])] };
  const target = { nodes: [bone("mixamorig:Hips", -1), bone("mixamorig:Spine", 0, [0, 2, 0])] };
  const hipTurn = axisAngleY(Math.PI / 2);
  const spineBend = axisAngleZ(Math.PI / 2);
  const sourcePose = [pose([1, 0, 0], hipTurn), pose([0, 1, 0], spineBend)];

  const { pose: out, transform, map } = retargetPoseByName(source, sourcePose, target);
  // Heights: source 1, target 2 -> scale 2.
  near(transform.scale, 2);
  assert.deepEqual(map.targetToSource, [0, 1]);
  // Root translation delta scales by the height ratio: [1,0,0] * 2.
  vecNear(out[0].translation, [2, 0, 0]);
  vecNear(out[0].rotation, hipTurn, 1e-6);
  // The spine's own bend is carried as a local rotation on top of the root's turn.
  vecNear(out[1].translation, [0, 2, 0], 1e-6);
  vecNear(out[1].rotation, spineBend, 1e-6);
  const afterHip = quatRotate(hipTurn, [0, 0, 2]);
  vecNear(afterHip, [2, 0, 0], 1e-6);
});

test("unmapped target bones keep their bind pose while following the parent", () => {
  const source = { nodes: [bone("Root", -1), bone("Spine", 0, [0, 1, 0])] };
  const target = { nodes: [bone("Root", -1), bone("Spine", 0, [0, 1, 0]), bone("Tail", 1, [0, 1, 0])] };
  const turn = axisAngleY(Math.PI / 2);
  const out = retargetPoseByName(source, [pose([0, 0, 0], turn), pose([0, 1, 0])], target);
  assert.deepEqual(out.map.unmatchedTargets, ["Tail"]);
  assert.deepEqual(out.map.targetToSource, [0, 1, null]);
  vecNear(out.pose[2].translation, [0, 1, 0]);
  vecNear(out.pose[2].rotation, [0, 0, 0, 1], 1e-6, "Tail keeps its local bind rotation");
  // Root turned 90 degrees but neither the mapped Spine nor the unmapped Tail added local rotation:
  // both keep identity local rotation and inherit the root's world turn through their parents.
  vecNear(out.pose[1].rotation, [0, 0, 0, 1], 1e-6);
  vecNear(out.pose[0].rotation, axisAngleY(Math.PI / 2), 1e-6);
});

test("requireAll and aliases control name matching; a missing root is refused", () => {
  const source = { nodes: [bone("Hips", -1), bone("LeftArm", 0, [0, 1, 0])] };
  const target = { nodes: [bone("Hips", -1), bone("UpperArm.L", 0, [0, 1, 0])] };
  assert.throws(() => buildRetargetMap(source, target, { requireAll: true }), /UpperArm\.L/);
  const map = buildRetargetMap(source, target, { aliases: { "upperarm.l": "leftarm" } });
  assert.deepEqual(map.targetToSource, [0, 1]);
  assert.throws(() => buildRetargetMap(source, { nodes: [bone("Pelvis", -1)] }), /root bone/);
  assert.throws(() => retargetPose(source, [pose([0, 0, 0])], target, { targetToSource: [0, 1], unmatchedTargets: [] }), /fewer entries/);
});
