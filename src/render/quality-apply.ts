// Applies a quality preset to a live Renderer. Each preset value takes effect:
//   render scale    -> the WebGL2 backing store (Renderer.setRenderScale)
//   shadows         -> a shadow map of the preset size, reused when the size matches, released when off
//   bloom and SSAO  -> the post-process pipeline (post.ts), which also applies ACES tone mapping
//   LOD distance    -> lodThresholds(), used by the caller to switch meshes
//   grass budget    -> grassInstances, the most instances the caller should upload
//   particle budget -> maxParticles, the most live particles the caller should allow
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
export function lodThresholds(lodDistance: number, levelCount: number): number[] {
  if (levelCount < 2) return [];
  if (levelCount === 2) return [lodDistance];
  const out: number[] = [];
  for (let i = 0; i < levelCount - 1; i++) out.push(lodDistance * (0.5 + (0.5 * i) / (levelCount - 2)));
  return out;
}

export function applyQuality(renderer: Renderer, preset: QualityPreset, previous?: AppliedQuality, levelCount = 3): AppliedQuality {
  renderer.setRenderScale(preset.renderScale);
  renderer.setPostProcess({ bloom: preset.bloom, ssao: preset.ssao, bloomStrength: 0.6, aoRadius: 0.5 });
  let shadowMap: DirectionalShadowMap | undefined;
  if (preset.shadows && preset.shadowMapSize > 0) {
    if (previous?.shadowMap && previous.shadowMap.size === preset.shadowMapSize) {
      shadowMap = previous.shadowMap;
    } else {
      // Create the new map before releasing the old one. If creation throws, the previous map
      // is still valid and still owned by the caller, so nothing is left pointing at a disposed map.
      shadowMap = new DirectionalShadowMap(renderer.gl, preset.shadowMapSize);
      previous?.shadowMap?.dispose();
    }
  } else {
    previous?.shadowMap?.dispose();
  }
  return {
    tier: preset.tier,
    renderScale: preset.renderScale,
    lodDistance: preset.lodDistance,
    lodThresholds: lodThresholds(preset.lodDistance, levelCount),
    maxParticles: preset.maxParticles,
    grassInstances: preset.grassInstances,
    bloomRequested: preset.bloom,
    ssaoRequested: preset.ssao,
    shadowMap,
  };
}
