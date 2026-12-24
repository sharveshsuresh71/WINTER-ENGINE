// GPU quality classification and presets. Classification is rule-based on the WebGL
// renderer string and max texture size. It is a heuristic, not a benchmark, and
// reports the reason for each decision. Not a port of detect-gpu.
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

export const PRESETS: Record<QualityTier, QualityPreset> = {
  low:    { tier: "low",    renderScale: 0.75, shadowMapSize: 0,    shadows: false, bloom: false, ssao: false, maxParticles: 1000,  lodDistance: 120, grassInstances: 2000,  maxTextureSize: 512 },
  medium: { tier: "medium", renderScale: 1.0,  shadowMapSize: 1024, shadows: true,  bloom: false, ssao: false, maxParticles: 4000,  lodDistance: 200, grassInstances: 6000,  maxTextureSize: 1024 },
  high:   { tier: "high",   renderScale: 1.0,  shadowMapSize: 2048, shadows: true,  bloom: true,  ssao: false, maxParticles: 10000, lodDistance: 350, grassInstances: 16000, maxTextureSize: 2048 },
  ultra:  { tier: "ultra",  renderScale: 1.0,  shadowMapSize: 4096, shadows: true,  bloom: true,  ssao: true,  maxParticles: 25000, lodDistance: 600, grassInstances: 30000, maxTextureSize: 4096 },
};

export interface GpuInfo { renderer: string; maxTextureSize: number }
export interface Classification { tier: QualityTier; reason: string }

export function classifyGpu(info: GpuInfo): Classification {
  const r = info.renderer || "";
  if (/swiftshader|llvmpipe|software|microsoft basic/i.test(r)) {
    return { tier: "low", reason: "software or fallback renderer" };
  }
  if (info.maxTextureSize <= 4096) {
    return { tier: "low", reason: `max texture size ${info.maxTextureSize} is too small for higher presets` };
  }
  const nv = /(?:rtx|gtx)\s*(\d{4})/i.exec(r);
  if (nv) {
    const n = Number(nv[1]);
    if (n >= 4070) return { tier: "ultra", reason: `NVIDIA ${nv[1]}-class GPU` };
    if (n >= 3060) return { tier: "high", reason: `NVIDIA ${nv[1]}-class GPU` };
    if (n >= 1650) return { tier: "medium", reason: `NVIDIA ${nv[1]}-class GPU (RTX 3050 class is capped at medium)` };
    return { tier: "low", reason: `NVIDIA ${nv[1]}-class GPU is below the medium threshold` };
  }
  if (info.maxTextureSize >= 8192) return { tier: "medium", reason: "unrecognised GPU with 8192+ textures" };
  return { tier: "low", reason: "unrecognised GPU" };
}

/** Pick a preset from the GPU info, with an optional manual override. */
export function resolvePreset(info: GpuInfo, override?: QualityTier): { preset: QualityPreset; reason: string } {
  if (override) return { preset: PRESETS[override], reason: `manual override: ${override}` };
  const c = classifyGpu(info);
  return { preset: PRESETS[c.tier], reason: c.reason };
}
