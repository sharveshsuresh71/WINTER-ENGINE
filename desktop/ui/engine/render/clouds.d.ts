import { Vec3 } from "./math.js";
export interface CloudOptions {
    baseY?: number;
    topY?: number;
    coverage?: number;
    density?: number;
    steps?: number;
    wind?: [number, number];
    maxDistance?: number;
}
export declare class CloudLayer {
    private gl;
    private program;
    private vao;
    private uniforms;
    readonly options: Required<CloudOptions>;
    private time;
    constructor(gl: WebGL2RenderingContext, options?: CloudOptions);
    update(dt: number): void;
    draw(camera: {
        eye: Vec3;
        forward: Vec3;
        right: Vec3;
        up: Vec3;
        fovy: number;
        aspect: number;
    }, sunDirection: Vec3, sunColor: Vec3, skyColor: Vec3): void;
}
