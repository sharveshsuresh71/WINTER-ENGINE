import { Mat4, Vec3 } from "./math.js";
export interface GerstnerWave {
    direction: [number, number];
    wavelength: number;
    amplitude: number;
    steepness: number;
}
export interface OceanOptions {
    size?: number;
    resolution?: number;
    waves?: GerstnerWave[];
    waterColor?: [number, number, number];
    foamColor?: [number, number, number];
    gravity?: number;
    /** Sun glitter strength on the water (default 1.5). Values above 1 feed the HDR bloom pass. */
    glitter?: number;
    /** Distance range (m from the eye) over which the surface fades into the horizon colour. Off by default. */
    horizonFade?: [number, number];
}
export declare const DEFAULT_WAVES: GerstnerWave[];
export declare class Ocean {
    readonly size: number;
    readonly resolution: number;
    readonly waves: GerstnerWave[];
    waterColor: [number, number, number];
    foamColor: [number, number, number];
    private gravity;
    /** Sun glitter strength. */
    glitter: number;
    /** Horizon fade range in metres from the eye; [0, 0] disables it. */
    horizonFade: [number, number];
    private gl;
    private program;
    private vao;
    private posBuf;
    private normBuf;
    private foamBuf;
    private indexCount;
    private restX;
    private restZ;
    private positions;
    private normals;
    private foam;
    private uniforms;
    private originX;
    private originZ;
    private tileStep;
    constructor(gl: WebGL2RenderingContext, options?: OceanOptions);
    private makeBuffer;
    update(t: number, eyeX: number, eyeZ: number): void;
    draw(viewProjection: Mat4, eye: Vec3, sunDirection: Vec3, sunColor: Vec3, skyHorizon: Vec3, skyZenith: Vec3): void;
    heightAt(x: number, z: number): number;
}
