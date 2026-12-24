// Meshes over 65,536 vertices need 32-bit indices. This checks the loader keeps every index.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGltf } from "../dist/render/gltf.js";
import { buildGlb } from "../scripts/lib/glb.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("a 67,600-vertex GLB loads with 32-bit indices and every index intact", async () => {
  const bytes = await readFile(join(root, "test/fixtures/large-mesh.glb"));
  const model = parseGltf(new Uint8Array(bytes));
  const mesh = model.primitives[0].mesh;
  assert.equal(mesh.positions.length / 3, 67600);
  assert.ok(mesh.indices instanceof Uint32Array, "indices above 65,535 need 32-bit storage");
  assert.equal(mesh.indices.length / 3, 259 * 259 * 2);
  let max = 0;
  for (const i of mesh.indices) max = Math.max(max, i);
  assert.equal(max, 67599, "largest index reaches the last vertex, not truncated");
});

test("a small mesh keeps 16-bit indices", async () => {
  const bytes = await readFile(join(root, "test/fixtures/two-tris.glb"));
  const model = parseGltf(new Uint8Array(bytes));
  for (const p of model.primitives) assert.ok(p.mesh.indices instanceof Uint16Array);
});

test("a generated (no-index) primitive over 65,536 vertices is not rejected", () => {
  const count = 69999;   // divisible by 3 (whole triangles), above 65,536
  const pos = new Float32Array(count * 3);
  const bin = new Uint8Array(pos.byteLength);
  bin.set(new Uint8Array(pos.buffer));
  const json = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }],
    buffers: [{ byteLength: bin.byteLength }],
  };
  const model = parseGltf(buildGlb(json, bin));
  assert.ok(model.primitives[0].mesh.indices instanceof Uint32Array);
  assert.equal(model.primitives[0].mesh.indices.length, count);
});
