import { DirectionalShadowMap } from "./shadow.js";
/**
 * Switch distances for an LOD chain with `levelCount` meshes, from the preset's lodDistance.
 * Level 0 is used inside thresholds[0], level 1 between thresholds[0] and thresholds[1], and so on.
 * For three levels the switches are at 0.5 and 1.0 times lodDistance.
 */
export function lodThresholds(lodDistance, levelCount) {
    if (levelCount < 2)
        return [];
    if (levelCount === 2)
        return [lodDistance];
    const out = [];
    for (let i = 0; i < levelCount - 1; i++)
        out.push(lodDistance * (0.5 + (0.5 * i) / (levelCount - 2)));
    return out;
}
export function applyQuality(renderer, preset, previous, levelCount = 3) {
    renderer.setRenderScale(preset.renderScale);
    renderer.setPostProcess({ bloom: preset.bloom, ssao: preset.ssao, bloomStrength: 0.6, aoRadius: 0.5 });
    let shadowMap;
    if (preset.shadows && preset.shadowMapSize > 0) {
        if (previous?.shadowMap && previous.shadowMap.size === preset.shadowMapSize) {
            shadowMap = previous.shadowMap;
        }
        else {
            // Create the new map before releasing the old one. If creation throws, the previous map
            // is still valid and still owned by the caller, so nothing is left pointing at a disposed map.
            shadowMap = new DirectionalShadowMap(renderer.gl, preset.shadowMapSize);
            previous?.shadowMap?.dispose();
        }
    }
    else {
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
