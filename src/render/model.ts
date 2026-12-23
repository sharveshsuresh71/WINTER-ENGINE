// Uploads a parsed glTF model (src/render/gltf.ts) to the GPU and draws it.
// Each primitive becomes one Mesh plus its material. Texture failures are reported in
// `warnings` and the primitive falls back to its colour factor; they are never silent.
import type { LoadedModel } from "./gltf.js";
import { createMesh, loadTexture, Mesh } from "./gl.js";

export interface GpuPrimitive {
  name: string;
  mesh: Mesh;
  color: [number, number, number];
  texture: WebGLTexture | null;
}

export interface GpuModel {
  primitives: GpuPrimitive[];
  min: [number, number, number];
  max: [number, number, number];
  warnings: string[];
  dispose(): void;
}

export async function uploadModel(
  gl: WebGL2RenderingContext,
  model: LoadedModel,
  textureCache: Map<string, WebGLTexture> = new Map(),
): Promise<GpuModel> {
  const warnings: string[] = [];
  const primitives: GpuPrimitive[] = [];
  const meshes: Mesh[] = [];
  const textures: WebGLTexture[] = [];

  for (const p of model.primitives) {
    const mesh = createMesh(gl, p.mesh);
    meshes.push(mesh);
    let texture: WebGLTexture | null = null;
    if (p.textureImage) {
      const url = URL.createObjectURL(new Blob([p.textureImage.bytes as BlobPart], { type: p.textureImage.mimeType }));
      try {
        texture = await loadTexture(gl, url, textureCache);
        if (!textureCache.get(url)) textures.push(texture);
      } catch (e) {
        warnings.push(`primitive "${p.name}": texture failed to load (${(e as Error).message}); using colour factor`);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    primitives.push({
      name: p.name,
      mesh,
      color: [p.baseColor[0], p.baseColor[1], p.baseColor[2]],
      texture,
    });
  }

  let disposed = false;
  return {
    primitives,
    min: model.min,
    max: model.max,
    warnings,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) {
        gl.deleteVertexArray(m.vao);
        for (const b of m.buffers) gl.deleteBuffer(b);
      }
      for (const t of textures) gl.deleteTexture(t);
    },
  };
}
