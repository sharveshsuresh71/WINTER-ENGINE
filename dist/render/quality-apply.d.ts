import type { Renderer } from "./renderer.js";
import { DirectionalShadowMap } from "./shadow.js";
import type { QualityPreset } from "./quality.js";
export interface AppliedQuality {
    tier: string;
    renderScale: number;
    lodDistance: number;
    /** Distances (m) at which LOD 1 and LOD 2 (and so on) take over, ascending. See lodThresholds. */
    lodThresholds: number[];
    maxParticles: number;
    grassInstances: number;
    /** Whether bloom and SSAO are requested by the preset. Both are implemented in post.ts. */
    bloomRequested: boolean;
    ssaoRequested: boolean;
    shadowMap?: DirectionalShadowMap;
}
/**
 * Switch distances for an LOD chain with `levelCount` meshes, from the preset's lodDistance.
 * Level 0 is used inside thresholds[0], level 1 between thresholds[0] and thresholds[1], and so on.
 * For three levels the switches are at 0.5 and 1.0 times lodDistance.
 */
export declare function lodThresholds(lodDistance: number, levelCount: number): number[];
export declare function applyQuality(renderer: Renderer, preset: QualityPreset, previous?: AppliedQuality, levelCount?: number): AppliedQuality;
