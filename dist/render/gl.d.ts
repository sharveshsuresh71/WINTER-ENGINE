import { MeshData } from "./geometry.js";
import { Vec3 } from "./math.js";
export declare function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader;
export declare function createProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram;
export interface Mesh {
    vao: WebGLVertexArrayObject;
    indexCount: number;
    indexType: number;
    min: Vec3;
    max: Vec3;
    buffers: WebGLBuffer[];
}
/** Frees a mesh's vertex array and buffers. Idempotent: a second call does nothing. */
export declare function disposeMesh(gl: WebGL2RenderingContext, mesh: Mesh): void;
export declare function createMesh(gl: WebGL2RenderingContext, data: MeshData): Mesh;
export interface InstancedMesh extends Mesh {
    /** Per-instance model matrices: 16 floats (column-major) per instance, at attribute locations 6-9. */
    instanceBuffer: WebGLBuffer;
    capacity: number;
    instanceCount: number;
}
/**
 * A mesh that can be drawn many times in one call (grass, props, debris). `capacity` is the most
 * instances the buffer holds; set the live count with setInstances.
 */
export declare function createInstancedMesh(gl: WebGL2RenderingContext, data: MeshData, capacity: number): InstancedMesh;
/** Uploads `count` model matrices (16 floats each) into an instanced mesh. */
export declare function setInstances(gl: WebGL2RenderingContext, mesh: InstancedMesh, matrices: Float32Array, count: number): void;
export declare function loadTexture(gl: WebGL2RenderingContext, url: string, cache: Map<string, WebGLTexture>, srgb?: boolean): Promise<WebGLTexture>;
export declare function solidTexture(gl: WebGL2RenderingContext, rgba: [number, number, number, number]): WebGLTexture;
/** MikkTSpace-style accumulated tangent approximation for triangle meshes. */
export declare function generateTangents(data: MeshData): Float32Array;
