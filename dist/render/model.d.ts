import type { LoadedModel } from "./gltf.js";
import { Mesh } from "./gl.js";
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
export declare function uploadModel(gl: WebGL2RenderingContext, model: LoadedModel, textureCache?: Map<string, WebGLTexture>): Promise<GpuModel>;
