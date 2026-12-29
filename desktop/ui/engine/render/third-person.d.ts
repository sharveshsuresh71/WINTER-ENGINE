import { PerspectiveCamera } from "./camera.js";
import { HeightField } from "../game/terrain3d/index.js";
export interface HeroPose {
    position: [number, number, number];
    yaw: number;
}
export interface ThirdPersonOptions {
    field: HeightField;
    grassCount?: number;
    grassSeed?: number;
    cameraDistance?: number;
    cameraHeight?: number;
}
export interface ThirdPersonScene {
    renderFrame(hero: HeroPose, dt: number): void;
    camera: PerspectiveCamera;
    stats(): {
        grass: number;
        drawCalls: number;
    };
    /**
     * Draws one frame and reads the colour buffer in the same task. A screenshot taken later can come
     * back blank on some drivers, so this is the reliable way to check what was drawn.
     */
    frameStats(pose: HeroPose, dt: number): {
        total: number;
        sky: number;
        hero: number;
        grass: number;
        ground: number;
    };
    /** Frees the GPU meshes and the renderer. Idempotent. The scene cannot render afterwards. */
    dispose(): void;
}
export declare function createThirdPersonScene(canvas: HTMLCanvasElement, opts: ThirdPersonOptions): ThirdPersonScene;
