// Uploads glTF primitives and their complete core metallic/roughness material maps.
import type { LoadedModel, LoadedPrimitive } from "./gltf.js";
import { createMesh, loadTexture, Mesh } from "./gl.js";

export interface GpuPrimitive {
  name: string;
  mesh: Mesh;
  /** Skin index into the source model's skins, for skinned primitives. */
  skin?: number;
  color: [number, number, number];
  texture: WebGLTexture | null;
  normalTexture: WebGLTexture | null;
  metallicRoughnessTexture: WebGLTexture | null;
  emissiveTexture: WebGLTexture | null;
  metallic: number;
  roughness: number;
  emissive: [number, number, number];
}
export interface GpuModel {
  primitives: GpuPrimitive[];
  min: [number, number, number];
  max: [number, number, number];
  warnings: string[];
  dispose(): void;
}

export async function uploadModel(gl: WebGL2RenderingContext, model: LoadedModel, textureCache: Map<string, WebGLTexture> = new Map()): Promise<GpuModel> {
  const warnings: string[] = [], primitives: GpuPrimitive[] = [], meshes: Mesh[] = [], ownedTextures = new Set<WebGLTexture>();
  let textureSerial = 0;
  const upload = async (p: LoadedPrimitive, kind: string, image?: LoadedPrimitive["textureImage"], srgb = false): Promise<WebGLTexture | null> => {
    if (!image) return null;
    const url = URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mimeType }));
    const key = `winter:${kind}:${textureSerial++}:${image.bytes.byteLength}`;
    try {
      const tex = await loadTexture(gl, url, textureCache, srgb);
      textureCache.delete(url);
      textureCache.set(key, tex);
      ownedTextures.add(tex);
      return tex;
    } catch (e) {
      warnings.push(`primitive "${p.name}": ${kind} texture failed (${(e as Error).message})`);
      return null;
    } finally { URL.revokeObjectURL(url); }
  };
  for (const p of model.primitives) {
    const mesh = createMesh(gl, p.mesh); meshes.push(mesh);
    const [texture, normalTexture, metallicRoughnessTexture, emissiveTexture] = await Promise.all([
      upload(p, "base-color", p.textureImage, true), upload(p, "normal", p.normalTextureImage),
      upload(p, "metallic-roughness", p.metallicRoughnessTextureImage), upload(p, "emissive", p.emissiveTextureImage, true),
    ]);
    primitives.push({ name:p.name, mesh, skin:p.skin, color:[p.baseColor[0],p.baseColor[1],p.baseColor[2]], texture, normalTexture,
      metallicRoughnessTexture, emissiveTexture, metallic:p.metallicFactor, roughness:p.roughnessFactor, emissive:p.emissiveFactor });
  }
  let disposed = false;
  return { primitives, min:model.min, max:model.max, warnings, dispose() {
    if (disposed) return; disposed=true;
    for (const m of meshes) { gl.deleteVertexArray(m.vao); for (const b of m.buffers) gl.deleteBuffer(b); }
    for (const t of ownedTextures) gl.deleteTexture(t);
    for (const [key, value] of textureCache) if (ownedTextures.has(value)) textureCache.delete(key);
  }};
}
