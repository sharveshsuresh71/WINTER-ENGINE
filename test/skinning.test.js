// Skinned glTF: the loader keeps joints, weights, skins and inverse bind matrices, and the
// skinning convention (joint world * inverse bind) moves vertices the way the file intends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGltf } from "../dist/render/gltf.js";
import { multiply } from "../dist/render/math.js";
import { buildGlb } from "../scripts/lib/glb.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = async () => parseGltf(new Uint8Array(await readFile(join(root, "test/fixtures/two-bone-column.glb"))));

// column-major helpers
const translate = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const rotateZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); };
const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

// Skins the bind-space vertices: sum over the four influences of (joint matrix * weight).
function skin(prim, skins, jointWorld) {
  const { positions, joints, weights } = prim.mesh;
  const sk = skins[prim.skin];
  const jm = sk.joints.map((_, k) => multiply(jointWorld[k], sk.inverseBindMatrices.subarray(k * 16, k * 16 + 16)));
  const out = [];
  for (let v = 0; v < positions.length / 3; v++) {
    const p = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
    let q = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const w = weights[v * 4 + i];
      if (w === 0) continue;
      const a = apply(jm[joints[v * 4 + i]], p);
      q = [q[0] + a[0] * w, q[1] + a[1] * w, q[2] + a[2] * w];
    }
    out.push(q);
  }
  return out;
}

test("skinned GLB loads joints, weights, the skin and its inverse bind matrices", async () => {
  const model = await load();
  assert.equal(model.skins.length, 1);
  assert.deepEqual(model.skins[0].joints, [1, 2]);
  const ibm = model.skins[0].inverseBindMatrices;
  assert.equal(ibm.length, 32);
  assert.deepEqual([...ibm.subarray(16, 32)], [...translate(0, -1, 0)], "joint 1 inverse bind is translate(0,-1,0)");
  const prim = model.primitives[0];
  assert.equal(prim.skin, 0);
  assert.equal(prim.mesh.joints.length, 40);
  assert.equal(prim.mesh.weights.length, 40);
  for (let v = 0; v < 10; v++) {
    const sum = prim.mesh.weights[v * 4] + prim.mesh.weights[v * 4 + 1] + prim.mesh.weights[v * 4 + 2] + prim.mesh.weights[v * 4 + 3];
    assert.ok(Math.abs(sum - 1) < 1e-6, `vertex ${v} weights sum to 1`);
  }
});

test("the skinned node's own translation is ignored (bind positions stay in place)", async () => {
  const model = await load();
  const xs = Array.from({ length: 10 }, (_, v) => model.primitives[0].mesh.positions[v * 3]);
  assert.ok(xs.every(x => Math.abs(Math.abs(x) - 0.25) < 1e-6), "x stays at +/-0.25, not shifted by the rig node's x=5");
});

test("at rest, skinning returns the bind pose exactly", async () => {
  const model = await load();
  const rest = [translate(0, 0, 0), translate(0, 1, 0)];   // world transforms of joints 0 and 1 at rest
  const out = skin(model.primitives[0], model.skins, rest);
  const bind = model.primitives[0].mesh.positions;
  for (let v = 0; v < 10; v++) for (let k = 0; k < 3; k++) assert.ok(Math.abs(out[v][k] - bind[v * 3 + k]) < 1e-5, `vertex ${v} axis ${k}`);
});

test("rotating the tip joint 90 degrees about its origin moves the top vertices as expected", async () => {
  const model = await load();
  // Joint 1 rotates 90 degrees about z around its origin at (0,1,0).
  const posed = [translate(0, 0, 0), multiply(translate(0, 1, 0), rotateZ(Math.PI / 2))];
  const out = skin(model.primitives[0], model.skins, posed);
  // Top row (y=2) is fully bound to joint 1: relative to the joint, (0.25, 1) rotates to (-1, 0.25).
  const top = out[8];   // vertex order: row 4 (y=2), left then right
  const right = out[9];
  assert.ok(Math.abs(right[0] - (-1)) < 1e-5 && Math.abs(right[1] - 1.25) < 1e-5, `top-right moved to (${right})`);
  assert.ok(Math.abs(top[0] - (-1)) < 1e-5 && Math.abs(top[1] - 0.75) < 1e-5, `top-left (x=-0.25) moved to (${top})`);
  // Bottom row (y=0) is bound to joint 0, which did not move.
  assert.ok(Math.abs(out[0][0] - -0.25) < 1e-5 && Math.abs(out[0][1]) < 1e-5);
});

test("skins referencing missing joint nodes are rejected", async () => {
  const bytes = new Uint8Array(await readFile(join(root, "test/fixtures/two-bone-column.glb")));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  const bin = bytes.subarray(20 + jsonLen + 8);
  json.skins[0].joints = [1, 7];   // node 7 does not exist
  assert.throws(() => parseGltf(buildGlb(json, bin)), /missing node 7/);
});
