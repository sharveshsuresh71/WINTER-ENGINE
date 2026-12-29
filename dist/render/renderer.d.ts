import { Mat4, Vec3 } from "./math.js";
import { PerspectiveCamera } from "./camera.js";
import { Mesh, InstancedMesh } from "./gl.js";
import type { DirectionalShadowMap } from "./shadow.js";
import { PostSettings } from "./post.js";
export interface Material {
    color: [number, number, number];
    texture?: WebGLTexture | null;
    normalTexture?: WebGLTexture | null;
    metallicRoughnessTexture?: WebGLTexture | null;
    emissiveTexture?: WebGLTexture | null;
    metallic?: number;
    roughness?: number;
    emissive?: [number, number, number];
    /** Column-major joint matrices, up to 64 joints. Not used by drawInstanced. */
    boneMatrices?: Float32Array;
}
export interface DirectionalLight {
    direction: Vec3;
    color: [number, number, number];
    ambient: [number, number, number];
}
export interface FrameStats {
    drawn: number;
    culled: number;
}
export declare class Renderer {
    readonly gl: WebGL2RenderingContext;
    readonly canvas: HTMLCanvasElement;
    private program;
    private uniforms;
    private defaultTexture;
    private stats;
    private drawCallCount;
    private shadowMap?;
    private lightViewProjection;
    private clearColor;
    private disposed;
    private renderScale;
    private post?;
    private postSettings?;
    private frameCamera?;
    constructor(canvas: HTMLCanvasElement, options?: {
        antialias?: boolean;
    });
    /**
     * Frees the shader program, the renderer's default texture and any post-process targets. The
     * shadow map is borrowed through setShadowMap, so the caller owns and disposes it. Idempotent.
     * Drawing after this throws.
     */
    dispose(): void;
    isDisposed(): boolean;
    private assertAlive;
    resize(): boolean;
    /** Fraction of the native backing-store size to render at (quality preset). Range (0, 2]. */
    setRenderScale(scale: number): void;
    getRenderScale(): number;
    setClearColor(r: number, g: number, b: number, a?: number): void;
    /**
     * Turns the post-process pipeline on (SSAO, bloom, ACES tone map through an HDR target) or off
     * (null). Off restores the original inline tone map. The settings take effect on the next frame.
     */
    setPostProcess(settings: PostSettings | null, options?: {
        samples?: number;
    }): void;
    /** What the post-process pipeline is actually using, or null when it is off. */
    postProcessInfo(): {
        hdr: boolean;
        samples: number;
        bloom: boolean;
        ssao: boolean;
    } | null;
    /** Number of draw calls issued since the last beginFrame (an instanced draw counts once). */
    drawCalls(): number;
    beginFrame(camera: PerspectiveCamera, light: DirectionalLight): void;
    private frustumPlanes;
    /** Attach a depth map rendered by DirectionalShadowMap. Supply the same light VP used for its depth pass. */
    setShadowMap(shadowMap: DirectionalShadowMap | undefined, lightViewProjection?: Float32Array<ArrayBuffer>): void;
    drawMesh(mesh: Mesh, model: Mat4, material: Material): boolean;
    /**
     * Draws every instance of an instanced mesh in one call. Instances are not culled individually:
     * the caller sets the count with setInstances (see gl.ts) and is responsible for keeping
     * instances in view. Instanced meshes do not cast shadows and do not skin.
     */
    drawInstanced(mesh: InstancedMesh, material: Material): boolean;
    private applyMaterial;
    endFrame(): FrameStats;
}
