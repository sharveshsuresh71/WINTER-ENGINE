// Compresses real GLB bytes and loads the result through the engine's own glTF loader and Draco
// decoder (dist/render/gltf.js + vendor/draco). The geometry must survive within the quantization
// error, and skinned assets must be left alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compressGlb, parseGlb, buildGlb } from "../compress-glb.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const require = createRequire(import.meta.url);
const createDecoderModule = require(join(root, "vendor/draco/draco_decoder_gltf_nodejs.js"));
const { parseGltf } = await import(join(root, "dist/render/gltf.js"));
const { createDracoDecoder } = await import(join(root, "dist/render/draco.js"));

// A UV sphere, plus an unused accessor and buffer view that the output must not keep.
function sphereGlb({ segments = 32, rings = 16, extraUnused = true } = {}) {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let r = 0; r <= rings; r++) {
    const v = r / rings, phi = v * Math.PI;
    for (let s = 0; s <= segments; s++) {
      const u = s / segments, theta = u * 2 * Math.PI;
      const x = Math.sin(phi) * Math.cos(theta), y = Math.cos(phi), z = Math.sin(phi) * Math.sin(theta);
      pos.push(x * 1.5, y * 1.5, z * 1.5); nrm.push(x, y, z); uv.push(u, v);
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segments; s++) {
    const a = r * (segments + 1) + s, b = a + segments + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const f32 = (arr) => new Uint8Array(new Float32Array(arr).buffer);
  const u32 = (arr) => new Uint8Array(new Uint32Array(arr).buffer);
  const blobs = [f32(pos), f32(nrm), f32(uv), u32(idx)];
  if (extraUnused) blobs.push(f32([1, 2, 3, 4]));
  let off = 0;
  const views = blobs.map(b => { const v = { buffer: 0, byteOffset: off, byteLength: b.length }; off += b.length; return v; });
  const bin = new Uint8Array(off);
  let p = 0;
  for (const b of blobs) { bin.set(b, p); p += b.length; }
  const minmax = (arr, n) => {
    const mn = Array(n).fill(Infinity), mx = Array(n).fill(-Infinity);
    for (let i = 0; i < arr.length; i += n) for (let c = 0; c < n; c++) { mn[c] = Math.min(mn[c], arr[i + c]); mx[c] = Math.max(mx[c], arr[i + c]); }
    return { min: mn, max: mx };
  };
  const accessors = [
    { bufferView: 0, componentType: 5126, count: pos.length / 3, type: "VEC3", ...minmax(pos, 3) },
    { bufferView: 1, componentType: 5126, count: nrm.length / 3, type: "VEC3" },
    { bufferView: 2, componentType: 5126, count: uv.length / 2, type: "VEC2" },
    { bufferView: 3, componentType: 5125, count: idx.length, type: "SCALAR" },
  ];
  if (extraUnused) accessors.push({ bufferView: 4, componentType: 5126, count: 4, type: "SCALAR" });
  const json = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: bin.length }],
    bufferViews: views,
    accessors,
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, mode: 4 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  return buildGlb(json, bin);
}

// Surface area of a triangle mesh (sum of triangle areas).
function surfaceArea(m) {
  const p = m.positions, ix = m.indices;
  let total = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    total += Math.hypot(x[0], x[1], x[2]) / 2;
  }
  return total;
}

// Draco re-triangulates zero-area pole fans, so triangle-by-triangle identity is the wrong test.
// The geometry itself must match: same area, same bounds, and every vertex on the source surface.
function assertSameShape(source, decoded, radius, tol) {
  const sa = surfaceArea(source), da = surfaceArea(decoded);
  assert.ok(Math.abs(da - sa) / sa < 1e-3, `surface area ${da} vs source ${sa}`);
  for (let i = 0; i < decoded.positions.length; i += 3) {
    const r = Math.hypot(decoded.positions[i], decoded.positions[i + 1], decoded.positions[i + 2]);
    assert.ok(Math.abs(r - radius) < tol, `vertex ${i / 3} is ${r} from the centre, expected ${radius}`);
  }
  for (let c = 0; c < 3; c++) {
    const lo = (m) => Math.min(...Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + c]));
    const hi = (m) => Math.max(...Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + c]));
    assert.ok(Math.abs(lo(decoded) - lo(source)) < tol && Math.abs(hi(decoded) - hi(source)) < tol, `bounds on axis ${c}`);
  }
}

test("a static sphere compresses to KHR_draco_mesh_compression and the engine loader reads it back", async () => {
  const input = sphereGlb();
  const { glb, report, changed } = await compressGlb(input, {});
  assert.equal(changed, true);
  assert.equal(report.filter(r => r.status === "compressed").length, 1);

  const { json } = parseGlb(glb);
  assert.ok(json.extensionsUsed.includes("KHR_draco_mesh_compression"));
  assert.ok(glb.length < input.length, `output ${glb.length} should be smaller than input ${input.length}`);

  const decode = await createDracoDecoder(createDecoderModule);
  const original = parseGltf(input).primitives[0].mesh;
  const decoded = parseGltf(glb, { draco: decode }).primitives[0].mesh;

  // Draco welds identical vertices (the sphere's poles), so the count can only go down.
  assert.ok(decoded.positions.length <= original.positions.length, "no vertices added");
  assert.ok(decoded.normals && decoded.normals.length === decoded.positions.length, "normals survive");
  assert.ok(decoded.uvs && decoded.uvs.length === decoded.positions.length / 3 * 2, "uvs survive");
  // The shape survives the 14-bit position quantization.
  assertSameShape(original, decoded, 1.5, 2e-3);
});

test("the compressor drops accessors and buffer views nothing references any more", async () => {
  const input = sphereGlb({ extraUnused: true });
  const { glb } = await compressGlb(input, {});
  const { json } = parseGlb(glb);
  // Only the Draco blob remains: the original position/normal/uv/index accessors were all replaced.
  assert.equal(json.accessors.length, 0);
  assert.equal(json.bufferViews.length, 1);
  // The buffer is padded to a 4-byte boundary, as glTF requires; the view ends inside it.
  const end = json.bufferViews[0].byteOffset + json.bufferViews[0].byteLength;
  assert.ok(json.buffers[0].byteLength >= end && json.buffers[0].byteLength % 4 === 0);
});

test("a skinned character is not compressed", async () => {
  const bytes = new Uint8Array(await readFile(join(root, "assets/characters/UAL/ual.glb")));
  const { changed, report } = await compressGlb(bytes, {});
  assert.equal(changed, false);
  assert.ok(report.length > 0 && report.every(r => r.status === "kept"), "every primitive is kept");
  assert.ok(report.every(r => /skinned/.test(r.reason)), "the reason says why");
});

test("a file with no triangle meshes at all is returned unchanged", async () => {
  const json = { asset: { version: "2.0" }, buffers: [{ byteLength: 0 }], nodes: [{}], scenes: [{ nodes: [0] }], scene: 0 };
  const glb = buildGlb(json, new Uint8Array(0));
  const out = await compressGlb(glb, {});
  assert.equal(out.changed, false);
  assert.equal(out.glb, glb);
});

test("bad input fails with a clear message", async () => {
  await assert.rejects(compressGlb(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), {}), /not a GLB/);
});
