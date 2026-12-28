// Loader for static glTF 2.0 / GLB models. Pure: no DOM, no GL, so it runs in Node tests.
// Supports: binary .glb and .gltf with embedded (data URI) buffers, node TRS and matrix
// transforms, triangle primitives, POSITION/NORMAL/TEXCOORD_0, baseColorFactor, and
// embedded textures returned as raw image bytes. Not supported yet (rejected with an error
// rather than loaded wrongly): morph targets, non-triangle primitives. Animation channels are imported per skin.
// Skinned meshes: JOINTS_0/WEIGHTS_0 and skins (joint nodes + inverse bind matrices) are loaded.
// Joint matrices and the GPU skinning draw path are separate steps.
// Indices are 32-bit when a primitive has more than 65,536 vertices.
// KHR_draco_mesh_compression: supported when a decoder is passed in (see draco.ts). Without one,
// a compressed primitive is rejected with an error.
import type { MeshData } from "./geometry.js";
import type { DracoDecodeFn, DracoMeshData } from "./draco.js";
import { readSkinSkeleton } from "./gltf-animation.js";
import type { AnimationClip, Skeleton } from "../game/runtime/animation.js";

export interface LoadedPrimitive {
  name: string;
  mesh: MeshData;                     // positions/normals already transformed to model space
  baseColor: [number, number, number, number];
  textureImage?: { mimeType: string; bytes: Uint8Array };
  normalTextureImage?: { mimeType: string; bytes: Uint8Array };
  metallicRoughnessTextureImage?: { mimeType: string; bytes: Uint8Array };
  emissiveTextureImage?: { mimeType: string; bytes: Uint8Array };
  metallicFactor: number;
  roughnessFactor: number;
  emissiveFactor: [number, number, number];
  /** Index into LoadedModel.skins for skinned primitives. */
  skin?: number;
}

export interface LoadedSkin {
  name: string;
  joints: number[];                  // glTF node indices, in joint order
  inverseBindMatrices: Float32Array; // 16 floats per joint, column-major
  skeleton: Skeleton;                // joint nodes in joint order (parents resolved)
  clips: AnimationClip[];            // animations that move this skin's joints
  rootTransform: Float32Array;       // static transforms above the skeleton root (column-major)
}

export interface LoadedModel {
  primitives: LoadedPrimitive[];
  skins?: LoadedSkin[];
  min: [number, number, number];
  max: [number, number, number];
}

const GLB_MAGIC = 0x46546c67;   // "glTF"
const CHUNK_JSON = 0x4e4f534a;  // "JSON"
const CHUNK_BIN = 0x004e4942;   // "BIN\0"

const COMPONENT: Record<number, { size: number; read: (dv: DataView, o: number) => number }> = {
  5121: { size: 1, read: (dv, o) => dv.getUint8(o) },
  5123: { size: 2, read: (dv, o) => dv.getUint16(o, true) },
  5125: { size: 4, read: (dv, o) => dv.getUint32(o, true) },
  5126: { size: 4, read: (dv, o) => dv.getFloat32(o, true) },
};
const TYPE_COUNT: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export interface ParseOptions {
  draco?: DracoDecodeFn;   // needed only for KHR_draco_mesh_compression
}

// Picks 16-bit indices when every value fits (smaller and faster), else 32-bit.
export function toIndexArray(values: ArrayLike<number>): Uint16Array | Uint32Array {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
  return max <= 65535 ? Uint16Array.from(values) : Uint32Array.from(values);
}

