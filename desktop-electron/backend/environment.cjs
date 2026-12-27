// Visual settings for a scene: lighting, shadows, post-processing, and entity materials.
// Values are checked and filled with defaults; anything out of range is refused, so the renderer
// never receives an impossible value. Scenes without these keys load with the defaults.
"use strict";

const DEFAULT_ENVIRONMENT = Object.freeze({
  light: { direction: [-0.3, -1, -0.5], color: [0.9, 0.9, 0.9], intensity: 1, ambient: [0.45, 0.45, 0.5] },
  shadows: { enabled: false, quality: "medium" },
  postProcess: { bloom: 0, exposure: 1, tonemap: "none" },
});

const DEFAULT_MATERIAL = Object.freeze({ color: [1, 1, 1], metallic: 0, roughness: 1, emissive: [0, 0, 0] });

const SHADOW_QUALITY = ["low", "medium", "high"];
const TONEMAPS = ["none", "reinhard", "aces"];

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
function vec3(v, name, min, max) {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isNum)) throw new Error(`${name} must be three numbers`);
  if (v.some((x) => x < min || x > max)) throw new Error(`${name} must be between ${min} and ${max}`);
  return [...v];
}
function num(v, name, min, max) {
  if (!isNum(v)) throw new Error(`${name} must be a number`);
  if (v < min || v > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return v;
}

// Returns a complete, checked environment. `input` may be partial; missing values take the defaults.
function normalizeEnvironment(input = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("environment must be an object");
  const base = structuredClone(DEFAULT_ENVIRONMENT);
  const light = input.light ?? {};
  const shadows = input.shadows ?? {};
  const post = input.postProcess ?? {};
  const out = {
    light: {
      direction: vec3(light.direction ?? base.light.direction, "light direction", -1, 1),
      color: vec3(light.color ?? base.light.color, "light colour", 0, 1),
      intensity: num(light.intensity ?? base.light.intensity, "light intensity", 0, 10),
      ambient: vec3(light.ambient ?? base.light.ambient, "ambient colour", 0, 1),
    },
    shadows: {
      enabled: shadows.enabled ?? base.shadows.enabled,
      quality: shadows.quality ?? base.shadows.quality,
    },
    postProcess: {
      bloom: num(post.bloom ?? base.postProcess.bloom, "bloom", 0, 1),
      exposure: num(post.exposure ?? base.postProcess.exposure, "exposure", 0.1, 8),
      tonemap: post.tonemap ?? base.postProcess.tonemap,
    },
  };
  if (typeof out.light.direction.every !== "function" || out.light.direction.every((x) => x === 0)) {
    throw new Error("light direction cannot be zero");
  }
  if (typeof out.shadows.enabled !== "boolean") throw new Error("shadows.enabled must be true or false");
  if (!SHADOW_QUALITY.includes(out.shadows.quality)) throw new Error(`shadow quality must be one of ${SHADOW_QUALITY.join(", ")}`);
  if (!TONEMAPS.includes(out.postProcess.tonemap)) throw new Error(`tone mapping must be one of ${TONEMAPS.join(", ")}`);
  return out;
}

// Checks one entity's material. Missing fields take the defaults.
function normalizeMaterial(input = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("material must be an object");
  return {
    color: vec3(input.color ?? DEFAULT_MATERIAL.color, "material colour", 0, 1),
    metallic: num(input.metallic ?? DEFAULT_MATERIAL.metallic, "metallic", 0, 1),
    roughness: num(input.roughness ?? DEFAULT_MATERIAL.roughness, "roughness", 0, 1),
    emissive: vec3(input.emissive ?? DEFAULT_MATERIAL.emissive, "emissive colour", 0, 10),
  };
}

// Returns a copy of the scene with its environment checked. The input scene is not changed.
function setEnvironment(scene, input) {
  return { ...structuredClone(scene), environment: normalizeEnvironment(input) };
}

// Returns a copy of the scene with one entity's material set. Unknown entity ids are refused.
function setMaterial(scene, entityId, input) {
  const next = structuredClone(scene);
  const e = next.entities.find((x) => x.id === entityId);
  if (!e) throw new Error(`no entity with id ${entityId}`);
  e.material = normalizeMaterial(input);
  return next;
}

module.exports = { DEFAULT_ENVIRONMENT, DEFAULT_MATERIAL, normalizeEnvironment, normalizeMaterial, setEnvironment, setMaterial, SHADOW_QUALITY, TONEMAPS };
