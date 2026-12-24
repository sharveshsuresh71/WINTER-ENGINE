import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGltf } from "../dist/render/gltf.js";

// Builds a GLB in memory: one triangle, a node translation, a uint16 index buffer, a base colour.
function buildGlb(json, binBytes) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (binBytes.length % 4)) % 4;
  const jl = jsonBytes.length + jsonPad, bl = binBytes.length + binPad;
  const total = 12 + 8 + jl + 8 + bl;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20); out.fill(0x20, 20 + jsonBytes.length, 20 + jl);
  const bo = 20 + jl;
  dv.setUint32(bo, bl, true); dv.setUint32(bo + 4, 0x004e4942, true);
  out.set(binBytes, bo + 8);
  return out.buffer;
}

function triangleBin() {
  const f = new Float32Array([0, 0, 0,  1, 0, 0,  0, 1, 0]);      // positions
  const n = new Float32Array([0, 0, 1,  0, 0, 1,  0, 0, 1]);      // normals
  const uv = new Float32Array([0, 0,  1, 0,  0, 1]);              // texcoords
  const idx = new Uint16Array([0, 1, 2, 0]);                      // padded to 4 bytes
  const bytes = new Uint8Array(f.byteLength + n.byteLength + uv.byteLength + idx.byteLength);
  bytes.set(new Uint8Array(f.buffer), 0);
  bytes.set(new Uint8Array(n.buffer), f.byteLength);
  bytes.set(new Uint8Array(uv.buffer), f.byteLength + n.byteLength);
  bytes.set(new Uint8Array(idx.buffer), f.byteLength + n.byteLength + uv.byteLength);
  return bytes;
}

function triangleJson(extra = {}) {
  return {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [5, 0, -2] }],
    meshes: [{ primitives: [{
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0,
    }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 0.6, 1] } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
      { bufferView: 3, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 36 },
      { buffer: 0, byteOffset: 72, byteLength: 24 },
      { buffer: 0, byteOffset: 96, byteLength: 6 },
    ],
    buffers: [{ byteLength: 104 }],
    ...extra,
  };
}

test("GLB: triangle loads with node translation applied and attributes intact", () => {
  const model = parseGltf(buildGlb(triangleJson(), triangleBin()));
  assert.equal(model.primitives.length, 1);
  const p = model.primitives[0];
  assert.deepEqual([...p.mesh.positions.slice(0, 3)], [5, 0, -2]);      // origin moved by translation
  assert.deepEqual([...p.mesh.positions.slice(3, 6)], [6, 0, -2]);
  assert.deepEqual([...p.mesh.indices], [0, 1, 2]);
  assert.deepEqual([...p.mesh.uvs.slice(2, 4)], [1, 0]);
  assert.ok(Math.abs(p.mesh.normals[2] - 1) < 1e-6, "normal stays unit length");
  assert.deepEqual(p.baseColor.map(v => Math.round(v * 10) / 10), [0.2, 0.4, 0.6, 1]);
  assert.deepEqual(model.min, [5, 0, -2]);
  assert.deepEqual(model.max, [6, 1, -2]);
});

test("glTF (JSON with data-URI buffer) loads the same triangle", () => {
  const bin = triangleBin();
  const b64 = Buffer.from(bin).toString("base64");
  const json = triangleJson({ buffers: [{ byteLength: 104, uri: `data:application/octet-stream;base64,${b64}` }] });
  const model = parseGltf(new TextEncoder().encode(JSON.stringify(json)));
  assert.deepEqual([...model.primitives[0].mesh.positions.slice(0, 3)], [5, 0, -2]);
});

test("a skinned node whose primitive has no JOINTS_0 is rejected", () => {
  const json = triangleJson({ skins: [{ joints: [0] }] });
  json.nodes[0].skin = 0;
  assert.throws(() => parseGltf(buildGlb(json, triangleBin())), /needs JOINTS_0/);
});

test("rejects non-triangle primitives", () => {
  const json = triangleJson();
  json.meshes[0].primitives[0].mode = 1; // LINES
  assert.throws(() => parseGltf(buildGlb(json, triangleBin())), /triangles only/);
});

test("rejects external buffer files and bad GLB versions", () => {
  const json = triangleJson({ buffers: [{ byteLength: 104, uri: "triangle.bin" }] });
  assert.throws(() => parseGltf(new TextEncoder().encode(JSON.stringify(json))), /external buffer/);
  const glb = new Uint8Array(buildGlb(triangleJson(), triangleBin()));
  new DataView(glb.buffer).setUint32(4, 1, true);
  assert.throws(() => parseGltf(glb), /unsupported GLB version/);
});

test("reads core glTF metallic-roughness and emissive material factors", () => {
  const json = triangleJson({ materials: [{
    pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.3, 1], metallicFactor: 0.65, roughnessFactor: 0.28 },
    emissiveFactor: [0.05, 0.1, 0.2],
  }] });
  const p = parseGltf(buildGlb(json, triangleBin())).primitives[0];
  assert.equal(p.metallicFactor, 0.65);
  assert.equal(p.roughnessFactor, 0.28);
  assert.deepEqual(p.emissiveFactor, [0.05, 0.1, 0.2]);
});

test("loads embedded glTF PBR texture slots from buffer views", () => {
  const original = triangleBin();
  const bin = new Uint8Array(original.length + 4); bin.set(original); bin.set([1,2,3,4], original.length);
  const base = triangleJson({
    buffers: [{ byteLength: bin.length }],
    bufferViews: [...triangleJson().bufferViews, { buffer: 0, byteOffset: original.length, byteLength: 4 }],
    images: [{ bufferView: 4, mimeType: "image/png" }],
    textures: [{source:0}],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: {index:0}, metallicRoughnessTexture: {index:0} }, normalTexture: {index:0}, emissiveTexture: {index:0} }],
  });
  const p = parseGltf(buildGlb(base, bin)).primitives[0];
  for (const map of [p.textureImage, p.normalTextureImage, p.metallicRoughnessTextureImage, p.emissiveTextureImage]) {
    assert.ok(map);
    assert.deepEqual([...map.bytes], [1,2,3,4]);
  }
});
