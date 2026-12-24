// Applies a quality preset to a live Renderer: render scale, shadow-map allocation
// (recreated only when the size changes), and the LOD and particle budgets it reports.
// Bloom, tone mapping and SSAO flags are exposed but NOT yet implemented in the renderer.
import type { Renderer } from "./renderer.js";
import { DirectionalShadowMap } from "./shadow.js";
import type { QualityPreset } from "./quality.js";

export interface AppliedQuality {
  tier: string;
  renderScale: number;
  lodDistance: number;
  maxParticles: number;
  bloomRequested: boolean;   // not implemented yet
  ssaoRequested: boolean;    // not implemented yet
  shadowMap?: DirectionalShadowMap;
}

export function applyQuality(renderer: Renderer, preset: QualityPreset, previous?: AppliedQuality): AppliedQuality {
  renderer.setRenderScale(preset.renderScale);
  let shadowMap: DirectionalShadowMap | undefined;
  if (preset.shadows && preset.shadowMapSize > 0) {
    if (previous?.shadowMap && previous.shadowMap.size === preset.shadowMapSize) {
      shadowMap = previous.shadowMap;
    } else {
      previous?.shadowMap?.dispose();
      shadowMap = new DirectionalShadowMap(renderer.gl, preset.shadowMapSize);
    }
  } else {
    previous?.shadowMap?.dispose();
  }
  return {
    tier: preset.tier,
    renderScale: preset.renderScale,
    lodDistance: preset.lodDistance,
    maxParticles: preset.maxParticles,
    bloomRequested: preset.bloom,
    ssaoRequested: preset.ssao,
    shadowMap,
  };
}
