import type { Mesh } from './gl.js';
export declare class DirectionalShadowMap {
    readonly gl: WebGL2RenderingContext;
    readonly size: number;
    readonly texture: WebGLTexture;
    readonly framebuffer: WebGLFramebuffer;
    private program;
    private modelLoc;
    private vpLoc;
    constructor(gl: WebGL2RenderingContext, size?: number);
    render(draws: readonly {
        mesh: Mesh;
        model: Float32Array;
    }[], lightViewProjection: Float32Array): void;
    dispose(): void;
}