export function parseGltf(input: ArrayBuffer | Uint8Array, opts: ParseOptions = {}): LoadedModel {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv0 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let json: any;
  let bin: Uint8Array | undefined;
  if (bytes.byteLength >= 12 && dv0.getUint32(0, true) === GLB_MAGIC) {
    const version = dv0.getUint32(4, true);
    if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
    let off = 12;
    while (off < bytes.byteLength) {
      const len = dv0.getUint32(off, true);
      const type = dv0.getUint32(off + 4, true);
      const data = bytes.subarray(off + 8, off + 8 + len);
      if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(data));
      else if (type === CHUNK_BIN) bin = data;
      off += 8 + len;
    }
  } else {
    json = JSON.parse(new TextDecoder().decode(bytes));
  }
  if (!json) throw new Error("glTF has no JSON chunk");

  const buffers: Uint8Array[] = (json.buffers ?? []).map((b: any, i: number) => {
    if (b.uri === undefined) {
      if (i === 0 && bin) return bin;
      throw new Error(`buffer ${i} has no data`);
    }
    if (!b.uri.startsWith("data:")) throw new Error("external buffer files are not loaded; embed them (GLB or data URI)");
    const comma = b.uri.indexOf(",");
    return Uint8Array.from(atob(b.uri.slice(comma + 1)), c => c.charCodeAt(0));
  });

  const images = json.images ?? [];
  const textures = json.textures ?? [];

  function readAccessor(index: number): { data: Float32Array | Uint32Array; count: number; components: number } {
    const acc = json.accessors[index];
    const comp = COMPONENT[acc.componentType];
    if (!comp) throw new Error(`unsupported componentType ${acc.componentType}`);
    const components = TYPE_COUNT[acc.type];
    if (!components) throw new Error(`unsupported accessor type ${acc.type}`);
    if (acc.bufferView === undefined) throw new Error("sparse or empty accessors are not supported");
    const view = json.bufferViews[acc.bufferView];
    const buf = buffers[view.buffer];
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = view.byteStride ?? comp.size * components;
    const out = new Float32Array(acc.count * components);
    for (let i = 0; i < acc.count; i++) {
      for (let c = 0; c < components; c++) {
        const v = comp.read(dv, base + i * stride + c * comp.size);
        out[i * components + c] = acc.normalized && acc.componentType !== 5126 ? v / maxNorm(acc.componentType) : v;
      }
    }
    return { data: out, count: acc.count, components };
  }

  // Node transform as a column-major 4x4.
  function nodeMatrix(node: any): number[] {
    if (node.matrix) return node.matrix;
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale ?? [1, 1, 1];
    const [tx, ty, tz] = node.translation ?? [0, 0, 0];
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    return [
      (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
      2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
      2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
      tx, ty, tz, 1,
    ];
  }
  function mul(a: number[], b: number[]): number[] {
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
    return o;
  }

  const primitives: LoadedPrimitive[] = [];
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  // Skinned primitives keep their bind-pose positions: glTF ignores the skinned node's own
  // transform, and the joint matrices move the vertices at draw time.
  const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function addMesh(meshIndex: number, world: number[], name: string, skinIndex?: number) {
    const mesh = json.meshes[meshIndex];
    const skinned = skinIndex !== undefined;
    const m = skinned ? IDENTITY_MATRIX : world;
    for (const prim of mesh.primitives) {
      if ((prim.mode ?? 4) !== 4) throw new Error(`primitive mode ${prim.mode} is not supported (triangles only)`);
      if (prim.targets) throw new Error("morph targets are not supported yet");
      if (skinned !== (prim.attributes.JOINTS_0 !== undefined)) {
        throw new Error(`mesh "${name}": a skinned node needs JOINTS_0 on its primitives (and only then)`);
      }
      if (skinned && prim.attributes.WEIGHTS_0 === undefined) throw new Error(`mesh "${name}": JOINTS_0 without WEIGHTS_0`);
      // KHR_draco_mesh_compression: the attributes come from the decoder, not from accessors.
      const dracoExt = prim.extensions?.KHR_draco_mesh_compression;
      let decoded: DracoMeshData | null = null;
      if (dracoExt) {
        if (!opts.draco) {
          throw new Error("KHR_draco_mesh_compression needs a Draco decoder: create one with createDracoDecoder() and pass it to parseGltf");
        }
        const view = json.bufferViews[dracoExt.bufferView];
        const buf = buffers[view.buffer];
        const start = view.byteOffset ?? 0;
        decoded = opts.draco(buf.subarray(start, start + view.byteLength), dracoExt.attributes ?? {});
      }
      const pos = decoded ? { data: decoded.positions, count: decoded.count } : readAccessor(prim.attributes.POSITION);
      const count = pos.count;
      const positions = new Float32Array(count * 3);
      const normals = new Float32Array(count * 3);
      const tangents = new Float32Array(count * 4);
      const uvTangents = prim.attributes.TANGENT !== undefined ? readAccessor(prim.attributes.TANGENT) : null;
      const uvs = new Float32Array(count * 2);
      const nrm = decoded
        ? (decoded.normals ? { data: decoded.normals } : null)
        : (prim.attributes.NORMAL !== undefined ? readAccessor(prim.attributes.NORMAL) : null);
      const uv = decoded
        ? (decoded.uvs ? { data: decoded.uvs } : null)
        : (prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(prim.attributes.TEXCOORD_0) : null);
      for (let i = 0; i < count; i++) {
        const x = pos.data[i * 3], y = pos.data[i * 3 + 1], z = pos.data[i * 3 + 2];
        const px = m[0] * x + m[4] * y + m[8] * z + m[12];
        const py = m[1] * x + m[5] * y + m[9] * z + m[13];
        const pz = m[2] * x + m[6] * y + m[10] * z + m[14];
        positions.set([px, py, pz], i * 3);
        bmin[0] = Math.min(bmin[0], px); bmin[1] = Math.min(bmin[1], py); bmin[2] = Math.min(bmin[2], pz);
        bmax[0] = Math.max(bmax[0], px); bmax[1] = Math.max(bmax[1], py); bmax[2] = Math.max(bmax[2], pz);
        if (nrm) {
          const nx = nrm.data[i * 3], ny = nrm.data[i * 3 + 1], nz = nrm.data[i * 3 + 2];
          let qx = m[0] * nx + m[4] * ny + m[8] * nz;
          let qy = m[1] * nx + m[5] * ny + m[9] * nz;
          let qz = m[2] * nx + m[6] * ny + m[10] * nz;
          const l = Math.hypot(qx, qy, qz) || 1;
          normals.set([qx / l, qy / l, qz / l], i * 3);
        } else {
          normals.set([0, 1, 0], i * 3);
        }
        if (uv) uvs.set([uv.data[i * 2], uv.data[i * 2 + 1]], i * 2);
        if (uvTangents) {
          const tx=uvTangents.data[i*4], ty=uvTangents.data[i*4+1], tz=uvTangents.data[i*4+2];
          const qx=m[0]*tx+m[4]*ty+m[8]*tz, qy=m[1]*tx+m[5]*ty+m[9]*tz, qz=m[2]*tx+m[6]*ty+m[10]*tz;
          const l=Math.hypot(qx,qy,qz)||1;
          tangents.set([qx/l,qy/l,qz/l,uvTangents.data[i*4+3]],i*4);
        }
      }
      let indices: Uint16Array | Uint32Array;
      if (decoded) {
        indices = toIndexArray(decoded.indices);
      } else if (prim.indices !== undefined) {
        indices = toIndexArray(readAccessor(prim.indices).data);
      } else {
        indices = toIndexArray(Uint32Array.from({ length: count }, (_, i) => i));
      }
      if (indices.length % 3 !== 0) throw new Error("index count is not a multiple of 3");

      const mat = prim.material !== undefined ? json.materials?.[prim.material] : undefined;
      const pbr = mat?.pbrMetallicRoughness ?? {};
      const baseColor = (pbr.baseColorFactor ?? [1, 1, 1, 1]) as [number, number, number, number];
      const readTextureImage = (textureIndex: number | undefined): LoadedPrimitive["textureImage"] => {
        if (textureIndex === undefined) return undefined;
        const img = images[textures[textureIndex]?.source];
        if (!img) return undefined;
        if (img.bufferView !== undefined) {
          const view = json.bufferViews[img.bufferView]; const buf = buffers[view.buffer];
          return { mimeType: img.mimeType ?? "image/png", bytes: buf.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength) };
        }
        if (typeof img.uri === "string" && img.uri.startsWith("data:")) {
          const comma=img.uri.indexOf(","), meta=img.uri.slice(5,comma);
          return { mimeType: meta.split(";")[0] || "image/png", bytes: Uint8Array.from(atob(img.uri.slice(comma+1)), c=>c.charCodeAt(0)) };
        }
        return undefined;
      };
      const textureImage = readTextureImage(pbr.baseColorTexture?.index);
      const normalTextureImage = readTextureImage(mat?.normalTexture?.index);
      const metallicRoughnessTextureImage = readTextureImage(pbr.metallicRoughnessTexture?.index);
      const emissiveTextureImage = readTextureImage(mat?.emissiveTexture?.index);
      const emissive = (mat?.emissiveFactor ?? [0,0,0]) as [number,number,number];
      const metallicFactor = pbr.metallicFactor ?? 1;
      const roughnessFactor = pbr.roughnessFactor ?? 1;
      let joints: Uint16Array | undefined, weights: Float32Array | undefined;
      if (skinned) {
        const j = readAccessor(prim.attributes.JOINTS_0), w = readAccessor(prim.attributes.WEIGHTS_0);
        if (j.count !== count || w.count !== count || j.components !== 4 || w.components !== 4) {
          throw new Error(`mesh "${name}": JOINTS_0 and WEIGHTS_0 must be VEC4 with one entry per vertex`);
        }
        joints = Uint16Array.from(j.data);
        weights = Float32Array.from(w.data);
      }
      primitives.push({
        name,
        mesh: { positions, normals, uvs, tangents: uvTangents ? tangents : undefined, indices, joints, weights },
        baseColor, textureImage, normalTextureImage, metallicRoughnessTextureImage, emissiveTextureImage,
        metallicFactor, roughnessFactor, emissiveFactor: emissive, skin: skinIndex,
      });
    }
  }

  function visit(nodeIndex: number, parent: number[], seen: Set<number>) {
    if (seen.has(nodeIndex)) throw new Error("glTF node cycle");
    seen.add(nodeIndex);
    const node = json.nodes[nodeIndex];
    const world = mul(parent, nodeMatrix(node));
    if (node.mesh !== undefined) addMesh(node.mesh, world, node.name ?? `node${nodeIndex}`, node.skin);
    for (const c of node.children ?? []) visit(c, world, seen);
  }

  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const sceneIndex = json.scene ?? 0;
  const roots: number[] = json.scenes?.[sceneIndex]?.nodes ?? json.nodes?.map((_: unknown, i: number) => i) ?? [];
  const seen = new Set<number>();
  for (const r of roots) visit(r, identity, seen);
  if (primitives.length === 0) throw new Error("glTF contains no mesh primitives");
  const skins: LoadedSkin[] = (json.skins ?? []).map((sk: any, i: number) => {
    const joints: number[] = sk.joints ?? [];
    if (joints.length === 0) throw new Error(`skin ${i} has no joints`);
    for (const j of joints) if (!json.nodes?.[j]) throw new Error(`skin ${i} references missing node ${j}`);
    let ibm: Float32Array;
    if (sk.inverseBindMatrices !== undefined) {
      const acc = readAccessor(sk.inverseBindMatrices);
      if (acc.components !== 16 || acc.count !== joints.length) {
        throw new Error(`skin ${i}: inverseBindMatrices must be MAT4 with one entry per joint`);
      }
      ibm = Float32Array.from(acc.data);
    } else {
      ibm = new Float32Array(joints.length * 16);
      for (let k = 0; k < joints.length; k++) ibm.set(IDENTITY_MATRIX, k * 16);
    }
    const { skeleton, clips, rootTransform } = readSkinSkeleton(json, i, readAccessor);
    // The generic palette (buildSkinPalette) reads the inverse bind matrices from the skeleton.
    // Without them every palette entry is missing the bind offset, and the mesh deforms wrongly.
    skeleton.inverseBindMatrices = Array.from({ length: joints.length }, (_, k) => ibm.subarray(k * 16, k * 16 + 16));
    return { name: sk.name ?? `skin${i}`, joints, inverseBindMatrices: ibm, skeleton, clips, rootTransform };
  });
  return { primitives, min: bmin, max: bmax, skins };
}

function maxNorm(componentType: number): number {
  return componentType === 5121 ? 255 : componentType === 5123 ? 65535 : 4294967295;
}
