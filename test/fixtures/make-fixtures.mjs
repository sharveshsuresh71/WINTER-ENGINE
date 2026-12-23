// Writes test/fixtures/two-tris.glb: a parent triangle (red material), a child triangle
// (blue material) and a textured quad whose texture is an embedded 4x4 checker PNG.
// Run: node test/fixtures/make-fixtures.mjs   (the committed .glb is what the tests load)
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));

// --- minimal PNG encoder (RGB, 8 bit, no filtering) so the fixture has no image dependency ---
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function checkerPng(size, cell) {
  const raw = new Uint8Array(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const on = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = on ? 250 : 30; raw[o + 1] = on ? 240 : 40; raw[o + 2] = on ? 60 : 200;
    }
  }
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, size); dv.setUint32(4, size); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// --- geometry ---
const triPos = new Float32Array([-0.8, -0.6, 0, 0.8, -0.6, 0, 0, 0.8, 0]);
const triNrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
const triUv = new Float32Array([0, 0, 1, 0, 0.5, 1]);
const triIdx = new Uint16Array([0, 1, 2]);
const quadPos = new Float32Array([-0.9, -0.9, 0, 0.9, -0.9, 0, 0.9, 0.9, 0, -0.9, 0.9, 0]);
const quadNrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
const quadUv = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
const quadIdx = new Uint16Array([0, 1, 2, 0, 2, 3]);
const png = checkerPng(64, 8);

// Pack every buffer view on a 4-byte boundary.
const parts = [triPos, triNrm, triUv, triIdx, quadPos, quadNrm, quadUv, quadIdx, png];
const offsets = [];
let total = 0;
for (const p of parts) { total = Math.ceil(total / 4) * 4; offsets.push(total); total += p.byteLength; }
const bin = new Uint8Array(Math.ceil(total / 4) * 4);
parts.forEach((p, i) => bin.set(new Uint8Array(p.buffers ?? p.buffer ?? p), offsets[i]));

const view = (i, byteLength) => ({ buffer: 0, byteOffset: offsets[i], byteLength });
const json = {
  asset: { version: "2.0", generator: "winter fixture" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [
    { name: "root", mesh: 0, children: [1, 2] },
    { name: "tri-b", mesh: 1, translation: [1.5, 0, 0] },
    { name: "quad", mesh: 2, translation: [-2.6, 0, 0] },
  ],
  meshes: [
    { name: "tri-a", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] },
    { name: "tri-b", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 1 }] },
    { name: "quad", primitives: [{ attributes: { POSITION: 4, NORMAL: 5, TEXCOORD_0: 6 }, indices: 7, material: 2 }] },
  ],
  materials: [
    { name: "red", pbrMetallicRoughness: { baseColorFactor: [0.9, 0.2, 0.1, 1], metallicFactor: 0, roughnessFactor: 0.8 } },
    { name: "blue", pbrMetallicRoughness: { baseColorFactor: [0.1, 0.3, 0.9, 1], metallicFactor: 0, roughnessFactor: 0.8 } },
    { name: "checker", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.9 } },
  ],
  textures: [{ source: 0 }],
  images: [{ mimeType: "image/png", bufferView: 8 }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.8, -0.6, 0], max: [0.8, 0.8, 0] },
    { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
    { bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
    { bufferView: 3, componentType: 5123, count: 3, type: "SCALAR" },
    { bufferView: 4, componentType: 5126, count: 4, type: "VEC3", min: [-0.9, -0.9, 0], max: [0.9, 0.9, 0] },
    { bufferView: 5, componentType: 5126, count: 4, type: "VEC3" },
    { bufferView: 6, componentType: 5126, count: 4, type: "VEC2" },
    { bufferView: 7, componentType: 5123, count: 6, type: "SCALAR" },
  ],
  bufferViews: [
    view(0), view(1), view(2), view(3), view(4), view(5), view(6), view(7), view(8),
  ].map((v, i) => ({ ...v, byteLength: parts[i].byteLength })),
  buffers: [{ byteLength: bin.length }],
};
// The image bufferView is index 8 and points at the PNG bytes.
json.bufferViews[8].byteLength = png.byteLength;

function glb(jsonObj, binBytes) {
  const jb = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jPad = (4 - (jb.length % 4)) % 4;
  const jl = jb.length + jPad, bl = binBytes.length;
  const len = 12 + 8 + jl + 8 + bl;
  const out = new Uint8Array(len);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, len, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jb, 20); out.fill(0x20, 20 + jb.length, 20 + jl);
  const bo = 20 + jl;
  dv.setUint32(bo, bl, true); dv.setUint32(bo + 4, 0x004e4942, true);
  out.set(binBytes, bo + 8);
  return out;
}

writeFileSync(join(here, "two-tris.glb"), glb(json, bin));
console.log("wrote test/fixtures/two-tris.glb");
