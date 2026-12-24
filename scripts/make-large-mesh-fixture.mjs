// Writes test/fixtures/large-mesh.glb: a 260 x 260 grid (67,600 vertices, above the 16-bit limit)
// with explicit 32-bit index values. Usage: node scripts/make-large-mesh-fixture.mjs
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGlb } from "./lib/glb.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const N = 260;                       // vertices per side
const count = N * N;                 // 67,600
const triangles = (N - 1) * (N - 1) * 2;

const positions = new Float32Array(count * 3);
for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
  const i = (z * N + x) * 3;
  const px = (x / (N - 1)) * 2 - 1, pz = (z / (N - 1)) * 2 - 1;
  positions[i] = px; positions[i + 1] = 0.25 * Math.sin(px * 6) * Math.cos(pz * 6); positions[i + 2] = pz;
}
const indices = new Uint32Array(triangles * 3);
let k = 0;
for (let z = 0; z < N - 1; z++) for (let x = 0; x < N - 1; x++) {
  const a = z * N + x, b = a + 1, c = a + N, d = c + 1;
  indices.set([a, c, b, b, c, d], k); k += 6;
}
const bin = new Uint8Array(positions.byteLength + indices.byteLength);
bin.set(new Uint8Array(positions.buffer), 0);
bin.set(new Uint8Array(indices.buffer), positions.byteLength);

const json = {
  asset: { version: "2.0", generator: "winter scripts/make-large-mesh-fixture.mjs" },
  scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
  accessors: [
    { bufferView: 0, componentType: 5126, count, type: "VEC3",
      min: [-1, -0.25, -1], max: [1, 0.25, 1] },
    { bufferView: 1, componentType: 5125, count: indices.length, type: "SCALAR" },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
    { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
  ],
  buffers: [{ byteLength: bin.byteLength }],
};
writeFileSync(join(root, "test/fixtures/large-mesh.glb"), buildGlb(json, bin));
console.log(`wrote large-mesh.glb: ${count} vertices, ${triangles} triangles`);
