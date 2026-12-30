// WINTER standalone player. Renders the exported scene with the same engine code the editor uses,
// and runs the scene's physics and player character through the engine's PlaySession (see runtime.js).
// Arrow keys or WASD move the character relative to the camera, Space jumps, and dragging turns the camera.
import { Renderer } from "./engine/render/renderer.js";
import { PerspectiveCamera } from "./engine/render/camera.js";
import { parseGltf } from "./engine/render/gltf.js";
import { uploadModel } from "./engine/render/model.js";
import { createMesh, loadTexture } from "./engine/render/gl.js";
import { lightViewProjection } from "./engine/render/demo.js";
import { createWorld3D } from "./engine/physics/world3d.js";
import { PlaySession } from "./engine/game/runtime/play-session.js";
import { ParticleEmitter } from "./engine/game/runtime/particles.js";
import { orbitPosition, smoothFollow } from "./controls.js";
import { InputState } from "./engine/core/input.js";
import { attachBrowserInput } from "./engine/core/input-browser.js";
import { resolvePreset } from "./engine/render/quality.js";
import { applyQuality } from "./engine/render/quality-apply.js";
import { GameRuntime } from "./runtime.js";
import { profiler } from "./engine/profiler.js";
import { buildTerrainMeshData } from "./terrain.js";
import { loadFromStorage, saveToStorage, setCheckpoint, addItem, removeItem, respawnPoint } from "./gameplay-state.js";
import { OzzRuntime, PlayAnimation } from "./engine/game/ozz/index.js";

const GRAVITY = [0, -9.81, 0];
const SHADOW_HALF_EXTENT = 30; // metres around the camera target covered by the shadow map
const CAMERA_FOLLOW_RATE = 8; // per second; higher follows more tightly

const status = document.getElementById("status");
const say = (text, isError = false) => {
  status.textContent = text;
  status.classList.toggle("error", isError);
};
const fail = (err) => say(`Error: ${err && err.message ? err.message : err}`, true);
window.addEventListener("error", (e) => fail(e.error || e.message));
window.addEventListener("unhandledrejection", (e) => fail(e.reason));

const canvas = document.getElementById("view");
const renderer = new Renderer(canvas);
const camera = new PerspectiveCamera();
const textureCache = new Map();
const models = new Map();
const images = new Map();
const resolvedImages = new Map();
const terrains = new Map();
let quad = null;
// Ozz runtime and animated character state for the exported player.
let ozzRuntime = null;
let ozzAnims = new Map(); // entity id -> PlayAnimation

// Particle effect presets (same as editor). Entities with `particleEffect` component
// are simulated with CPU ParticleEmitter instances and rendered via Renderer.drawParticles
// (GPU transform-feedback path when available, CPU fallback otherwise).
const PARTICLE_PRESETS = {
  smoke:  { rate: 15, lifetime: [1.5, 3.0], speed: [0.3, 1.0], gravity: [0, 0.5, 0], maxParticles: 512 },
  fire:   { rate: 30, lifetime: [0.3, 0.7], speed: [0.8, 2.0], gravity: [0, -3, 0], maxParticles: 512 },
  spark:  { rate: 8,  lifetime: [0.2, 0.5], speed: [1.5, 4.0], gravity: [0, -9.81, 0], maxParticles: 256 },
  magic:  { rate: 20, lifetime: [0.8, 1.5], speed: [0.2, 0.8], gravity: [0, -0.5, 0], maxParticles: 512 },
};
let lastFrameTime = 0;
const particleEmitters = new Map(); // entity id -> ParticleEmitter

