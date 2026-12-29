import type { Mat4 } from "./math.js";
export interface PostSettings {
    bloom: boolean;
    ssao: boolean;
    /** Linear exposure multiplier applied before tone mapping. Default 1. */
    exposure?: number;
    /** Bloom add-back strength. Default 0.6. */
    bloomStrength?: number;
    /** Linear HDR luminance above which pixels bloom. Default 1. */
    bloomThreshold?: number;
    /** SSAO sampling radius in view-space metres. Default 0.5. */
    aoRadius?: number;
    /** 0 = no AO, 1 = full AO. Default 1. */
    aoStrength?: number;
}
export interface PostCameraInfo {
    projection: Mat4;
    fovy: number;
    aspect: number;
    near: number;
    far: number;
}
export declare class PostProcess {
    readonly gl: WebGL2RenderingContext;
    /** True when the scene target uses 16-bit float colour (values above 1 survive). */
    readonly hdr: boolean;
    /** MSAA sample count of the scene target (0 when multisampling is off). */
    readonly samples: number;
    private readonly colorInternal;
    private readonly colorType;
    private readonly vao;
    private readonly aoProg;
    private readonly aoBlurProg;
    private readonly brightProg;
    private readonly blurProg;
    private readonly compositeProg;
    private readonly aoLoc;
    private readonly aoBlurLoc;
    private readonly brightLoc;
    private readonly blurLoc;
    private readonly compositeLoc;
    private sceneFbo;
    private colorFbo;
    private colorTex;
    private depthTex;
    private depthFbo?;
    private msaaFbo?;
    private msaaColor?;
    private msaaDepth?;
    private ao;
    private aoBlur;
    private bloomA;
    private bloomB;
    private w;
    private h;
    private disposed;
    constructor(gl: WebGL2RenderingContext, options?: {
        samples?: number;
    });
    /** Makes the scene target match the canvas size, then binds it for drawing. */
    bindScene(w: number, h: number): void;
    /** Resolves the scene target, runs SSAO and bloom as enabled, and writes the tone-mapped result to the canvas. */
    compose(camera: PostCameraInfo, s: PostSettings, w: number, h: number): void;
    /** Frees every target and program. Idempotent. */
    dispose(): void;
    private assertAlive;
    private run;
    private ensureSize;
    private releaseSize;
    private allocateSize;
    private texture;
    private target;
}
