// Offline Draco compressor for static glTF/GLB meshes.
//
// It rewrites eligible triangle primitives as KHR_draco_mesh_compression, which the engine's
// loader (src/render/gltf.ts) decodes when a decoder is passed in. Everything else is copied
// through unchanged. Compression is skipped, with a reason, for:
//   - skinned primitives (JOINTS_0 / WEIGHTS_0): the Draco path only carries POSITION, NORMAL and
//     TEXCOORD_0, so skinning data would be lost. Skinned meshes stay uncompressed.
//   - morph targets, sparse accessors, non-triangle modes, non-float positions/normals/UVs,
//     primitives that are already Draco-compressed, and GLB files with more than one buffer.
//
// Positions are quantized (lossy). Normals and UVs are quantized more coarsely. The quantization
// bits are options, so a caller can trade size for precision.
//
// usage: node compress-glb.mjs <in.glb> <out.glb> [--position-bits 14] [--normal-bits 10] [--uv-bits 12]

import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const draco3dgltf = require("draco3dgltf");

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const MODE_TRIANGLES = 4;

const COMPONENT = {
  5120: { ctor: Int8Array, size: 1 }, 5121: { ctor: Uint8Array, size: 1 },
  5122: { ctor: Int16Array, size: 2 }, 5123: { ctor: Uint16Array, size: 2 },
  5125: { ctor: Uint32Array, size: 4 }, 5126: { ctor: Float32Array, size: 4 },
};
const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error("not a GLB file (bad magic)");
  if (dv.getUint32(4, true) !== 2) throw new Error("only glTF 2.0 GLB is supported");
  let json = null, bin = null, off = 12;
  while (off < bytes.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(data));
    else if (type === CHUNK_BIN) bin = data;
    off += 8 + len;
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { json, bin: bin ?? new Uint8Array(0) };
}

export function buildGlb(json, bin) {
  const jsonText = JSON.stringify(json);
  const jsonBytes = new TextEncoder().encode(jsonText);
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + (bin.length ? 8 + bin.length + binPad : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonBytes.length + jsonPad);
  let p = 20 + jsonBytes.length + jsonPad;
  if (bin.length) {
    dv.setUint32(p, bin.length + binPad, true);
    dv.setUint32(p + 4, CHUNK_BIN, true);
    out.set(bin, p + 8);
    p += 8 + bin.length + binPad;
  }
  return out;
}

// Reads an accessor into a tightly packed typed array (no stride, no normalization applied).
function readAccessor(json, bin, index) {
  const acc = json.accessors[index];
  const comp = COMPONENT[acc.componentType];
  if (!comp) throw new Error(`accessor ${index}: unknown componentType ${acc.componentType}`);
  const n = TYPE_COUNT[acc.type];
  const view = json.bufferViews[acc.bufferView];
  const stride = view.byteStride ?? comp.size * n;
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const out = new comp.ctor(acc.count * n);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < n; c++) {
      const o = base + i * stride + c * comp.size;
      out[i * n + c] = readScalar(dv, o, acc.componentType);
    }
  }
  return out;
}

function readScalar(dv, o, componentType) {
  switch (componentType) {
    case 5120: return dv.getInt8(o);
    case 5121: return dv.getUint8(o);
    case 5122: return dv.getInt16(o, true);
    case 5123: return dv.getUint16(o, true);
    case 5125: return dv.getUint32(o, true);
    case 5126: return dv.getFloat32(o, true);
    default: throw new Error(`unsupported componentType ${componentType}`);
  }
}

// Why a primitive is left alone, or null when it can be compressed.
export function skipReason(json, prim) {
  if (prim.extensions?.KHR_draco_mesh_compression) return "already Draco-compressed";
  if ((prim.mode ?? MODE_TRIANGLES) !== MODE_TRIANGLES) return "not a triangle primitive";
  if (prim.targets?.length) return "has morph targets";
  if (prim.attributes.JOINTS_0 !== undefined || prim.attributes.WEIGHTS_0 !== undefined) return "skinned (JOINTS_0/WEIGHTS_0 would be lost)";
  if (prim.indices === undefined) return "no index buffer";
  if (prim.attributes.POSITION === undefined) return "no POSITION attribute";
  const check = [["POSITION", 5126, "VEC3"], ["NORMAL", 5126, "VEC3"], ["TEXCOORD_0", 5126, "VEC2"]];
  for (const [sem, ct, type] of check) {
    const idx = prim.attributes[sem];
    if (idx === undefined) continue;
    const acc = json.accessors[idx];
    if (acc.sparse) return `${sem} is a sparse accessor`;
    if (acc.componentType !== ct || acc.type !== type) return `${sem} is not ${type} float`;
    if (acc.bufferView === undefined) return `${sem} has no bufferView`;
  }
  for (const attr of Object.keys(prim.attributes)) {
    if (!["POSITION", "NORMAL", "TEXCOORD_0"].includes(attr)) return `has attribute ${attr} the compressor does not carry`;
  }
  if (json.accessors[prim.indices].sparse) return "sparse index accessor";
  return null;
}