// The exported game uses the same action-based input adapter as engine games and editor Play.
const input = new InputState();
const inputAdapter = attachBrowserInput(input, { target: window, boundKeys: [
  "KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space",
] });
let jumpWasDown = false;

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} could not be loaded (HTTP ${res.status})`);
  return res.json();
}

async function getBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} could not be loaded (HTTP ${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

// Column-major 4x4 helpers, same layout as the engine's matrices.
function fromTrs(t) {
  const [x, y, z, w] = t.rotation;
  const [sx, sy, sz] = t.scale;
  const [px, py, pz] = t.position;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return new Float32Array([
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    px, py, pz, 1,
  ]);
}

function mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}

// World matrices follow the parent chain, like the editor's computeWorlds. `poses` holds the
// simulated pose of each physics entity this frame; it replaces the stored transform.
const IDENTITY_TRS = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
function worldMatrices(scene, poses = new Map()) {
  const byId = new Map(scene.entities.map((e) => [e.id, e]));
  const memo = new Map();
  const world = (e) => {
    if (memo.has(e.id)) return memo.get(e.id);
    // A navmesh entity is baked in world space and may carry no transform. It never draws, so an
    // identity pose keeps the walk over every entity from crashing on it.
    const local = fromTrs(poses.get(e.id) ?? e.transform ?? IDENTITY_TRS);
    const m = e.parent !== null && e.parent !== undefined && byId.has(e.parent) ? mul(world(byId.get(e.parent)), local) : local;
    memo.set(e.id, m);
    return m;
  };
  for (const e of scene.entities) world(e);
  return memo;
}

// Scene entities that take part in physics. Their stored transform is their rest pose. Constraints
// are forwarded like the editor does, so an exported game runs the same joints the scene was authored with.
// Navmesh and crowd entities are forwarded too: PlaySession loads their baked Recast data when the
// scene carries it. They are baked in world space and may have no transform, so they get an identity pose.
function playEntities(scene) {
  return scene.entities.filter((e) => e.body || e.character || e.navmesh || e.crowd).map((e) => ({
    id: e.id,
    name: e.name,
    hasParent: e.parent !== null && e.parent !== undefined,
    body: e.body,
    character: e.character,
    constraint: e.constraint,
    navmesh: e.navmesh,
    crowd: e.crowd,
    position: [...(e.transform?.position ?? IDENTITY_TRS.position)],
    rotation: [...(e.transform?.rotation ?? IDENTITY_TRS.rotation)],
    scale: [...(e.transform?.scale ?? IDENTITY_TRS.scale)],
  }));
}

function verticalQuad() {
  return {
    positions: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
  };
}

async function loadModel(rel) {
  if (models.has(rel)) return models.get(rel);
  const gpu = await uploadModel(renderer.gl, parseGltf(await getBytes(rel)), textureCache);
  models.set(rel, gpu);
  return gpu;
}

function loadImage(rel) {
  if (images.has(rel)) return images.get(rel);
  const p = (async () => {
    const ext = rel.split(".").pop().toLowerCase();
    const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
    const url = URL.createObjectURL(new Blob([await getBytes(rel)], { type }));
    try {
      return await loadTexture(renderer.gl, url, new Map(), true);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  images.set(rel, p);
  return p;
}

function frameCamera(scene, worlds) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const e of scene.entities) {
    const m = worlds.get(e.id);
    for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], m[12 + i]); hi[i] = Math.max(hi[i], m[12 + i]); }
    if (e.terrain) {
      const [sx, sz] = e.terrain.size;
      lo[0] = Math.min(lo[0], m[12]); hi[0] = Math.max(hi[0], m[12] + sx);
      lo[1] = Math.min(lo[1], m[13]); hi[1] = Math.max(hi[1], m[13] + e.terrain.height);
      lo[2] = Math.min(lo[2], m[14]); hi[2] = Math.max(hi[2], m[14] + sz);
    }
  }
  if (!Number.isFinite(lo[0])) { lo = [0, 0, 0]; hi = [0, 0, 0]; }
  const centre = [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2);
  const size = Math.max(...[0, 1, 2].map((i) => hi[i] - lo[i]), 4);
  return { centre, distance: size * 1.6 + 4 };
}

async function start() {
  const game = await getJson("game.json");
  const scene = await getJson(game.defaultScene);
  document.title = game.name;
  const view = frameCamera(scene, worldMatrices(scene));
  // Visual settings from the export (validated there): light, post-process, shadows.
  const env = game.environment;

  // Detect the actual WebGL adapter at runtime and apply the matching preset to this renderer.
  // The renderer string may be masked by browser privacy settings; resolvePreset has a safe fallback.
  const debugInfo = renderer.gl.getExtension("WEBGL_debug_renderer_info");
  const gpuInfo = {
    renderer: debugInfo ? String(renderer.gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || "") : "",
    maxTextureSize: Number(renderer.gl.getParameter(renderer.gl.MAX_TEXTURE_SIZE) || 2048),
  };
  const resolvedQuality = resolvePreset(gpuInfo, game.quality);
  // The project's shadow setting decides whether shadows render and how large the map is; the
  // automatic GPU tier only supplies the other defaults (render scale, bloom, SSAO). Without this
  // a scene that explicitly enables shadows lost them on a software/unrecognised renderer, whose
  // low tier has no shadow map. Sizes are clamped to the GPU's texture limit.
  const SHADOW_MAP_SIZES = { low: 512, medium: 1024, high: 2048 };
  const shadowPreset = { ...resolvedQuality.preset };
  if (env.shadows.enabled) {
    shadowPreset.shadows = true;
    shadowPreset.shadowMapSize = Math.min(SHADOW_MAP_SIZES[env.shadows.quality] ?? 1024, gpuInfo.maxTextureSize);
  } else {
    shadowPreset.shadows = false;
    shadowPreset.shadowMapSize = 0;
  }
  const quality = applyQuality(renderer, shadowPreset);
  const shadowMap = quality.shadowMap ?? null;
  document.body.dataset.quality = resolvedQuality.preset.tier;
  document.body.dataset.qualityReason = resolvedQuality.reason;
  document.body.dataset.gpu = gpuInfo.renderer || "WebGL renderer details unavailable";

  const light = {
    direction: env.light.direction,
    color: env.light.color.map((c) => c * env.light.intensity),
    ambient: env.light.ambient,
  };
  const postOn = resolvedQuality.preset.bloom || env.postProcess.bloom > 0 || env.postProcess.tonemap !== "none" || env.postProcess.exposure !== 1;
  if (env.postProcess.bloom > 0 || env.postProcess.tonemap !== "none" || env.postProcess.exposure !== 1) {
    // The engine's only tone map is ACES, so "reinhard" renders as ACES; "none" still applies exposure.
    renderer.setPostProcess({ bloom: env.postProcess.bloom > 0, ssao: false, exposure: env.postProcess.exposure, bloomStrength: env.postProcess.bloom });
  }
  document.body.dataset.post = postOn ? "1" : "0";
  document.body.dataset.shadows = shadowMap ? "1" : "0";
  document.body.dataset.tonemap = env.postProcess.tonemap;
  let yaw = 0.6, pitch = 0.35, distance = view.distance;
  let dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener("pointerdown", (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
  window.addEventListener("pointerup", () => { dragging = false; });
  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    yaw -= (e.clientX - lastX) * 0.01;
    pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - lastY) * 0.01));
    lastX = e.clientX; lastY = e.clientY;
  });
  canvas.addEventListener("wheel", (e) => { distance = Math.max(1, distance * (1 + Math.sign(e.deltaY) * 0.1)); e.preventDefault(); }, { passive: false });

  // Preload every model and image the scene uses, so a missing file is reported before the first frame.
  const meshes = [...new Set(scene.entities.map((e) => e.mesh).filter(Boolean))];
  const textures = [...new Set(scene.entities.filter((e) => !e.mesh && e.texture).map((e) => e.texture))];
  for (const rel of meshes) models.set(rel, await loadModel(rel));
  for (const rel of textures) resolvedImages.set(rel, await loadImage(rel));
  for (const e of scene.entities) {
    if (e.terrain) {
      const data = buildTerrainMeshData(e.terrain);
      terrains.set(e.id, { mesh: createMesh(renderer.gl, data), data });
    }
  }
  quad = createMesh(renderer.gl, verticalQuad());

  // Physics and the player character. A failed start stops the game with the reason shown.
  const saveKey = `winter-save:${game.name}`;
  const loadedSave = loadFromStorage(window.localStorage, saveKey);
  let gameplayState = loadedSave.state;
  let saveDirty = false;
  const entities = playEntities(scene);
  // The Recast WASM is only fetched when the scene carries baked navmesh data, so a game without
  // navmesh makes no extra request. The export ships the file at engine/assets/wasm/recast.wasm
  // (see export-game.cjs); without it a navmesh scene fails here with a named fetch error.
  const navWasm = entities.some((e) => e.navmesh)
    ? await getBytes(new URL("engine/assets/wasm/recast.wasm", import.meta.url))
    : undefined;
  const session = await PlaySession.start(entities, { createWorld: createWorld3D, gravity: GRAVITY, navWasm });
  const runtime = new GameRuntime(session);

  // Initialize Ozz runtime for skinned animation.
  ozzRuntime = await OzzRuntime.create(new URL("engine/assets/wasm/ozz.wasm", import.meta.url));
  // Build Ozz characters for animated entities.
  for (const e of scene.entities) {
    if (e.animation) {
      const { skeleton, clip } = e.animation;
      if (!e.mesh) throw new Error(`"${e.name}" has an animation but no mesh`);
      await loadModel(e.mesh);
      const model = models.get(e.mesh);
      if (!model) throw new Error(`"${e.name}": ${e.mesh} did not load`);
      const skinned = model.primitives.filter((p) => p.skin !== undefined);
      if (skinned.length === 0) throw new Error(`"${e.name}": ${e.mesh} has no skinned mesh`);
      const skinIndex = skinned[0].skin;
      if (skinned.some((p) => p.skin !== skinIndex)) throw new Error(`"${e.name}": ${e.mesh} uses more than one skin`);
      const skeletonBytes = await getBytes(skeleton);
      const clipBytes = await getBytes(clip);
      const anim = PlayAnimation.create(
        ozzRuntime, skeletonBytes, clipBytes, model.skins[skinIndex],
        skinned.map((p) => ({ joints: p.mesh.joints, weights: p.mesh.weights })),
      );
      anim.player.play();
      ozzAnims.set(e.id, anim);
    }
  }
  const persistState = () => {
    try { saveToStorage(window.localStorage, saveKey, gameplayState); saveDirty = false; } catch { /* ignore storage quota errors */ }
  };
  window.__winterGameplay = {
    getState: () => structuredClone(gameplayState),
    setCheckpoint: (id, pos) => { gameplayState = setCheckpoint(gameplayState, id, pos); saveDirty = true; persistState(); return gameplayState; },
    addItem: (id, count = 1) => { gameplayState = addItem(gameplayState, id, count); saveDirty = true; persistState(); return gameplayState; },
    removeItem: (id, count = 1) => { gameplayState = removeItem(gameplayState, id, count); saveDirty = true; persistState(); return gameplayState; },
    respawnPoint: (fallback = [0, 0, 0]) => respawnPoint(gameplayState, fallback),
    save: persistState,
  };
  window.addEventListener("pagehide", () => {
    if (saveDirty) persistState();
    runtime.dispose();
    session.stop();
    inputAdapter.detach();
    quality.shadowMap?.dispose();
  }, { once: true });
  const hasCharacter = session.characterEntityId !== null;
  say(`${game.name}: ${scene.entities.length} entities, ${session.bodyCount} physics bodies${hasCharacter ? "" : ", no player character"}`);
  // Machine-readable state for tests and tools: physics bodies, frames run, ground state and landings.
  document.body.dataset.bodies = String(session.bodyCount);
  document.body.dataset.frames = "0";
  // Whether Play loaded the scene's baked navmesh. start() throws if the Recast runtime or a
  // navmesh fails to load, so reaching here with navmesh entities means they all loaded.
  document.body.dataset.navmesh = entities.some((e) => e.navmesh) ? "1" : "0";
  // The first crowd agent, so tests can watch it patrol through dataset.crowd below.
  const crowdAgentId = entities.find((e) => e.crowd)?.id ?? null;

  let followPoint = [...view.centre];
  let last = performance.now();
  const frame = (now) => {
    profiler.frame();
    profiler.begin("frame");
    const frameSeconds = (now - last) / 1000;
    last = now;
    runtime.setYaw(yaw);
    inputAdapter.pollGamepads();
    const [moveX, moveY] = input.move();
    const jumpDown = input.down("jump");
    const frameInput = { forward: -moveY, right: moveX, jump: jumpDown && !jumpWasDown };
    jumpWasDown = jumpDown;
    runtime.advance(frameSeconds, frameInput);
    input.endTick();

    // Update Ozz animation state machines.
    for (const anim of ozzAnims.values()) anim.update(frameSeconds);

    // The camera follows the player character when there is one, otherwise it frames the scene.
    const target = runtime.characterPosition ?? view.centre;
    followPoint = smoothFollow(followPoint, target, CAMERA_FOLLOW_RATE, frameSeconds);
    renderer.resize();
    camera.target = followPoint;
    camera.position = orbitPosition(followPoint, yaw, pitch, distance);
    camera.update();

    const worlds = worldMatrices(scene, session.overrides);
    // Shadow pass before the colour pass, as in the engine demo. Shadows off means no map is bound.
    if (shadowMap) {
      const lvp = lightViewProjection(light.direction, followPoint, SHADOW_HALF_EXTENT);
      const casters = [];
      for (const e of scene.entities) {
        const gpu = e.mesh ? models.get(e.mesh) : null;
        if (gpu) for (const p of gpu.primitives) casters.push({ mesh: p.mesh, model: worlds.get(e.id) });
        const terrainGpu = e.terrain ? terrains.get(e.id) : null;
        if (terrainGpu) casters.push({ mesh: terrainGpu.mesh, model: worlds.get(e.id) });
      }
      shadowMap.render(casters, lvp);
      renderer.setShadowMap(shadowMap, lvp);
    } else {
      renderer.setShadowMap(undefined);
    }
    if (hasCharacter) {
      say(`${game.name}: ${runtime.grounded ? "on ground" : "in air"}, landings ${runtime.landings}`);
    }
    document.body.dataset.frames = String(Number(document.body.dataset.frames) + 1);
    document.body.dataset.grounded = runtime.grounded ? "1" : "0";
    document.body.dataset.landings = String(runtime.landings);
    if (crowdAgentId !== null) {
      const agent = session.crowdAgentState(crowdAgentId);
      if (agent) document.body.dataset.crowd = `${agent.position[0].toFixed(3)},${agent.position[2].toFixed(3)}`;
    }
    renderer.beginFrame(camera, light);
    for (const e of scene.entities) {
      const m = worlds.get(e.id);
      if (e.mesh) {
        const gpu = models.get(e.mesh);
        if (!gpu) continue;
        for (const p of gpu.primitives) {
          const boneMatrices = ozzAnims.get(e.id)?.palette;
          renderer.drawMesh(p.mesh, m, {
            color: p.color, texture: p.texture, normalTexture: p.normalTexture,
            metallicRoughnessTexture: p.metallicRoughnessTexture, emissiveTexture: p.emissiveTexture,
            metallic: p.metallic, roughness: p.roughness, emissive: p.emissive, boneMatrices,
          });
        }
      } else if (e.terrain && terrains.has(e.id)) {
        const tex = e.texture && resolvedImages.has(e.texture) ? resolvedImages.get(e.texture) : undefined;
        renderer.drawMesh(terrains.get(e.id).mesh, m, {
          color: tex ? [1, 1, 1] : [0.42, 0.55, 0.34],
          texture: tex,
          roughness: 0.9,
          metallic: 0.0,
        });
      } else if (e.texture && resolvedImages.has(e.texture)) {
        renderer.drawMesh(quad, m, { color: [1, 1, 1], texture: resolvedImages.get(e.texture) });
      }
    }
    // ---- Particle effects: simulate per-entity emitters, render via GPU point sprites ----
    for (const e of scene.entities) {
      if (!e.particleEffect) continue;
      const m = worlds.get(e.id);
      const pos = m ? [m[12], m[13], m[14]] : [0, 0, 0];
      let emitter = particleEmitters.get(e.id);
      if (!emitter) {
        const preset = PARTICLE_PRESETS[e.particleEffect.name];
        if (!preset) continue;
        emitter = new ParticleEmitter(preset);
        particleEmitters.set(e.id, emitter);
      }
      emitter.update(frameSeconds, pos);
    }
    for (const emitter of particleEmitters.values()) {
      if (emitter.particles.length === 0) continue;
      renderer.drawParticles(emitter.particles);
    }
    renderer.endFrame();
    profiler.end("frame");
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

start().catch(fail);
