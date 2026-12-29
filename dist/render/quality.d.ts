export type QualityTier = "low" | "medium" | "high" | "ultra";
export interface QualityPreset {
    tier: QualityTier;
    renderScale: number;
    shadowMapSize: number;
    shadows: boolean;
    bloom: boolean;
    ssao: boolean;
    maxParticles: number;
    /** Distance (m) at which the lowest-detail LOD takes over; the middle LOD switches at half of it. */
    lodDistance: number;
    /** Most grass blades drawn by the instanced vegetation pass. */
    grassInstances: number;
    maxTextureSize: number;
}
export declare const PRESETS: Record<QualityTier, QualityPreset>;
export interface GpuInfo {
    renderer: string;
    maxTextureSize: number;
}
export interface Classification {
    tier: QualityTier;
    reason: string;
}
export declare function classifyGpu(info: GpuInfo): Classification;
/** Pick a preset from the GPU info, with an optional manual override. */
export declare function resolvePreset(info: GpuInfo, override?: QualityTier): {
    preset: QualityPreset;
    reason: string;
};