// Encodes one primitive. Returns the Draco bytes and the attribute order used.
export async function encodePrimitive(json, bin, prim, quant, encoderModulePromise) {
  const m = await encoderModulePromise;
  const indexAcc = readAccessor(json, bin, prim.indices);
  const faceCount = indexAcc.length / 3;
  const indices = Uint32Array.from(indexAcc);
  const positions = readAccessor(json, bin, prim.attributes.POSITION);
  const pointCount = positions.length / 3;

  const mesh = new m.Mesh();
  const builder = new m.MeshBuilder();
  builder.AddFacesToMesh(mesh, faceCount, indices);
  const order = [];
  const add = (sem, enc, stride, data) => {
    builder.AddFloatAttributeToMesh(mesh, enc, pointCount, stride, data);
    order.push(sem);
  };
  add("POSITION", m.POSITION, 3, Float32Array.from(positions));
  if (prim.attributes.NORMAL !== undefined) {
    const n = readAccessor(json, bin, prim.attributes.NORMAL);
    if (n.length !== pointCount * 3) throw new Error("NORMAL count does not match POSITION");
    add("NORMAL", m.NORMAL, 3, Float32Array.from(n));
  }
  if (prim.attributes.TEXCOORD_0 !== undefined) {
    const uv = readAccessor(json, bin, prim.attributes.TEXCOORD_0);
    if (uv.length !== pointCount * 2) throw new Error("TEXCOORD_0 count does not match POSITION");
    add("TEXCOORD_0", m.TEX_COORD, 2, Float32Array.from(uv));
  }

  const encoder = new m.Encoder();
  encoder.SetEncodingMethod(m.MESH_EDGEBREAKER_ENCODING);
  encoder.SetAttributeQuantization(m.POSITION, quant.position);
  if (order.includes("NORMAL")) encoder.SetAttributeQuantization(m.NORMAL, quant.normal);
  if (order.includes("TEXCOORD_0")) encoder.SetAttributeQuantization(m.TEX_COORD, quant.uv);
  const encoded = new m.DracoInt8Array();
  const len = encoder.EncodeMeshToDracoBuffer(mesh, encoded);
  if (len <= 0) throw new Error("Draco encoding failed");
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = encoded.GetValue(i);
  m.destroy(encoded); m.destroy(encoder); m.destroy(builder); m.destroy(mesh);
  return { bytes, order, pointCount, faceCount };
}

