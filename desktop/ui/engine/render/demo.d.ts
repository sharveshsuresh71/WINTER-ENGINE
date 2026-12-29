import { Renderer } from "./renderer.js";
import { PerspectiveCamera } from "./camera.js";
import { Mat4, Vec3 } from "./math.js";
import { QualityTier } from "./quality.js";
import { AppliedQuality } from "./quality-apply.js";
export interface DemoOptions {
    /** Force a quality tier. Without it the tier comes from the GPU (see resolvePreset). */
    tier?: QualityTier;
    /**
     * Add the Phase 3 content: LOD props, instanced grass and snowfall. Off by default so the
     * basic scene (floor, cube, culled far cube) stays as it was. Shadows, render scale and the
     * HUD apply either way.
     */
    showcase?: boolean;
}
export interface DemoStats {
    drawn: number;
    culled: number;
    /** Props drawn at each LOD level (0 = most detail) this frame. */
    lodCounts: number[];
    grass: number;
    particles: number;
    shadows: boolean;
    tier: string;
}
export interface DemoHandle {
    renderer: Renderer;
    camera: PerspectiveCamera;
    /** Advances particles by dt seconds and draws one frame. */
    renderFrame(dt?: number): void;
    /** Applies a quality tier to the live scene. Returns what is now in effect. */
    setQuality(tier: QualityTier): AppliedQuality;
    quality(): AppliedQuality;
    readCenterPixel(): [number, number, number, number];
    stats(): DemoStats;
    textureCacheSize(): number;
    hudText(): string;
    dispose(): void;
}
export declare function lightViewProjection(direction: Vec3, center: Vec3, halfExtent: number): Mat4;
export declare function startDemo(canvas: HTMLCanvasElement, options?: DemoOptions): Promise<DemoHandle>;
