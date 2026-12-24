// Builds test/fixtures/bunny-draco.glb: the Stanford bunny stored as a KHR_draco_mesh_compression
// primitive. Counts and bounds are read from the decoder itself, so the fixture is never hand-edited.
// Usage: node scripts/make-draco-fixture.mjs
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "vendor/draco/x.js"));
const createDecoder = require("./draco_decoder_gltf_nodejs.js");

const draco = new Uint8Array(readFileSync(join(root, "test/fixtures/bunny.drc")));
const m = await createDecoder({});
const dec = new m.Decoder();
const buf = new m.DecoderBuffer();
buf.Init(new Int8Array(draco.buffer, draco.byteOffset, draco.byteLength), draco.byteLength);
const mesh = new m.Mesh();
const status = dec.DecodeBufferToMesh(buf, mesh);
if (!status.ok()) throw new Error(status.error_msg());
const count = mesh.num_points();
const faces = mesh.num_faces();

// Bounds from the decoded positions (glTF requires min/max on POSITION accessors).
const posId = dec.GetAttributeId(mesh, m.POSITION);
const posAttr = dec.GetAttribute(mesh, posId);
const arr = new m.DracoFloat32Array();
dec.GetAttributeFloatForAllPoints(mesh, posAttr, arr);
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) {
  const v = arr.GetValue(i * 3 + c); min[c] = Math.min(min[c], v); max[c] = Math.max(max[c], v);
}

const pad4 = (n) => (n + 3) & ~3;
const dracoPadded = new Uint8Array(pad4(draco.byteLength));
dracoPadded.set(draco);

const json = {
  asset: { version: "2.0", generator: "winter scripts/make-draco-fixture.mjs" },
  extensionsUsed: ["KHR_draco_mesh_compression"],
  extensionsRequired: ["KHR_draco_mesh_compression"],
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: "bunny" }],
  meshes: [{
    name: "bunny",
    primitives: [{
      attributes: { POSITION: 0, NORMAL: 1 },
      mode: 4,
      extensions: {
        KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0, NORMAL: 1 } },
      },
    }],
  }],
  // Accessors describe the decoded attributes; the compressed bytes live in bufferView 0.
  accessors: [
    { componentType: 5126, count, type: "VEC3", min, max },
    { componentType: 5126, count, type: "VEC3" },
  ],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: draco.byteLength }],
  buffers: [{ byteLength: dracoPadded.byteLength }],
};

const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
const jsonPadded = new Uint8Array(pad4(jsonBytes.byteLength)).fill(0x20);
jsonPadded.set(jsonBytes);

const total = 12 + 8 + jsonPadded.byteLength + 8 + dracoPadded.byteLength;
const out = new Uint8Array(total);
const dv = new DataView(out.buffer);
dv.setUint32(0, 0x46546c67, true);  // "glTF"
dv.setUint32(4, 2, true);
dv.setUint32(8, total, true);
dv.setUint32(12, jsonPadded.byteLength, true);
dv.setUint32(16, 0x4e4f534a, true); // "JSON"
out.set(jsonPadded, 20);
const binStart = 20 + jsonPadded.byteLength;
dv.setUint32(binStart, dracoPadded.byteLength, true);
dv.setUint32(binStart + 4, 0x004e4942, true); // "BIN\0"
out.set(dracoPadded, binStart + 8);

writeFileSync(join(root, "test/fixtures/bunny-draco.glb"), out);
console.log(`wrote bunny-draco.glb: ${count} vertices, ${faces} triangles, ${total} bytes`);