// Main entry: returns { glb, report } where report lists each primitive's outcome.
export async function compressGlb(inputBytes, options = {}) {
  const quant = {
    position: options.positionBits ?? 14,
    normal: options.normalBits ?? 10,
    uv: options.uvBits ?? 12,
  };
  const { json, bin } = parseGlb(inputBytes);
  const report = [];
  if ((json.buffers?.length ?? 0) > 1) throw new Error("GLB with more than one buffer is not supported");
  json.bufferViews ??= [];
  json.accessors ??= [];
  json.meshes ??= [];

  const encoderModule = draco3dgltf.createEncoderModule({});
  const dracoBlobs = [];   // { prim, bytes, order }
  for (const mesh of json.meshes) {
    for (const prim of mesh.primitives) {
      const why = skipReason(json, prim);
      if (why) { report.push({ mesh: mesh.name ?? "", status: "kept", reason: why }); continue; }
      const enc = await encodePrimitive(json, bin, prim, quant, encoderModule);
      dracoBlobs.push({ prim, ...enc });
      report.push({ mesh: mesh.name ?? "", status: "compressed", vertices: enc.pointCount, triangles: enc.faceCount, bytes: enc.bytes.length });
    }
  }
  if (dracoBlobs.length === 0) return { glb: inputBytes, report, changed: false };

  // Remove the uncompressed attributes and indices from compressed primitives.
  for (const { prim } of dracoBlobs) {
    prim.extensions ??= {};
    delete prim.indices;
    prim.attributes = {};
  }

  // Which accessors are still referenced after that.
  const usedAccessors = new Set();
  const mark = (i) => { if (i !== undefined) usedAccessors.add(i); };
  for (const mesh of json.meshes) for (const prim of mesh.primitives) {
    mark(prim.indices);
    for (const v of Object.values(prim.attributes ?? {})) mark(v);
    for (const t of prim.targets ?? []) for (const v of Object.values(t)) mark(v);
  }
  for (const anim of json.animations ?? []) for (const s of anim.samplers) { mark(s.input); mark(s.output); }
  for (const skin of json.skins ?? []) mark(skin.inverseBindMatrices);

  // Keep the original accessors that are still used, in order, and remap their indices.
  const keptAccessorIdx = [...usedAccessors].sort((a, b) => a - b);
  const accMap = new Map(keptAccessorIdx.map((oldI, newI) => [oldI, newI]));
  const usedViews = new Set();
  for (const i of keptAccessorIdx) if (json.accessors[i].bufferView !== undefined) usedViews.add(json.accessors[i].bufferView);
  for (const img of json.images ?? []) if (img.bufferView !== undefined) usedViews.add(img.bufferView);
  const keptViewIdx = [...usedViews].sort((a, b) => a - b);
  const viewMap = new Map(keptViewIdx.map((oldV, newV) => [oldV, newV]));

  // Repack the binary buffer: kept original views first, then the Draco blobs.
  const chunks = [];
  let offset = 0;
  const place = (bytes) => { const at = offset; chunks.push(bytes); offset += bytes.length; offset += (4 - (offset % 4)) % 4; return at; };
  const newViews = [];
  for (const oldV of keptViewIdx) {
    const v = json.bufferViews[oldV];
    const start = (v.byteOffset ?? 0);
    const at = place(bin.subarray(start, start + v.byteLength));
    newViews.push({ ...v, buffer: 0, byteOffset: at });
  }
  const newAccessors = keptAccessorIdx.map(oldI => {
    const a = { ...json.accessors[oldI] };
    if (a.bufferView !== undefined) a.bufferView = viewMap.get(a.bufferView);
    return a;
  });

  // Draco views are appended after the kept views.
  for (const b of dracoBlobs) {
    const at = place(b.bytes);
    newViews.push({ buffer: 0, byteOffset: at, byteLength: b.bytes.length });
    b.viewIndex = newViews.length - 1;
  }

  // Rewrite references in meshes, animations and skins.
  for (const mesh of json.meshes) for (const prim of mesh.primitives) {
    if (prim.indices !== undefined) prim.indices = accMap.get(prim.indices);
    if (prim.attributes) for (const k of Object.keys(prim.attributes)) prim.attributes[k] = accMap.get(prim.attributes[k]);
    for (const t of prim.targets ?? []) for (const k of Object.keys(t)) t[k] = accMap.get(t[k]);
  }
  for (const anim of json.animations ?? []) for (const s of anim.samplers) { s.input = accMap.get(s.input); s.output = accMap.get(s.output); }
  for (const skin of json.skins ?? []) if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = accMap.get(skin.inverseBindMatrices);
  for (const img of json.images ?? []) if (img.bufferView !== undefined) img.bufferView = viewMap.get(img.bufferView);

  // Attach the Draco extension to each compressed primitive.
  for (const b of dracoBlobs) {
    const attributes = {};
    b.order.forEach((sem, uniqueId) => { attributes[sem] = uniqueId; });
    b.prim.extensions.KHR_draco_mesh_compression = { bufferView: b.viewIndex, attributes };
  }

  json.accessors = newAccessors;
  json.bufferViews = newViews;
  json.buffers = [{ byteLength: offset }];
  const extUsed = new Set(json.extensionsUsed ?? []);
  extUsed.add("KHR_draco_mesh_compression");
  json.extensionsUsed = [...extUsed];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), "KHR_draco_mesh_compression"])];

  const packed = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) {
    packed.set(c, p);
    p += c.length;
    p += (4 - (p % 4)) % 4;
  }
  return { glb: buildGlb(json, packed), report, changed: true };
}

// ---- command line ----
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = process.argv.slice(2);
  const flag = (name, dflt) => { const i = args.indexOf(name); if (i < 0) return dflt; const v = Number(args[i + 1]); args.splice(i, 2); return v; };
  const options = { positionBits: flag("--position-bits", 14), normalBits: flag("--normal-bits", 10), uvBits: flag("--uv-bits", 12) };
  const [inPath, outPath] = args;
  if (!inPath || !outPath) {
    console.error("usage: node compress-glb.mjs <in.glb> <out.glb> [--position-bits 14] [--normal-bits 10] [--uv-bits 12]");
    process.exit(2);
  }
  const input = new Uint8Array(await readFile(inPath));
  const { glb, report, changed } = await compressGlb(input, options);
  await writeFile(outPath, glb);
  for (const r of report) console.log(r.status === "compressed" ? `compressed ${r.mesh}: ${r.vertices} vertices, ${r.triangles} triangles, ${r.bytes} bytes` : `kept ${r.mesh}: ${r.reason}`);
  console.log(`${inPath} (${input.length} bytes) -> ${outPath} (${glb.length} bytes)${changed ? "" : " [nothing compressed]"}`);
}
