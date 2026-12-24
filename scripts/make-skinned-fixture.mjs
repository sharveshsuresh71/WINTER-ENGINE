// Writes test/fixtures/two-bone-column.glb: a column of quads bent by two joints.
// Joint 0 (node 1) is the root at the origin. Joint 1 (node 2) sits at (0,1,0), child of node 1.
// The rig node (node 0) carries a translation that a correct loader must ignore.
// Usage: node scripts/make-skinned-fixture.mjs
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGlb } from "./lib/glb.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rows = [0, 0.5, 1, 1.5, 2];
const positions = [], joints = [], weights = [];
for (const y of rows) for (const x of [-0.25, 0.25]) {
  positions.push(x, y, 0);
  if (y <= 0.5) { joints.push(0, 0, 0, 0); weights.push(1, 0, 0, 0); }
  else if (y === 1) { joints.push(0, 1, 0, 0); weights.push(0.5, 0.5, 0, 0); }
  else { joints.push(1, 0, 0, 0); weights.push(1, 0, 0, 0); }
}
const indices = [];
for (let r = 0; r < rows.length - 1; r++) {
  const a = r * 2, b = a + 1, c = a + 2, d = c + 1;
  indices.push(a, c, b, b, c, d);
}
const f32 = new Float32Array(positions), w32 = new Float32Array(weights), u16 = new Uint16Array(indices);
const ibm = new Float32Array([
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,            // joint 0: identity
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1,           // joint 1: translate(0,-1,0)
]);
const u8 = new Uint8Array(joints);

// Binary layout: every float block starts on a 4-byte boundary.
const blocks = [f32, u8, w32, u16, ibm];
let offset = 0;
const views = blocks.map(b => { const v = { byteOffset: offset, byteLength: b.byteLength }; offset += (b.byteLength + 3) & ~3; return v; });
const bin = new Uint8Array(offset);
blocks.forEach((b, i) => bin.set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), views[i].byteOffset));

const json = {
  asset: { version: "2.0", generator: "winter scripts/make-skinned-fixture.mjs" },
  scene: 0,
  scenes: [{ nodes: [0, 1] }],
  nodes: [
    { name: "rig", mesh: 0, skin: 0, translation: [5, 0, 0] },   // must be ignored for skinned meshes
    { name: "root", children: [2] },
    { name: "tip", translation: [0, 1, 0] },
  ],
  skins: [{ name: "column-rig", joints: [1, 2], inverseBindMatrices: 4 }],
  meshes: [{ name: "column", primitives: [{
    attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, indices: 3, mode: 4,
  }] }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 10, type: "VEC3", min: [-0.25, 0, 0], max: [0.25, 2, 0] },
    { bufferView: 1, componentType: 5121, count: 10, type: "VEC4" },
    { bufferView: 2, componentType: 5126, count: 10, type: "VEC4" },
    { bufferView: 3, componentType: 5123, count: indices.length, type: "SCALAR" },
    { bufferView: 4, componentType: 5126, count: 2, type: "MAT4" },
  ],
  bufferViews: views.map(v => ({ buffer: 0, ...v })),
  buffers: [{ byteLength: bin.byteLength }],
};
writeFileSync(join(root, "test/fixtures/two-bone-column.glb"), buildGlb(json, bin));
console.log(`wrote two-bone-column.glb: ${positions.length / 3} vertices, ${indices.length / 3} triangles, 2 joints`);
