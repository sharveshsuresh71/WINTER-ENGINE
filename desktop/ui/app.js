// WINTER ENGINE desktop editor. Renders and simulates with the engine's own modules, copied into
// ./engine by scripts/build-desktop-ui.mjs. Project and asset I/O go through the desktop shell's
// command bridge (./bridge.js: Electron IPC, or Tauri when built for Tauri). Play mode runs the
// engine's 3D physics world (Jolt, WASM) on a snapshot of the scene.
import { Renderer } from "./engine/render/renderer.js";
import { PerspectiveCamera } from "./engine/render/camera.js";
import { parseGltf } from "./engine/render/gltf.js";
import { createMesh, loadTexture } from "./engine/render/gl.js";
import { uploadModel } from "./engine/render/model.js";
import { mat4, quat, vec3 } from "./engine/vendor/gl-matrix/esm/index.js";
import { createWorld3D } from "./engine/physics/world3d.js";
import { InputState } from "./engine/core/input.js";
import { attachBrowserInput } from "./engine/core/input-browser.js";
import { PlaySession, cameraRelativeDirection } from "./engine/game/runtime/play-session.js";
import { screenRay, pickSceneEntities } from "./engine/game/runtime/picking.js";
import { TriangleBVH } from "./engine/physics/bvh.js";
import { CommandHistory } from "./engine/game/runtime/editor.js";
import { AudioEngine } from "./engine/game/runtime/audio.js";
import { ParticleEmitter } from "./engine/game/runtime/particles.js";
import { OzzRuntime, PlayAnimation } from "./engine/game/ozz/index.js";
import { Enemy3D, navMeshFromTops } from "./engine/game/gameplay/enemy-3d.js";
import { Health } from "./engine/game/gameplay/combat.js";
import { AudioCueRouter } from "./engine/game/gameplay/audio-cues.js";
import { buildHLODFromScene, HLODBuildOptions } from "./engine/game/runtime/hlod.js";
import { profiler } from "./engine/profiler.js";
import { invoke, showOpenDialog, onMenuAction, openExternal, getPathForFile } from "./bridge.js";
import {
  constraintTargets, defaultConstraint, validateConstraint, pruneConstraints,
  degreesToRadians, radiansToDegrees, listConstraints,
} from "./constraints.js";
import { connectDebugger, showDebugger, hideDebugger } from "./debugger.js";
import { initAnimationIK, showAnimationIK, hideAnimationIK, refreshEntityList as refreshAnimIKEntityList } from "./animation-ik.js";
// The single validated write path for scene edits. Inspector changes go through these commands so a
// user edit gets exactly the validation an AI edit gets, and is refused when the value would make the
// scene unsavable. Before this, the inspector mutated state.scene directly and could write an
// animation with an empty clip or a null skeleton — shapes project.cjs validateAnimation rejects at
// save time, so the editor produced projects that could not be saved.
import * as SC from "./scene-commands.js";

const $ = (id) => document.getElementById(id);
const errText = (e) => (typeof e === "string" ? e : e?.message ?? String(e));

// Shared action-based input adapter for editor Play. The same adapter is used by the exported player.
const editorInput = new InputState();
const editorInputAdapter = attachBrowserInput(editorInput, { target: window, boundKeys: [
  "KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space",
] });

// ---- native folder dialog --------------------------------------------------------------------------
// The desktop shell shows the dialog and returns the chosen path, or null when cancelled. There is
// no text-input fallback: a folder typed into a prompt is exactly the kind of path a dialog prevents.
async function showOpenFolderDialog() {
  return showOpenDialog({ properties: ["openDirectory"], title: "Select Project Folder" });
}

// ---- state -------------------------------------------------------------------------------------
const state = {
  root: null, manifest: null, scenePath: null, scene: null,
  selected: null, dirty: false, assets: [],
  gpu: new Map(), loading: new Map(), failed: new Set(),
  models: new Map(),      // parsed glTF per asset path; Play reads skins from here
  skinnedDraws: 0,        // skinned primitives drawn with an Ozz palette in the last frame
  stats: { drawn: 0, culled: 0 },
  worldDirty: true, worlds: new Map(),
  // HLOD state
  hlodHierarchy: null,
  hlodNeedsRebuild: false,
  hlodOptions: {
    maxClusterSize: 50000,
    maxClustersPerLevel: 64,
    simplificationRatio: 0.5,
    minProxyTriangles: 32,
    clusterSpacing: 50,
    screenSizeThresholds: [Infinity, 800, 400, 200, 100],
    maxLevels: 4,
  } as HLODBuildOptions,
};

// Particle effect presets referenced by entity.particleEffect.name.
// Each preset configures a CPU ParticleEmitter; rendering uses Renderer.drawParticles
// which routes to GpuParticleSystem (GPU transform-feedback when available, CPU fallback otherwise).
const PARTICLE_PRESETS = {
  smoke:  { rate: 15, lifetime: [1.5, 3.0], speed: [0.3, 1.0], gravity: [0, 0.5, 0], maxParticles: 512 },
  fire:   { rate: 30, lifetime: [0.3, 0.7], speed: [0.8, 2.0], gravity: [0, -3, 0], maxParticles: 512 },
  spark:  { rate: 8,  lifetime: [0.2, 0.5], speed: [1.5, 4.0], gravity: [0, -9.81, 0], maxParticles: 256 },
  magic:  { rate: 20, lifetime: [0.8, 1.5], speed: [0.2, 0.8], gravity: [0, -0.5, 0], maxParticles: 512 },
};

// Play-mode state. The scene snapshot is the copy restored on Stop.
const play = {
  session: null,    // engine PlaySession while playing; owns the Jolt world and simulated poses
  snapshot: null,   // scene copy restored on Stop
  anims: new Map(), // entity id -> PlayAnimation (Ozz character) for entities with `animation`
  enemies: new Map(),   // entity id -> { name, scale, enemy: Enemy3D } for entities with `enemy`
  enemyPoses: new Map(),// entity id -> simulated pose of an enemy (enemies have no physics body)
  heroHealth: null,     // Health of the player character while an enemy scene plays
  heroDefeated: false,
  keys: new Set(),
  last: 0,          // timestamp of the previous frame
  audio: null,      // AudioEngine while playing
  voices: [],       // one entry per sound started by Play
  cueRouter: null,  // routes gameplay events to cue sounds
  wasGrounded: false,
  airborneY: 0,
  contactCounts: new Map(), // "idA|idB" (sorted) -> contactAdded count, for the physics panel
  unsubscribeEvents: null, // removes the Play event subscription on Stop
};
const isPlaying = () => play.session !== null;

// Gameplay cue sounds. These are one-shot effects triggered by gameplay events
// (footsteps, jumps, landings, hits, death). Only assets that exist in the
// project are loaded; unmapped or missing events stay silent.
const CUE_SOUNDS = {
  footstep: "assets/footstep.wav",
  "footstep:stone": "assets/footstep_stone.wav",
  jump: "assets/jump.wav",
  land: "assets/land.wav",
  hit: "assets/hit.wav",
  "hit:heavy": "assets/hit_heavy.wav",
  death: "assets/death.wav",
};

// Undo and redo. Each committed edit stores a snapshot of the scene before and after it.
const history = new CommandHistory(200);
let lastCommitted = null; // scene snapshot after the most recent committed edit

// Rendering is on demand: the frame loop draws only when something changed.
let needsRender = true;
function requestRender() { needsRender = true; }

// ---- log and status ----------------------------------------------------------------------------
function log(text, level = "info") {
  const div = document.createElement("div");
  div.className = level;
  div.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  const box = $("console");
  box.appendChild(div);
  while (box.childElementCount > 500) box.firstElementChild.remove();
  box.scrollTop = box.scrollHeight;
  $("sMsg").textContent = text;
}

function refreshStatus() {
  $("sProject").textContent = state.manifest ? `Project: ${state.manifest.name}` : "No project";
  $("sScene").textContent = state.scene ? `Scene: ${state.scene.name}` : "";
  $("sCount").textContent = state.scene ? `Entities: ${state.scene.entities.length}` : "";
  $("sDrawn").textContent = state.scene ? `Drawn: ${state.stats.drawn}  Culled: ${state.stats.culled}` : "";
  $("sDirty").textContent = isPlaying() ? "PLAYING" : state.dirty ? "Unsaved changes" : (state.scene ? "Saved" : "");
}

function markDirty(label = "Edit") {
  if (lastCommitted && state.scene) {
    const before = lastCommitted;
    const after = structuredClone(state.scene);
    history.execute({
      label,
      execute() { state.scene = structuredClone(after); state.worldDirty = true; },
      undo() { state.scene = structuredClone(before); state.worldDirty = true; },
    });
    lastCommitted = after;
  }
  state.dirty = true;
  state.worldDirty = true;
  // Request HLOD rebuild when scene changes
  requestHLODRebuild();
  // Lets the Tools panel keep a crash-recovery snapshot of unsaved work (features.js).
  window.dispatchEvent(new CustomEvent("winter:dirty", { detail: { root: state.root, scenePath: state.scenePath, scene: state.scene } }));
  refreshAll();
}

function resetHistory() {
  history.clear();
  lastCommitted = state.scene ? structuredClone(state.scene) : null;
}

/**
 * Commits the result of a scene-commands.js command. A refused command leaves the scene untouched and
 * reports why, instead of writing a value the backend would reject on save. The inspector previously
 * mutated the live entity first and only then discovered the problem, if ever.
 */
function commitEdit(label, result) {
  if (!result.ok) {
    refreshInspector();
    log(result.error ?? "edit refused", "warn");
    return false;
  }
  state.scene = result.scene;
  markDirty(label);
  return true;
}

// Undo or redo one edit. Keeps the selection only if the entity still exists.
function stepHistory(direction) {
  if (isPlaying()) return;
  const moved = direction === "undo" ? history.undo() : history.redo();
  if (!moved) { log(direction === "undo" ? "Nothing to undo" : "Nothing to redo"); return; }
  lastCommitted = structuredClone(state.scene);
  if (!state.scene.entities.some((e) => e.id === state.selected)) state.selected = null;
  state.dirty = true;
  log(direction === "undo" ? "Undid last edit" : "Redid edit");
  refreshAll();
}

// ---- engine: viewport --------------------------------------------------------------------------
const canvas = $("view");
const renderer = new Renderer(canvas);
const camera = new PerspectiveCamera();
const textureCache = new Map();
const imageTextures = new Map(); // image asset path -> GPU texture
const imageFailed = new Set();
let imageQuad = null;
const light = { direction: [-0.3, -1, -0.5], color: [0.9, 0.9, 0.9], ambient: [0.45, 0.45, 0.5] };
let yaw = 0.6, pitch = 0.35, distance = 8, centre = [0, 0, 0];
let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;
let lastFrameTime = 0;
const particleEmitters = new Map();

function pickAtPointer(clientX, clientY) {
  if (typeof isPlaying === "function" && isPlaying()) return;
  if (!state.scene || !Array.isArray(state.scene.entities)) return;
  const rect = canvas.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return;
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
  if (Math.abs(ndcX) > 1 || Math.abs(ndcY) > 1) return;
  updateCamera();
  const invVP = mat4.invert(mat4.create(), camera.viewProjection);
  if (!invVP) return;
  const ray = screenRay(invVP, ndcX, ndcY);
  const pickables = [];
  for (const e of state.scene.entities) {
    if (e.visible === false || e.pickable === false) continue;
    const worldMatrix = state.worlds?.get?.(e.id) ?? matrixFrom(e.transform.position, e.transform.rotation, e.transform.scale);
    const inverseWorldMatrix = mat4.invert(mat4.create(), worldMatrix);
    if (!inverseWorldMatrix) continue;
    const bvhs = e._bvh ? [e._bvh] : (e.mesh && state.models?.get?.(e.mesh)?.bvhs) || [];
    for (const bvh of bvhs) {
      pickables.push({ id: e.id, bvh, worldMatrix, inverseWorldMatrix });
    }
  }
  const hit = pickSceneEntities(pickables, ray);
  state.selected = hit ? hit.entityId : null;
  if (typeof refreshAll === "function") refreshAll();
}

canvas.addEventListener("pointerdown", (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; downX = e.clientX; downY = e.clientY; canvas.setPointerCapture(e.pointerId); requestRender(); });
canvas.addEventListener("pointerup", (e) => {
  const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
  dragging = false;
  if (moved < 4) pickAtPointer(e.clientX, e.clientY);
});
canvas.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  yaw -= (e.clientX - lastX) * 0.01;
  pitch = Math.max(-1.3, Math.min(1.3, pitch + (e.clientY - lastY) * 0.01));
  lastX = e.clientX; lastY = e.clientY; requestRender();
});
canvas.addEventListener("wheel", (e) => { distance = Math.max(1, Math.min(500, distance * (1 + e.deltaY * 0.001))); requestRender(); e.preventDefault(); }, { passive: false });

function updateCamera() {
  camera.aspect = canvas.width / Math.max(1, canvas.height);
  camera.position = [
    centre[0] + distance * Math.cos(pitch) * Math.sin(yaw),
    centre[1] + distance * Math.sin(pitch),
    centre[2] + distance * Math.cos(pitch) * Math.cos(yaw),
  ];
  camera.target = centre;
  camera.update();
}

// Entity local transform -> matrix. A zero quaternion falls back to identity.
function matrixFrom(pos, rot, scale) {
  const len = Math.hypot(rot[0], rot[1], rot[2], rot[3]);
  const r = len > 1e-9 ? [rot[0] / len, rot[1] / len, rot[2] / len, rot[3] / len] : [0, 0, 0, 1];
  return mat4.fromRotationTranslationScale(mat4.create(), quat.fromValues(...r), pos, scale);
}

// Identity pose for entities with no transform: a navmesh is baked in world space and carries none.
const IDENTITY_TRS = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

// World matrices from the hierarchy. During Play, entities with physics use the simulated pose
// instead of their stored transform (the play session's overrides), so children follow their parents.
function computeWorlds() {
  const byId = new Map(state.scene.entities.map((e) => [e.id, e]));
  const out = new Map();
  const world = (e) => {
    if (out.has(e.id)) return out.get(e.id);
    const ov = isPlaying() ? (play.session.overrides.get(e.id) ?? play.enemyPoses.get(e.id)) : null;
    const t = e.transform ?? IDENTITY_TRS;
    let m = ov ? matrixFrom(ov.position, ov.rotation, ov.scale)
               : matrixFrom(t.position, t.rotation, t.scale);
    const parent = e.parent == null ? null : byId.get(e.parent);
    if (parent) m = mat4.multiply(mat4.create(), world(parent), m);
    out.set(e.id, m);
    return m;
  };
  for (const e of state.scene.entities) world(e);
  return out;
}

function currentWorlds() {
  if (state.worldDirty || !state.scene) {
    state.worlds = state.scene ? computeWorlds() : new Map();
    state.worldDirty = false;
  }
  return state.worlds;
}

// Loads one GLB asset through the engine's parser and uploader. Failures are logged once.
function loadAsset(rel) {
  if (state.gpu.has(rel)) return Promise.resolve(state.gpu.get(rel));
  if (state.failed.has(rel)) return Promise.resolve(null);
  if (state.loading.has(rel)) return state.loading.get(rel);
  const root = state.root;
  const p = (async () => {
    const bytes = await invoke("asset_read", { path: root, asset: rel });
    const model = parseGltf(bytes);
    const gpu = await uploadModel(renderer.gl, model, textureCache);
    gpu.bvhs = (model.primitives || [])
      .filter((p) => p.positions && p.indices)
      .map((p) => new TriangleBVH(p.positions, p.indices instanceof Uint32Array ? p.indices : new Uint32Array(p.indices)));
    model.bvhs = gpu.bvhs;
    if (root !== state.root) { gpu.dispose(); return null; }
    state.models.set(rel, model);
    for (const w of gpu.warnings) log(`${rel}: ${w}`, "warn");
    state.gpu.set(rel, gpu);
    requestRender();
    log(`Loaded ${rel} (${gpu.primitives.length} primitives)`);
    return gpu;
  })().catch((e) => {
    state.failed.add(rel);
    log(`Could not load ${rel}: ${errText(e)}`, "error");
    return null;
  }).finally(() => state.loading.delete(rel));
  state.loading.set(rel, p);
  return p;
}

// Loads one image asset (PNG, JPEG or WebP) as a GPU texture, through a temporary blob URL.
function loadImage(rel) {
  if (imageTextures.has(rel)) return imageTextures.get(rel);
  if (imageFailed.has(rel)) return null;
  const root = state.root;
  const ext = rel.split(".").pop().toLowerCase();
  const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
  invoke("asset_read", { path: root, asset: rel })
    .then(async (raw) => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(raw)], { type }));
      try {
        const tex = await loadTexture(renderer.gl, url, new Map(), true);
        if (root !== state.root) return;
        imageTextures.set(rel, tex);
        log(`Loaded image ${rel}`);
        requestRender();
      } finally {
        URL.revokeObjectURL(url);
      }
    })
    .catch((e) => {
      imageFailed.add(rel);
      log(`Could not load image ${rel}: ${errText(e)}`, "error");
    });
  return null;
}

// A vertical square facing +Z, so an image reads upright from the default camera.
function verticalQuad() {
  return {
    positions: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
  };
}

// Draws an entity that has an image and no mesh, placed and scaled by its transform.
function drawImageEntity(e, worlds) {
  const tex = loadImage(e.texture);
  if (!tex) return;
  if (!imageQuad) imageQuad = createMesh(renderer.gl, verticalQuad());
  const m = worlds.get(e.id);
  renderer.drawMesh(imageQuad, m, { color: [1, 1, 1], texture: tex });
}

function frame() {
  profiler.frame();
  profiler.begin("frame");
  if (!needsRender) { profiler.end("frame"); requestAnimationFrame(frame); return; }
  needsRender = false;
  let skinnedThisFrame = 0;
  const now = performance.now();
  const dt = lastFrameTime ? (now - lastFrameTime) / 1000 : 0;
  lastFrameTime = now;
  renderer.resize();
  updateCamera();
  renderer.beginFrame(camera, light);

  // Build HLOD hierarchy if needed
  if (state.hlodNeedsRebuild && state.scene && !isPlaying()) {
    buildHLODHierarchy();
  }

  if (state.scene) {
    const worlds = currentWorlds();

    // Draw HLOD proxies for distant objects (editor mode only)
    if (!isPlaying() && state.hlodHierarchy) {
      renderer.drawHLOD();
    }

    for (const e of state.scene.entities) {
      if (!e.mesh) {
        if (e.texture) drawImageEntity(e, worlds);
        continue;
      }
      const gpu = state.gpu.get(e.mesh);
      if (!gpu) { loadAsset(e.mesh); continue; }
      const m = worlds.get(e.id);
      // During Play, use PlayAnimation's bone palette (from startAnimations) as primary,
      // with PlaySession's as fallback for non-Ozz animations.
      const anim = isPlaying() ? play.anims.get(e.id) : undefined;
      const bonePalette = anim?.palette ?? (isPlaying() ? play.session.getBonePalette(e.id) : undefined);
      for (const p of gpu.primitives) {
        const boneMatrices = bonePalette && p.skin !== undefined ? bonePalette : undefined;
        const drawn = renderer.drawMesh(p.mesh, m, {
          color: p.color, texture: p.texture, normalTexture: p.normalTexture,
          metallicRoughnessTexture: p.metallicRoughnessTexture, emissiveTexture: p.emissiveTexture,
          metallic: p.metallic, roughness: p.roughness, emissive: p.emissive, boneMatrices,
        });
        if (drawn && boneMatrices) skinnedThisFrame++;
      }
    }
    // ---- Particle effects: simulate per-entity emitters, render via GPU point sprites ----
    // In Play mode, particles are handled by PlaySession; this code only runs in editor mode.
    if (!isPlaying()) {
      let hasActiveParticles = false;
      for (const e of state.scene.entities) {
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
        emitter.update(dt, pos);
        if (emitter.particles.length > 0) hasActiveParticles = true;
      }
      for (const [id] of particleEmitters) {
        if (!state.scene.entities.some((e) => e.id === id)) particleEmitters.delete(id);
      }
      for (const emitter of particleEmitters.values()) {
        if (emitter.particles.length === 0) continue;
        renderer.drawParticles(emitter.particles);
      }
      if (hasActiveParticles) needsRender = true;
    }
  }
  state.stats = renderer.endFrame();
  state.skinnedDraws = skinnedThisFrame;
  refreshStatus();
  profiler.end("frame");
  requestAnimationFrame(frame);
}

// Centres the camera on the content: the bounding box of every entity's world origin.
function frameScene() {
  if (!state.scene || state.scene.entities.length === 0) { centre = [0, 0, 0]; distance = 8; return; }
  const worlds = currentWorlds();
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const e of state.scene.entities) {
    const m = worlds.get(e.id);
    for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], m[12 + i]); hi[i] = Math.max(hi[i], m[12 + i]); }
  }
  centre = [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2);
  const extent = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 2);
  distance = Math.min(400, Math.max(4, extent * 1.8));
}

/**
 * Builds or rebuilds the HLOD hierarchy from the current scene.
 * Call this when the scene changes (entities added/removed/moved significantly).
 */
async function buildHLODHierarchy() {
  if (!state.scene || state.scene.entities.length === 0) {
    state.hlodHierarchy = null;
    renderer.setHLODHierarchy(undefined);
    return;
  }

  // Collect entities that have meshes
  const meshEntities = state.scene.entities.filter(e => e.mesh);
  if (meshEntities.length === 0) {
    state.hlodHierarchy = null;
    renderer.setHLODHierarchy(undefined);
    return;
  }

  try {
    const hierarchy = await buildHLODFromScene(
      meshEntities.map(e => ({
        id: String(e.id),
        name: e.name,
        mesh: e.mesh,
        transform: e.transform,
      })),
      state.gpu,
      state.hlodOptions
    );

    state.hlodHierarchy = hierarchy;
    renderer.setHLODHierarchy(hierarchy);
    state.hlodNeedsRebuild = false;
    log(`HLOD built: ${hierarchy.clusters.length} clusters, ${hierarchy.totalOriginalTriangles} original triangles, ${hierarchy.totalProxyTriangles} proxy triangles`);
  } catch (err) {
    log(`HLOD build failed: ${err.message}`, "warn");
    state.hlodHierarchy = null;
    renderer.setHLODHierarchy(undefined);
  }
}

// Trigger HLOD rebuild when scene changes
function requestHLODRebuild() {
  state.hlodNeedsRebuild = true;
  requestRender();
}

// ---- Play mode ---------------------------------------------------------------------------------
// The simulation lives in the engine (PlaySession, src/game/runtime/play-session.ts). This section
// resolves scene entities to world-space poses, turns keys into input, and plays scene sounds.
// Scene entities that take part in Play. Their stored transform is their rest pose. Navmesh and
// crowd entities are forwarded too, so Play loads the scene's baked Recast data (the exported
// player does the same). They are baked in world space and may have no transform, so the world
// matrix falls back to an identity pose for them.
function resolvePlayEntities() {
  const rest = computeWorlds();
  return state.scene.entities.filter((e) => e.body || e.character || e.navmesh || e.crowd).map((e) => {
    const m = rest.get(e.id);
    const t = e.transform ?? IDENTITY_TRS;
    return {
      id: e.id,
      name: e.name,
      hasParent: e.parent != null,
      body: e.body,
      character: e.character,
      constraint: e.constraint,
      navmesh: e.navmesh,
      crowd: e.crowd,
      position: m ? [...mat4.getTranslation(vec3.create(), m)] : [...t.position],
      rotation: m ? [...mat4.getRotation(quat.create(), m)] : [...t.rotation],
      scale: m ? [...mat4.getScaling(vec3.create(), m)] : [...t.scale],
    };
  });
}

// Fetches the Recast WASM runtime from the compiled engine folder. npm run desktop:ui copies it
// there from assets/wasm/recast.wasm (see scripts/build-desktop-ui.mjs).
async function fetchRecastWasm() {
  const res = await fetch(new URL("./engine/wasm/recast.wasm", import.meta.url));
  if (!res.ok) throw new Error(`cannot fetch recast.wasm (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function startPlay() {
  requireProject();
  if (isPlaying()) return;
  const entities = resolvePlayEntities();
  if (entities.length === 0) log("No body or character in this scene: Play runs with nothing to simulate", "warn");

  const snapshot = structuredClone(state.scene);
  // The Recast WASM is fetched only when the scene carries baked navmesh data, so an ordinary
  // scene makes no extra request. Without it a navmesh scene fails here with a named fetch error.
  const navWasm = entities.some((e) => e.navmesh) ? await fetchRecastWasm() : undefined;
  let anims = new Map();
  let audioEngine = null;
  let enemyStart;
  let session;
  try {
    anims = await startAnimations();
    session = await PlaySession.start(entities, { createWorld: createWorld3D, gravity: [0, -9.81, 0], navWasm }, anims);
    enemyStart = startEnemies(entities, session);
    audioEngine = await startAudio();
  } catch (err) {
    for (const a of anims.values()) a.dispose();
    if (session) session.stop();
    throw err;
  }
  // Contact pairs between rigid bodies, counted per Play, feed the physics diagnostics panel.
  // The subscription is removed on Stop, so a stopped session keeps no references.
  play.contactCounts = new Map();
  play.lastPhysicsError = null;
  play.unsubscribeEvents = session.onEvent((ev) => {
    if (!ev || ev.type !== "contactAdded") return;
    const key = [ev.aId ?? "?", ev.bId ?? "?"].sort().join("|");
    play.contactCounts.set(key, (play.contactCounts.get(key) || 0) + 1);
  });
  Object.assign(play, {
    session, snapshot, anims, keys: new Set(), last: performance.now(), audio: audioEngine,
    enemies: enemyStart.enemies, enemyPoses: enemyStart.poses, heroHealth: enemyStart.heroHealth, heroDefeated: false,
  });
  document.body.dataset.mode = "play";
  document.activeElement?.blur(); // keep Space from activating the focused toolbar button
  log(`Play started: ${entities.length} physics entit${entities.length === 1 ? "y" : "ies"}. Esc stops.`);
  refreshAll();
  requestAnimationFrame(playTick);
}

// Ozz runtime, loaded once per editor session from the copied wasm module.
let ozzRuntimePromise = null;
function ozzRuntime() {
  ozzRuntimePromise ??= OzzRuntime.create(new URL("./engine/wasm/ozz.wasm", import.meta.url)).catch((err) => {
    ozzRuntimePromise = null;
    throw err;
  });
  return ozzRuntimePromise;
}

// Builds the Ozz character for each entity with an `animation` component. Each one must have a
// mesh whose glTF skin the Ozz archives match (joint count, pose match, index range); otherwise Play
// stops with the reason instead of drawing a wrong pose.
async function startAnimations() {
  const animated = state.scene.entities.filter((e) => e.animation);
  const anims = new Map();
  if (animated.length === 0) return anims;
  const runtime = await ozzRuntime();
  try {
    for (const e of animated) {
      const { skeleton, clip } = e.animation;
      if (!e.mesh) throw new Error(`"${e.name}" has an animation but no mesh to skin`);
      await loadAsset(e.mesh);
      const model = state.models.get(e.mesh);
      if (!model) throw new Error(`"${e.name}": ${e.mesh} did not load`);
      const skinned = model.primitives.filter((p) => p.skin !== undefined);
      if (skinned.length === 0) throw new Error(`"${e.name}": ${e.mesh} has no skinned mesh`);
      const skinIndex = skinned[0].skin;
      if (skinned.some((p) => p.skin !== skinIndex)) throw new Error(`"${e.name}": ${e.mesh} uses more than one skin`);
      const skeletonBytes = new Uint8Array(await invoke("asset_read", { path: state.root, asset: skeleton }));
      const clipBytes = new Uint8Array(await invoke("asset_read", { path: state.root, asset: clip }));
      const anim = PlayAnimation.create(
        runtime, skeletonBytes, clipBytes, model.skins[skinIndex],
        skinned.map((p) => ({ joints: p.mesh.joints, weights: p.mesh.weights })),
      );
      anim.player.play();   // the clip loops from Play start until Stop
      anims.set(e.id, anim);
      log(`"${e.name}" animated by Ozz: ${anim.jointCount} joints, ${anim.player.duration.toFixed(2)} s clip`);
    }
  } catch (err) {
    for (const a of anims.values()) a.dispose();
    throw err;
  }
  return anims;
}

// Hero health for enemy scenes, and the damage a melee hit does to it is set by each enemy.
const HERO_HEALTH = 100;
const HERO_IFRAMES = 0.3;

// Builds the enemies for Play. Enemies need a player character (their target). The navmesh comes from
// the scene's static box tops at the enemies' ground height, so walls are not walked on.
function startEnemies(physicsEntities, session) {
  const result = { enemies: new Map(), poses: new Map(), heroHealth: null };
  const list = state.scene.entities.filter((e) => e.enemy);
  if (list.length === 0) return result;
  if (session.characterEntityId == null) throw new Error("enemies need a player character in the scene");
  const boxes = physicsEntities
    .filter((p) => p.body && p.body.motion === "static" && p.body.shape === "box")
    .map((p) => ({
      center: p.position,
      halfExtents: (p.body.halfExtents ?? [0.5, 0.5, 0.5]).map((h, i) => h * p.scale[i]),
    }));
  const groundY = list[0].transform.position[1];
  const nav = navMeshFromTops(boxes, groundY);
  for (const e of list) {
    const en = e.enemy;
    const [x, y, z] = e.transform.position;
    const r = en.patrolRadius ?? 0;
    const patrolPoints = r > 0 ? [{ x: x - r, y: z }, { x: x + r, y: z }] : [{ x, y: z }];
    const enemy = new Enemy3D({
      maxSpeed: en.speed, detectRange: en.detectRange, loseRange: en.loseRange, attackRange: en.attackRange,
      attackCooldown: en.attackCooldown, damage: en.damage, patrolPoints,
    }, [x, y, z], nav);
    result.enemies.set(e.id, { name: e.name, scale: [...e.transform.scale], enemy });
    result.poses.set(e.id, { position: [x, y, z], rotation: [0, 0, 0, 1], scale: [...e.transform.scale] });
  }
  result.heroHealth = new Health(HERO_HEALTH, HERO_IFRAMES);
  log(`${list.length} enem${list.length === 1 ? "y" : "ies"} active; navmesh from ${nav.polygons().length} walkable polygons`);
  return result;
}

// Loads every sound in the scene and starts it. Without Web Audio the scene still plays, silently.
async function startAudio() {
  const sounds = state.scene.entities.filter((e) => e.audio);
  if (sounds.length === 0) return null;
  let engine;
  try {
    engine = new AudioEngine();
    await engine.resume();
  } catch (err) {
    log(`Audio unavailable, playing silently: ${errText(err)}`, "warn");
    return null;
  }
  try {
    for (const e of sounds) {
      if (!engine.buffers?.has(e.audio.asset)) {
        const bytes = await invoke("asset_read", { path: state.root, asset: e.audio.asset });
        await engine.load(e.audio.asset, bytes);
      }
    }
    for (const e of sounds) {
      const node = engine.play(e.audio.asset, { volume: e.audio.volume, loop: e.audio.looped });
      play.voices.push({ entity: e.name, asset: e.audio.asset, node });
    }
    // Load gameplay cue sounds that exist in the project, then wire the cue router.
    for (const asset of Object.values(CUE_SOUNDS)) {
      if (state.assets.includes(asset) && !engine.buffers?.has(asset)) {
        const bytes = await invoke("asset_read", { path: state.root, asset });
        await engine.load(asset, bytes);
      }
    }
    const cueSink = {
      play(id, opts) {
        if (!engine || !engine.buffers?.has(id)) return;
        try { engine.play(id, opts); } catch { /* one-shot already finished */ }
      },
    };
    play.cueRouter = new AudioCueRouter(cueSink, {
      sounds: CUE_SOUNDS,
      footstepInterval: 0.3,
      pitchVariation: 0.08,
    });
    log("Started " + sounds.length + " sound" + (sounds.length === 1 ? "" : "s"));
    return engine;
  } catch (err) {
    engine.dispose();
    throw err;
  }
}

function stopAudio() {
  for (const v of play.voices) { try { v.node.stop(); } catch { /* already ended */ } }
  play.voices = [];
  if (play.audio) { play.audio.dispose(); play.audio = null; }
}

function stopPlay() {
  if (!isPlaying()) return;
  stopAudio();
  for (const a of play.anims.values()) a.dispose();
  play.anims = new Map();
  play.enemies = new Map(); play.enemyPoses = new Map(); play.heroHealth = null;
  play.cueRouter = null; play.wasGrounded = false; play.airborneY = 0;
  if (play.unsubscribeEvents) { play.unsubscribeEvents(); play.unsubscribeEvents = null; }
  play.contactCounts = new Map();
  play.session.stop();
  state.scene = play.snapshot;
  play.session = null; play.snapshot = null; play.keys = new Set();
  state.worldDirty = true;
  if (!state.scene.entities.some((e) => e.id === state.selected)) state.selected = null;
  document.body.dataset.mode = "edit";
  log("Play stopped. Scene restored to its state before Play.");
  requestRender();
  refreshAll();
}

// One enemy step per enemy against the simulated player, the physics world (line of sight) and health.
function stepEnemies(dt) {
  if (play.enemies.size === 0) return;
  const hero = play.session.characterEntityId;
  const heroPos = hero != null ? (play.session.overrides.get(hero)?.position ?? null) : null;
  for (const [id, en] of play.enemies) {
    const r = en.enemy.step(dt, play.session.world, heroPos, play.heroHealth);
    const yaw = Math.atan2(en.enemy.facing[0], en.enemy.facing[2]);
    play.enemyPoses.set(id, { position: [...en.enemy.position], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], scale: en.scale });
    if (r.damageApplied > 0) {
      log(`${en.name} hits the hero: ${play.heroHealth.value} HP left`, "warn");
      play.cueRouter?.handle({ type: "hit" });
    }
  }
  if (play.heroHealth.dead && !play.heroDefeated) {
    play.heroDefeated = true;
    play.cueRouter?.handle({ type: "death" });
    log("The hero is defeated. Enemies stop attacking.", "error");
  }
}

function playTick(now) {
  if (!isPlaying()) return;
  // rAF timestamps can precede the start time once; never pass a negative step on.
  const dt = Math.max(0, (now - play.last) / 1000);
  play.last = now;
  // Movement is relative to the camera. Keys give the axes; the engine turns them into a world direction.
  editorInputAdapter.pollGamepads();
  const [moveX, moveY] = editorInput.move();
  const forward = -moveY;
  const right = moveX;
  const jump = editorInput.justPressed("jump");
  try {
    play.session.step(dt, { direction: cameraRelativeDirection(forward, right, yaw), jump });
  } catch (err) {
    // A physics failure (a Jolt error collected by the world, a bad constraint at step time) stops
    // Play cleanly instead of throwing every frame. The collected errors stay readable in the
    // Tools panel's Physics section until the next Play.
    play.lastPhysicsError = { message: errText(err), at: new Date().toISOString() };
    log(`Physics failed during Play: ${errText(err)}`, "error");
    log("See Tools panel > Physics for the collected physics errors. Fix the scene and Play again.", "warn");
    stopPlay();
    return;
  }
  if (jump) play.cueRouter?.handle({ type: "jump" });
  editorInput.endTick();
  for (const a of play.anims.values()) a.update(dt);
  stepEnemies(dt);

  // Update and render particle effects
  if (play.session && typeof play.session.drawGpuParticles === "function") {
    // Use GPU particle rendering (transform feedback simulation)
    play.session.drawGpuParticles(renderer.gl, renderer.frameCamera.viewProjection);
  } else if (play.session && typeof play.session.renderParticles === "function") {
    // Fallback to CPU particle rendering
    play.session.renderParticles(renderer);
  }

  // Gameplay audio cues: footsteps while walking on the ground, and a landing
  // cue (impact scaled to the fall) when the character touches down.
  play.cueRouter?.tick(dt);
  const hero = play.session.characterEntityId;
  const heroPos = hero != null ? play.session.overrides.get(hero)?.position : null;
  const grounded = play.session.grounded;
  const moving = (forward !== 0 || right !== 0) && heroPos;
  if (moving && grounded) play.cueRouter?.handle({ type: "footstep", surface: "stone" });
  if (heroPos && grounded && !play.wasGrounded) {
    const impact = Math.min(1, Math.max(0, play.airborneY - heroPos[1]) * 0.6);
    play.cueRouter?.handle({ type: "land", impact });
  }
  play.wasGrounded = grounded;
  if (!grounded && heroPos) play.airborneY = heroPos[1];

  if (hero != null) centre = [...play.session.overrides.get(hero).position];
  state.worldDirty = true;
  requestRender();
  requestAnimationFrame(playTick);
}

// Read-only hook for the end-to-end test: current simulated positions, not the stored scene.
window.winterEditor = {
  mode: () => (isPlaying() ? "play" : "edit"),
  profiler: () => profiler.report(),
  clearProfiler: () => profiler.clear(),
  bodies: () => (isPlaying() ? play.session.world.bodyCount() : 0),
  wasmHeapBytes: () => (isPlaying() ? play.session.world.memoryStats().wasmHeapBytes : 0),
  skinnedDraws: () => state.skinnedDraws,
  enemies: () => (isPlaying() ? [...play.enemies].map(([id, en]) => ({
    entity: id, state: en.enemy.ai.state, x: en.enemy.position[0], z: en.enemy.position[2],
  })) : []),
  heroHealth: () => (isPlaying() && play.heroHealth ? play.heroHealth.value : null),
  animations: () => (isPlaying() ? [...play.anims].map(([id, a]) => ({
    entity: id, time: a.player.time, joints: a.jointCount,
    paletteSum: a.palette.reduce((acc, v) => acc + v, 0),
  })) : []),
  audio: () => ({ voices: play.voices.map((v) => ({ entity: v.entity, asset: v.asset })), contextState: play.audio?.context?.state ?? null }),
  scene: () => structuredClone(state.scene),
  playState: () => {
    const overrides = isPlaying() ? play.session.overrides : new Map();
    const named = {};
    if (isPlaying()) {
      for (const e of state.scene.entities) {
        if (e.body) named[e.name] = overrides.get(e.id)?.position ?? null;
      }
    }
    const charId = isPlaying() ? play.session.characterEntityId : null;
    const c = charId != null ? state.scene.entities.find((x) => x.id === charId) : null;
    return { bodies: named, character: c ? overrides.get(c.id)?.position ?? null : null, grounded: isPlaying() && play.session.grounded };
  },
  // Live physics diagnostics for the Tools panel: world counts, event queue, collected errors,
  // contact pairs seen this Play, the scene's constraints, and the physics step timing.
  physics: () => {
    if (!isPlaying()) return { playing: false, lastError: play.lastPhysicsError ?? null };
    const s = play.session;
    const world = s.world;
    const nameOf = (id) => state.scene.entities.find((e) => String(e.id) === String(id))?.name ?? `#${id}`;
    const contacts = [...play.contactCounts.entries()]
      .map(([k, count]) => {
        const [a, b] = k.split("|");
        return { a: nameOf(a), b: nameOf(b), count };
      })
      .sort((x, y) => y.count - x.count)
      .slice(0, 12);
    const rep = profiler.report();
    const stepSample = rep.samples["play_session_step"];
    return {
      playing: true,
      bodies: world ? world.bodyCount() : 0,
      constraints: world ? world.constraintCount() : 0,
      wasmHeapBytes: world ? world.memoryStats().wasmHeapBytes : 0,
      eventStats: world ? world.eventStats() : null,
      errors: world && typeof world.errors === "function" ? world.errors() : [],
      failed: s.failed === true,
      contacts,
      constraintList: listConstraints(state.scene),
      physicsStepMs: stepSample ? { average: stepSample.average, max: stepSample.max, count: stepSample.count } : null,
      grounded: s.grounded,
      lastError: play.lastPhysicsError ?? null,
    };
  },
};

// ---- project lifecycle -------------------------------------------------------------------------
function closeProject() {
  if (isPlaying()) stopPlay();
  for (const gpu of state.gpu.values()) gpu.dispose();
  state.gpu.clear();
  state.models.clear();
  state.failed.clear();
  state.loading.clear();
  textureCache.clear();
  imageTextures.clear();
  imageFailed.clear();
  state.root = null; state.manifest = null; state.scenePath = null; state.scene = null;
  state.selected = null; state.dirty = false; state.assets = []; state.worldDirty = true;
  resetHistory();
}

window.winterProjectRoot = () => (state.root || null);

function requireProject() {
  if (!state.scene) throw new Error("open or create a project first");
}

function confirmDiscard() {
  return !state.dirty || window.confirm("You have unsaved changes. Discard them?");
}

function isThreejsProject(manifest) {
  // A Three.js summer project has defaultScene "index.html" and engine "summer".
  return manifest.defaultScene === "index.html" && manifest.engineVersion === "summer";
}

async function openRoot(path) {
  if (!confirmDiscard()) return;
  const manifest = await invoke("project_open", { path });
  if (isThreejsProject(manifest)) {
    // Launch Vite preview for Three.js project.
    await openThreejsProject(path, manifest);
    return;
  }
  const scene = await invoke("scene_load", { path, scene: manifest.defaultScene });
  closeProject();
  state.root = path;
  state.manifest = manifest;
  state.scenePath = manifest.defaultScene;
  state.scene = scene;
  resetHistory();
  state.assets = await invoke("asset_list", { path });
  const missing = await invoke("scene_missing_assets", { path, scene: manifest.defaultScene });
  for (const m of missing) log(`Missing asset referenced by scene: ${m}`, "warn");
  for (const e of scene.entities) if (e.mesh && !missing.includes(e.mesh)) loadAsset(e.mesh);
  frameScene();
  $("hint").style.display = "none";
  refreshAll();
  log(`Opened "${manifest.name}" with ${scene.entities.length} entities`);
  invoke("recent_add", { path, name: manifest.name }).catch(() => {});
  window.dispatchEvent(new CustomEvent("winter:project", { detail: { root: path, scenePath: manifest.defaultScene } }));
}

// The Tools panel asks for a reload after it changes project files on disk.
window.addEventListener("winter:reload", () => {
  if (state.root) openRoot(state.root).catch((err) => log(`Reload failed: ${err}`, "error"));
});

async function openThreejsProject(root, manifest) {
  state.root = root;
  state.manifest = manifest;
  state.scenePath = manifest.defaultScene;
  // Start the project's local preview server, then open it in the system browser. The editor
  // window itself never navigates away: the preview belongs to the project, not to the editor.
  try {
    const url = await invoke("project_threejs_launch", { path: root });
    try {
      await openExternal(url);
      log(`Opened Three.js project "${manifest.name}" — preview at ${url} in the browser`);
    } catch {
      log(`Three.js project "${manifest.name}" is serving at ${url} — open that address in a browser`, "warn");
    }
  } catch (e) {
    log(`Failed to launch Three.js project: ${errText(e)}`, "error");
  }
  refreshAll();
}

async function createProject() {
  const path = $("projPath").value.trim();
  const name = $("projName").value.trim();
  if (!path) throw new Error("type the project folder first");
  if (!confirmDiscard()) return;
  const manifest = await invoke("project_create", { path, name });
  log(`Created project "${manifest.name}" in ${path}`);
  await openRoot(path);
}

async function saveScene() {
  requireProject();
  if (isPlaying()) throw new Error("stop Play before saving");
  await invoke("scene_save", { path: state.root, scene: state.scenePath, data: state.scene });
  state.dirty = false;
  log(`Saved ${state.scenePath}`);
  refreshAll();
}

async function importAsset() {
  requireProject();
  const source = $("importPath").value.trim();
  if (!source) throw new Error("type the path of a .glb file first");
  const rel = await invoke("asset_import", { path: state.root, source });
  state.assets = await invoke("asset_list", { path: state.root });
  const base = rel ? rel.split("/").pop().replace(/\.[^.]+$/, "") : "";
  const e = newEntity(base, null);
  const isImage = rel && /\.(png|jpe?g|webp)$/i.test(rel);
  if (rel && rel.toLowerCase().endsWith(".glb")) e.mesh = rel;
  else if (isImage) e.texture = rel;
  else if (rel) e.audio = { asset: rel, volume: 1, looped: true };
  state.scene.entities.push(e);
  state.selected = e.id;
  markDirty();
  log(`Imported ${rel} and placed it as "${e.name}"`);
  if (e.mesh) { await loadAsset(rel); frameScene(); }
  if (isImage) loadImage(rel);
}

// ---- scene editing -----------------------------------------------------------------------------
function newEntity(name, parent) {
  const s = state.scene;
  const id = s.nextId;
  s.nextId += 1;
  return { id, name, parent, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: null };
}

function addEntity(parent) {
  requireProject();
  const e = newEntity(`Entity ${state.scene.nextId}`, parent);
  state.scene.entities.push(e);
  state.selected = e.id;
  markDirty();
}

function deleteSelected() {
  requireProject();
  if (state.selected == null) return;
  const doomed = new Set([state.selected]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of state.scene.entities) {
      if (e.parent != null && doomed.has(e.parent) && !doomed.has(e.id)) { doomed.add(e.id); grew = true; }
    }
  }
  state.scene.entities = state.scene.entities.filter((e) => !doomed.has(e.id));
  // Constraints that pointed at a deleted entity (or sat on an entity without a body) would fail
  // scene validation; clear them now so a delete never leaves the scene unsavable.
  const pruned = pruneConstraints(state.scene, doomed);
  if (pruned.length) log(`Cleared ${pruned.length} constraint${pruned.length === 1 ? "" : "s"} that no longer had a target`);
  log(`Deleted ${doomed.size} entit${doomed.size === 1 ? "y" : "ies"}`);
  state.selected = null;
  markDirty();
}

function selectedEntity() {
  return state.scene?.entities.find((e) => e.id === state.selected) ?? null;
}

// ---- UI refresh --------------------------------------------------------------------------------
function refreshTree() {
  const tree = $("tree");
  tree.textContent = "";
  if (!state.scene) return;
  const kids = new Map();
  const ids = new Set(state.scene.entities.map((e) => e.id));
  for (const e of state.scene.entities) {
    const key = e.parent != null && ids.has(e.parent) ? e.parent : null;
    if (!kids.has(key)) kids.set(key, []);
    kids.get(key).push(e);
  }
  const visit = (parent, depth) => {
    for (const e of kids.get(parent) ?? []) {
      const li = document.createElement("li");
      li.textContent = "\u00a0\u00a0".repeat(depth) + e.name;
      if (e.id === state.selected) li.classList.add("sel");
      if (e.mesh && state.failed.has(e.mesh)) li.classList.add("missing");
      li.addEventListener("click", () => { if (!isPlaying()) { state.selected = e.id; refreshAll(); } });
      tree.appendChild(li);
      visit(e.id, depth + 1);
    }
  };
  visit(null, 0);
}

const isModel = (p) => p.toLowerCase().endsWith(".glb");
const isSound = (p) => /\.(wav|ogg|mp3)$/i.test(p);
const isOzz = (p) => p.toLowerCase().endsWith(".ozz");

function refreshMeshOptions(e) {
  const sel = $("fMesh");
  sel.textContent = "";
  sel.appendChild(new Option("(none)", ""));
  for (const a of state.assets.filter(isModel)) sel.appendChild(new Option(a, a));
  if (e?.mesh && !state.assets.includes(e.mesh)) sel.appendChild(new Option(`${e.mesh} (missing)`, e.mesh));
  sel.value = e?.mesh ?? "";
}

function refreshAudioOptions(e) {
  const sel = $("aAsset");
  sel.textContent = "";
  sel.appendChild(new Option("(none)", ""));
  for (const a of state.assets.filter(isSound)) sel.appendChild(new Option(a, a));
  if (e?.audio && !state.assets.includes(e.audio.asset)) sel.appendChild(new Option(`${e.audio.asset} (missing)`, e.audio.asset));
  sel.value = e?.audio?.asset ?? "";
}

function refreshAnimationOptions(e) {
  const skel = $("anSkel"), clip = $("anClip");
  for (const s of [skel, clip]) { s.textContent = ""; s.appendChild(new Option("(none)", "")); }
  for (const a of state.assets.filter(isOzz)) {
    skel.appendChild(new Option(a, a));
    clip.appendChild(new Option(a, a));
  }
  const anim = e?.animation;
  skel.value = anim?.skeleton ?? "";
  clip.value = anim?.clip ?? "";
}

function refreshEnemyOptions(e) {
  const en = e?.enemy ?? {};
  const fill = (id, v) => { $(id).value = v == null ? "" : v; };
  fill("enS", en.speed); fill("enD", en.detectRange); fill("enL", en.loseRange);
  fill("enA", en.attackRange); fill("enC", en.attackCooldown); fill("enDmg", en.damage);
  fill("enR", en.patrolRadius);
  $("enOn").checked = !!en.speed;
}

// ---- constraint authoring ---------------------------------------------------------------------------
// The inspector writes the scene schema the backend validates (constraints.js): a hinge joins the
// entity's body to another body at a world-space anchor and axis; a distance constraint holds two
// anchors between limits. Hinge limits are shown in degrees and stored as radians.
const CONSTRAINT_FIELDS = ["kAx", "kAy", "kAz", "kXx", "kXy", "kXz", "kLimMin", "kLimMax", "kAnx", "kAny", "kAnz", "kBx", "kBy", "kBz", "kMinD", "kMaxD"];
// Label and row of every constraint sub-field, toggled by kind below.
const CONSTRAINT_ROWS = {
  kAnchorLabel: "hinge", kAnchorRow: "hinge",
  kAxisLabel: "hinge", kAxisRow: "hinge",
  kLimLabel: "hinge", kLimRow: "hinge",
  kAnchorALabel: "distance", kAnchorARow: "distance",
  kAnchorBLabel: "distance", kAnchorBRow: "distance",
  kDistLabel: "distance", kDistRow: "distance",
};

function refreshConstraintUI(e) {
  const canJoin = !!e && !isPlaying() && !!e.body;
  const c = e ? e.constraint : null;
  $("kOn").disabled = !canJoin;
  $("kOn").checked = !!c;
  const show = !!c;
  $("kKind").disabled = !show;
  $("kTarget").disabled = !show;
  $("kRemove").disabled = !show;
  $("kKind").value = c ? c.kind : "hinge";
  const sel = $("kTarget");
  sel.textContent = "";
  if (c) {
    const targets = constraintTargets(state.scene, e);
    for (const t of targets) sel.appendChild(new Option(`${t.name} (#${t.id})`, String(t.id)));
    if (!targets.some((t) => String(t.id) === String(c.target))) sel.appendChild(new Option(`missing (#${c.target})`, String(c.target)));
    sel.value = String(c.target);
  }
  const hinge = show && c.kind === "hinge";
  const dist = show && c.kind === "distance";
  for (const [id, kind] of Object.entries(CONSTRAINT_ROWS)) {
    $(id).style.display = (kind === "hinge" && hinge) || (kind === "distance" && dist) ? "" : "none";
  }
  const fill = (id, v) => { $(id).value = v == null ? "" : v; };
  for (const id of CONSTRAINT_FIELDS) fill(id, "");
  if (hinge) {
    fill("kAx", c.anchor?.[0]); fill("kAy", c.anchor?.[1]); fill("kAz", c.anchor?.[2]);
    fill("kXx", c.axis?.[0]); fill("kXy", c.axis?.[1]); fill("kXz", c.axis?.[2]);
    const deg = radiansToDegrees(c.limits);
    fill("kLimMin", deg.min); fill("kLimMax", deg.max);
  } else if (dist) {
    fill("kAnx", c.anchorA?.[0]); fill("kAny", c.anchorA?.[1]); fill("kAnz", c.anchorA?.[2]);
    fill("kBx", c.anchorB?.[0]); fill("kBy", c.anchorB?.[1]); fill("kBz", c.anchorB?.[2]);
    fill("kMinD", c.minDistance ?? ""); fill("kMaxD", c.maxDistance ?? "");
  }
}

$("kOn").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e) return;
  if ($("kOn").checked) {
    if (!e.body) {
      $("kOn").checked = false;
      log("A constraint needs a body on the same entity", "warn");
      return;
    }
    const built = defaultConstraint(state.scene, e, $("kKind").value || "hinge");
    if (!built.ok) {
      $("kOn").checked = false;
      log(built.error, "warn");
      return;
    }
    e.constraint = built.constraint;
    log(`Constraint added: ${built.constraint.kind} joining "${e.name}" to entity ${built.constraint.target}`);
  } else {
    e.constraint = null;
    log("Constraint removed");
  }
  markDirty();
});

$("kKind").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e?.constraint) return;
  const built = defaultConstraint(state.scene, e, $("kKind").value, e.constraint.target);
  if (!built.ok) {
    log(built.error, "warn");
    refreshInspector();
    return;
  }
  e.constraint = built.constraint;
  markDirty();
});

$("kTarget").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e?.constraint) return;
  const t = Number($("kTarget").value);
  if (!Number.isInteger(t)) { refreshInspector(); return; }
  e.constraint.target = t;
  // The far anchor follows the new target's body centre; the near anchor stays on this entity.
  const target = state.scene.entities.find((x) => x.id === t);
  if (target && e.constraint.kind === "distance") e.constraint.anchorB = [...target.transform.position];
  const check = validateConstraint(state.scene, e);
  if (!check.ok) {
    log(check.error, "warn");
    refreshInspector();
    return;
  }
  markDirty();
});

$("kRemove").addEventListener("click", () => {
  const e = selectedEntity();
  if (!e?.constraint) return;
  e.constraint = null;
  log("Constraint removed");
  markDirty();
});

// One shared reader for the constraint number fields: finite numbers only, applied through a
// validator that mutates nothing until the whole edit is known to be good.
function bindConstraintNumber(ids, apply) {
  for (const id of ids) {
    $(id).addEventListener("change", () => {
      const e = selectedEntity();
      if (!e?.constraint) { refreshInspector(); return; }
      const values = ids.map((i) => $(i).value);
      const nums = values.map((v) => (v.trim() === "" ? null : Number(v)));
      if (nums.some((v) => v !== null && !Number.isFinite(v))) {
        refreshInspector();
        log("Enter finite numbers", "warn");
        return;
      }
      try {
        apply(e.constraint, nums);
      } catch (err) {
        refreshInspector();
        log(errText(err), "warn");
        return;
      }
      const check = validateConstraint(state.scene, e);
      if (!check.ok) {
        refreshInspector();
        log(check.error, "warn");
        return;
      }
      markDirty();
    });
  }
}

// Empty slots keep the stored value; the shared validator runs after every edit.
bindConstraintNumber(["kAx", "kAy", "kAz"], (c, [x, y, z]) => {
  const cur = Array.isArray(c.anchor) ? c.anchor : [0, 0, 0];
  c.anchor = [x ?? cur[0], y ?? cur[1], z ?? cur[2]];
});
bindConstraintNumber(["kXx", "kXy", "kXz"], (c, [x, y, z]) => {
  const cur = Array.isArray(c.axis) ? c.axis : [0, 1, 0];
  const axis = [x ?? cur[0], y ?? cur[1], z ?? cur[2]];
  if (Math.hypot(axis[0], axis[1], axis[2]) <= 1e-9) throw new Error("hinge axis must not be the zero vector");
  c.axis = axis;
});
bindConstraintNumber(["kLimMin", "kLimMax"], (c, [lo, hi]) => {
  const limits = degreesToRadians(lo, hi);
  if (limits === undefined) delete c.limits;
  else c.limits = limits;
});
bindConstraintNumber(["kAnx", "kAny", "kAnz"], (c, [x, y, z]) => {
  const cur = Array.isArray(c.anchorA) ? c.anchorA : [0, 0, 0];
  c.anchorA = [x ?? cur[0], y ?? cur[1], z ?? cur[2]];
});
bindConstraintNumber(["kBx", "kBy", "kBz"], (c, [x, y, z]) => {
  const cur = Array.isArray(c.anchorB) ? c.anchorB : [0, 0, 0];
  c.anchorB = [x ?? cur[0], y ?? cur[1], z ?? cur[2]];
});
bindConstraintNumber(["kMinD", "kMaxD"], (c, [min, max]) => {
  if (min !== null && min < 0) throw new Error("minDistance must be 0 or more");
  if (max !== null && min !== null && max < min) throw new Error("maxDistance must be >= minDistance");
  if (min === null) delete c.minDistance; else c.minDistance = min;
  if (max === null) delete c.maxDistance; else c.maxDistance = max;
});

const SHAPE_FIELDS = {
  box: { label: "Half size", n: 3 },
  sphere: { label: "Radius", n: 1 },
  capsule: { label: "Radius, half h", n: 2 },
};
const DEFAULT_BODY = { box: { halfExtents: [0.5, 0.5, 0.5] }, sphere: { radius: 0.5 }, capsule: { radius: 0.4, halfHeight: 0.9 } };
const DEFAULT_CHARACTER = { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 };

function bodyValues(b) {
  if (b.shape === "box") return b.halfExtents;
  if (b.shape === "sphere") return [b.radius];
  return [b.radius, b.halfHeight];
}

function refreshInspector() {
  const e = selectedEntity();
  const on = !!e && !isPlaying();
  const editable = ["fName", "px", "py", "pz", "sx", "sy", "sz", "fMesh", "btnResetRot", "bMotion", "bShape", "b1", "b2", "b3", "cOn", "cR", "cH", "cS", "cJ", "aAsset", "aVol", "aLoop", "anSkel", "anClip", "enOn", "enS", "enD", "enL", "enA", "enC", "enDmg", "enR",
    "kOn", "kKind", "kTarget", "kAx", "kAy", "kAz", "kXx", "kXy", "kXz", "kLimMin", "kLimMax", "kAnx", "kAny", "kAnz", "kBx", "kBy", "kBz", "kMinD", "kMaxD", "kRemove"];
  for (const id of editable) $(id).disabled = !on;
  $("btnAddChild").disabled = !on;
  $("btnDelete").disabled = !on;
  $("btnAdd").disabled = !state.scene || isPlaying();
  $("btnSave").disabled = !state.scene || isPlaying();
  $("btnImport").disabled = !state.scene || isPlaying();
  $("btnPlay").disabled = !state.scene || isPlaying();
  $("btnStop").disabled = !isPlaying();
  if (!on) {
    for (const id of ["fName", "px", "py", "pz", "sx", "sy", "sz", "b1", "b2", "b3", "cR", "cH", "cS", "cJ"]) $(id).value = "";
    $("bMotion").value = ""; $("bShape").value = "box"; $("cOn").checked = false;
    $("aVol").value = ""; $("aLoop").checked = false; $("aAsset").textContent = "";
    $("anSkel").value = ""; $("anClip").value = "";
    $("enOn").checked = false; ["enS","enD","enL","enA","enC","enDmg","enR"].forEach((id) => { $(id).value = ""; });
    $("kOn").checked = false; $("kKind").value = "hinge"; $("kTarget").textContent = "";
    ["kAx","kAy","kAz","kXx","kXy","kXz","kLimMin","kLimMax","kAnx","kAny","kAnz","kBx","kBy","kBz","kMinD","kMaxD"].forEach((id) => { $(id).value = ""; });
    for (const id of Object.keys(CONSTRAINT_ROWS)) $(id).style.display = "none";
    $("fParent").textContent = "none";
    $("fRot").textContent = "";
    $("fMesh").textContent = "";
    $("fNote").textContent = isPlaying() ? "Playing. Stop to edit the scene." : state.scene ? "Select an entity in the hierarchy." : "";
    $("bLabel").textContent = "Half size";
    return;
  }
  $("fName").value = e.name;
  const parent = state.scene.entities.find((p) => p.id === e.parent);
  $("fParent").textContent = parent ? parent.name : "none";
  [$("px").value, $("py").value, $("pz").value] = e.transform.position;
  [$("sx").value, $("sy").value, $("sz").value] = e.transform.scale;
  $("fRot").textContent = e.transform.rotation.map((v) => v.toFixed(3)).join(", ") + " (x, y, z, w)";
  refreshMeshOptions(e);
  refreshAudioOptions(e);
  $("aVol").value = e.audio ? e.audio.volume : "";
  $("aLoop").checked = !!e.audio?.looped;
  refreshAnimationOptions(e);
  refreshEnemyOptions(e);
  refreshConstraintUI(e);

  $("bMotion").value = e.body ? e.body.motion : "";
  const shape = e.body ? e.body.shape : "box";
  $("bShape").value = shape;
  $("bLabel").textContent = SHAPE_FIELDS[shape].label;
  const vals = e.body ? bodyValues(e.body) : [];
  ["b1", "b2", "b3"].forEach((id, i) => { $(id).style.display = i < SHAPE_FIELDS[shape].n ? "" : "none"; $(id).value = vals[i] ?? ""; });
  $("cOn").checked = !!e.character;
  const c = e.character ?? DEFAULT_CHARACTER;
  $("cR").value = c.radius; $("cH").value = c.halfHeight; $("cS").value = c.moveSpeed; $("cJ").value = c.jumpSpeed;

  $("fNote").textContent = [
    e.mesh ? "" : "No mesh: invisible in the viewport.",
    e.parent != null && (e.body || e.character) ? "Physics entities must be at the root of the hierarchy." : "",
  ].filter(Boolean).join(" ");
}

function refreshAll() {
  requestRender();
  refreshTree();
  refreshInspector();
  refreshStatus();
  // Undo / Redo button enabled state follows the command history.
  $("btnUndo").disabled = isPlaying() || !history.canUndo;
  $("btnRedo").disabled = isPlaying() || !history.canRedo;
}

// Number fields: accept only finite numbers, otherwise restore the stored value.
function bindNumber(id, apply) {
  $(id).addEventListener("change", () => {
    const e = selectedEntity();
    const v = Number($(id).value);
    if (!e || $(id).value.trim() === "" || !Number.isFinite(v)) { refreshInspector(); log("Enter a finite number", "warn"); return; }
    try { apply(e, v); } catch (err) { refreshInspector(); log(errText(err), "warn"); return; }
    markDirty();
  });
}
bindNumber("px", (e, v) => { e.transform.position[0] = v; });
bindNumber("py", (e, v) => { e.transform.position[1] = v; });
bindNumber("pz", (e, v) => { e.transform.position[2] = v; });
bindNumber("sx", (e, v) => { e.transform.scale[0] = v; });
bindNumber("sy", (e, v) => { e.transform.scale[1] = v; });
bindNumber("sz", (e, v) => { e.transform.scale[2] = v; });

const positive = (v, what) => { if (!(v > 0)) throw new Error(`${what} must be greater than 0`); return v; };
const nonNegative = (v, what) => { if (!(v >= 0)) throw new Error(`${what} must be 0 or more`); return v; };

function bindBodyNumber(id, apply) {
  $(id).addEventListener("change", () => {
    const e = selectedEntity();
    const v = Number($(id).value);
    if (!e?.body || $(id).value.trim() === "" || !Number.isFinite(v)) { refreshInspector(); log("Enter a finite number", "warn"); return; }
    try { apply(e.body, v); } catch (err) { refreshInspector(); log(errText(err), "warn"); return; }
    markDirty();
  });
}
bindBodyNumber("b1", (b, v) => {
  if (b.shape === "box") b.halfExtents[0] = positive(v, "half size x");
  else b.radius = positive(v, "radius");
});
bindBodyNumber("b2", (b, v) => {
  if (b.shape === "box") b.halfExtents[1] = positive(v, "half size y");
  else b.halfHeight = nonNegative(v, "half height");
});
bindBodyNumber("b3", (b, v) => { b.halfExtents[2] = positive(v, "half size z"); });

$("bMotion").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e) return;
  const motion = $("bMotion").value;
  if (!motion) {
    e.body = null;
    // A constraint needs a body on both sides; removing this body removes the constraint.
    if (e.constraint) {
      e.constraint = null;
      log("Constraint removed with the body");
    }
  } else {
    e.character = null;
    e.body = e.body ?? { motion, shape: "box", ...structuredClone(DEFAULT_BODY.box) };
    e.body.motion = motion;
  }
  markDirty();
});

$("bShape").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e?.body) { refreshInspector(); return; }
  const shape = $("bShape").value;
  e.body = { motion: e.body.motion, shape, ...structuredClone(DEFAULT_BODY[shape]) };
  markDirty();
});

$("cOn").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e) return;
  if ($("cOn").checked) {
    e.body = null;
    // A character replaces the body; the constraint (if any) goes with it.
    if (e.constraint) {
      e.constraint = null;
      log("Constraint removed: a character replaces the body");
    }
    e.character = structuredClone(DEFAULT_CHARACTER);
  } else e.character = null;
  markDirty();
});

function bindCharacter(id, apply) {
  $(id).addEventListener("change", () => {
    const e = selectedEntity();
    const v = Number($(id).value);
    if (!e?.character || $(id).value.trim() === "" || !Number.isFinite(v)) { refreshInspector(); log("Enter a finite number", "warn"); return; }
    try { apply(e.character, v); } catch (err) { refreshInspector(); log(errText(err), "warn"); return; }
    markDirty();
  });
}
bindCharacter("cR", (c, v) => { c.radius = positive(v, "character radius"); });
bindCharacter("cH", (c, v) => { c.halfHeight = nonNegative(v, "character half height"); });
bindCharacter("cS", (c, v) => { c.moveSpeed = positive(v, "move speed"); });
bindCharacter("cJ", (c, v) => { c.jumpSpeed = positive(v, "jump speed"); });

$("fName").addEventListener("change", () => {
  const e = selectedEntity();
  const name = $("fName").value.trim();
  if (!e) return;
  if (!name || name.length > 128) { refreshInspector(); log("Name must be 1 to 128 characters", "warn"); return; }
  e.name = name;
  markDirty();
});

$("aAsset").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e) return;
  const asset = $("aAsset").value;
  e.audio = asset ? { asset, volume: e.audio?.volume ?? 1, looped: e.audio?.looped ?? false } : null;
  markDirty();
});

$("aVol").addEventListener("change", () => {
  const e = selectedEntity();
  const v = Number($("aVol").value);
  if (!e?.audio || $("aVol").value.trim() === "" || !(v >= 0 && v <= 1)) { refreshInspector(); log("Volume must be between 0 and 1", "warn"); return; }
  e.audio.volume = v;
  markDirty();
});

$("aLoop").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e?.audio) { refreshInspector(); return; }
  e.audio.looped = $("aLoop").checked;
  markDirty();
});

$("fMesh").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e) return;
  const value = $("fMesh").value;
  if (!value) {
    // Clearing the mesh removes the field. An animation needs a mesh on the same entity, so it goes
    // with it rather than being left pointing at a mesh that no longer exists.
    if (commitEdit("clear mesh", SC.removeComponent(state.scene, e.id, "mesh")) && e.animation) {
      commitEdit("clear animation with mesh", SC.removeComponent(state.scene, e.id, "animation"));
      refreshInspector();
    }
    return;
  }
  if (commitEdit("set mesh", SC.setMesh(state.scene, e.id, value))) loadAsset(value);
});

// An animation needs BOTH a skeleton and a clip: project.cjs validateAnimation refuses either one
// missing, so a half-picked animation is never committed and the dropdowns stay where they were.
// Clearing both removes the component instead of writing null into a field the backend validates.
function applyAnimation() {
  const e = selectedEntity();
  if (!e) return;
  const skel = $("anSkel").value || null;
  const clip = $("anClip").value || null;
  if (!skel && !clip) {
    commitEdit("clear animation", SC.removeComponent(state.scene, e.id, "animation"));
    return;
  }
  if (!skel || !clip) {
    refreshInspector();
    log("An animation needs both a skeleton and a clip", "warn");
    return;
  }
  commitEdit("set animation", SC.setAnimation(state.scene, e.id, { skeleton: skel, clip }));
}

$("anSkel").addEventListener("change", applyAnimation);
$("anClip").addEventListener("change", applyAnimation);

const DEFAULT_ENEMY = { speed: 3, detectRange: 12, loseRange: 18, attackRange: 1.8, attackCooldown: 1.5, damage: 20, patrolRadius: 0 };

$("enOn").addEventListener("change", () => {
  const e = selectedEntity();
  if (!e) return;
  if ($("enOn").checked) e.enemy = structuredClone(DEFAULT_ENEMY);
  else e.enemy = null;
  markDirty();
});

function bindEnemyNumber(id, key) {
  $(id).addEventListener("change", () => {
    const e = selectedEntity();
    const v = Number($(id).value);
    if (!e?.enemy || $(id).value.trim() === "" || !Number.isFinite(v)) { refreshInspector(); log("Enter a finite number", "warn"); return; }
    e.enemy[key] = v;
    markDirty();
  });
}
bindEnemyNumber("enS", "speed");
bindEnemyNumber("enD", "detectRange");
bindEnemyNumber("enL", "loseRange");
bindEnemyNumber("enA", "attackRange");
bindEnemyNumber("enC", "attackCooldown");
bindEnemyNumber("enDmg", "damage");
bindEnemyNumber("enR", "patrolRadius");

$("btnResetRot").addEventListener("click", () => {
  const e = selectedEntity();
  if (!e) return;
  e.transform.rotation = [0, 0, 0, 1];
  markDirty();
});

// ---- toolbar and keys --------------------------------------------------------------------------
function run(fn) {
  return async () => {
    try { await fn(); } catch (e) { log(errText(e), "error"); }
    refreshAll();
  };
}
$("btnNew").addEventListener("click", run(createProject));
$("btnOpen").addEventListener("click", async () => {
  const folder = await showOpenFolderDialog();
  if (!folder) return;
  $("projPath").value = folder.trim();
  openRoot($("projPath").value.trim());
});

// Drag-and-drop of a project folder (or a dropped winter.project.json / summer.json, which names
// the folder). The OS path comes from the shell bridge: Electron removed File.path, so the dropped
// File is resolved through webUtils.getPathForFile in the preload instead.
function handleDragOver(e) { e.preventDefault(); }
function droppedProjectPath(e) {
  const files = e.dataTransfer && e.dataTransfer.files;
  if (!files || files.length === 0) return null;
  const file = files[0];
  let p = getPathForFile(file);
  if (!p) {
    log("Drag-and-drop needs a desktop shell that reports file paths", "warn");
    return null;
  }
  // A dropped manifest stands for its folder.
  const base = p.split(/[\\/]/).pop();
  if (base === "winter.project.json" || base === "summer.json") p = p.slice(0, p.length - base.length - 1);
  return p;
}
function applyDroppedPath(e) {
  e.preventDefault();
  const p = droppedProjectPath(e);
  if (!p) return;
  $("projPath").value = p;
  $("projPath").dispatchEvent(new Event("input", { bubbles: true }));
  log(`Dropped ${p}. Press Open project (or Ctrl+O) to open it.`);
}
$("projPath").addEventListener("dragenter", handleDragOver);
$("projPath").addEventListener("dragover", handleDragOver);
$("projPath").addEventListener("dragleave", handleDragOver);
$("projPath").addEventListener("drop", applyDroppedPath);
// Whole-window drop, so a folder can be dropped anywhere on the editor.
window.addEventListener("dragenter", (e) => e.preventDefault());
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", applyDroppedPath);
$("btnImport").addEventListener("click", run(importAsset));
$("btnSave").addEventListener("click", run(saveScene));
$("btnAdd").addEventListener("click", run(() => addEntity(null)));
$("btnAddChild").addEventListener("click", run(() => addEntity(state.selected)));
$("btnDelete").addEventListener("click", run(deleteSelected));
$("btnPlay").addEventListener("click", run(startPlay));
$("btnStop").addEventListener("click", run(async () => stopPlay()));
$("btnDebugger").addEventListener("click", () => { showDebugger(); });
$("btnAnimationIK").addEventListener("click", () => { showAnimationIK(); hideAnimationIK(); });
$("btnAIGen").addEventListener("click", () => { showAIGeneration(); hideAIGeneration(); });

// Debugger control buttons
$("btnPause").addEventListener("click", () => pause());
$("btnResume").addEventListener("click", () => resume());
$("btnStepOver").addEventListener("click", () => stepOver());
$("btnStepInto").addEventListener("click", () => stepInto());
$("btnStepOut").addEventListener("click", () => stepOut());
$("btnAddBreakpoint").addEventListener("click", () => {
  const input = $("dbgBreakpoint");
  const [file, line] = input.value.trim().split(":");
  if (file && line) {
    setBreakpoint(file, parseInt(line, 10));
    input.value = "";
  }
});

// ---- AI Generation panel (core Winter Engine feature: text-to-3D, texture, game-from-story) ----
function showAIGeneration() {
  const panel = $("aiGeneration");
  const aiPanel = $("aiAssistant");
  const dbgPanel = $("debugger");
  const animPanel = $("animationIK");
  if (panel) panel.style.display = "flex";
  if (aiPanel) aiPanel.style.display = "none";
  if (dbgPanel) dbgPanel.style.display = "none";
  if (animPanel) animPanel.style.display = "none";
  aiGenCheckStatus();
}

function hideAIGeneration() {
  const panel = $("aiGeneration");
  if (panel) panel.style.display = "none";
}

function aiGenLog(msg) {
  const log = $("aiGenOutputLog");
  if (!log) return;
  const line = document.createElement("div");
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  line.style.marginBottom = "4px";
  line.style.fontSize = "11px";
  line.style.color = "#ddd";
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;
}

async function aiGenCheckStatus() {
  const btn = $("btnAIGenStatus");
  if (!btn) return;
  btn.textContent = "Service: checking…";
  try {
    const res = await fetch("http://127.0.0.1:8765/dependencies");
    const data = await res.json();
    btn.textContent = `Service: ${data.ok ? "online" : "offline"} (${data.mode}, Hunyuan3D: ${data.hunyuan3d_available ? "yes" : "no"})`;
    btn.style.color = data.ok ? "#4f8cd9" : "#e0686b";
    aiGenLog(`Dependencies: mode=${data.mode}, hunyuan3d=${data.hunyuan3d_available}, root=${data.project_root}`);
  } catch {
    btn.textContent = "Service: offline (start services/ai-generation/worker.py)";
    btn.style.color = "#e0686b";
  }
}

async function aiGenCall(command, body) {
  aiGenLog(`Calling ${command}…`);
  try {
    const res = await invoke(command, body);
    const result = typeof res === "string" ? JSON.parse(res) : res;
    if (result.ok) {
      aiGenLog(`OK: ${JSON.stringify(result).slice(0, 200)}`);
      window.dispatchEvent(new Event("winter:reload"));
    } else {
      aiGenLog(`Failed: ${result.error}`);
    }
  } catch (err) {
    aiGenLog(`Error: ${err.message}`);
  }
}

$("btnCloseAIGen").addEventListener("click", () => { $("aiGeneration").style.display = "none"; });
$("btnAIGenStatus").addEventListener("click", aiGenCheckStatus);
$("btnGen3D").addEventListener("click", async () => {
  const prompt = $("aiGenPrompt").value.trim();
  const output = $("aiGenOutput").value.trim();
  if (!prompt) { aiGenLog("Enter a prompt first"); return; }
  await aiGenCall("ai_generate_shape", { prompt, output_path: output });
});
$("btnGenTexture").addEventListener("click", async () => {
  const prompt = $("aiGenPrompt").value.trim();
  const model = $("aiGenModel").value.trim(); // real model file path, optional
  const output = $("aiGenOutput").value.trim();
  if (!prompt) { aiGenLog("Enter a prompt first"); return; }
  await aiGenCall("ai_generate_texture", { prompt, model_path: model, output_path: output });
});
$("btnGenGame").addEventListener("click", async () => {
  const story = $("aiGenPrompt").value.trim();
  const output = $("aiGenOutput").value.trim();
  if (!story) { aiGenLog("Enter a story description first"); return; }
  await aiGenCall("ai_generate_game", { story, output_dir: output || "projects/generated" });
});

const typing = () => ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);

window.addEventListener("keydown", (ev) => {
  const k = ev.key.toLowerCase();
  if (isPlaying()) {
    if (k === "escape") { ev.preventDefault(); run(async () => stopPlay())(); return; }
    if (typing()) return;
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && k === "s") {
    ev.preventDefault();
    run(saveScene)();
  } else if ((ev.ctrlKey || ev.metaKey) && !typing() && (k === "z" || k === "y")) {
    ev.preventDefault();
    const redo = k === "y" || ev.shiftKey;
    stepHistory(redo ? "redo" : "undo");
  } else if (!typing() && (ev.key === "Delete" || ev.key === "Backspace") && state.selected != null) {
    ev.preventDefault();
    run(deleteSelected)();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && k === "d") {
    ev.preventDefault();
    showDebugger();
    hideDebugger();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && k === "a") {
    ev.preventDefault();
    showAnimationIK();
    hideAnimationIK();
  } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && k === "g") {
    ev.preventDefault();
    showAIGeneration();
    hideAIGeneration();
  }
});
window.addEventListener("keyup", (ev) => { play.keys.delete(ev.key.toLowerCase()); });
window.addEventListener("blur", () => { play.keys.clear(); editorInput.keys.clear(); editorInput.buttons.clear(); });
window.addEventListener("resize", requestRender);
window.addEventListener("error", (ev) => log(`Unexpected error: ${ev.message}`, "error"));
window.addEventListener("unhandledrejection", (ev) => log(`Unexpected error: ${errText(ev.reason)}`, "error"));

// Undo / Redo buttons. Ctrl+Z / Ctrl+Y also work; the buttons make the
// workflow visible and discoverable without a keyboard.
$("btnUndo").addEventListener("click", run(async () => stepHistory("undo")));
$("btnRedo").addEventListener("click", run(async () => stepHistory("redo")));

// ============================================================
// AI Assistant — secure, provider-independent, tool-calling
// ============================================================

const aiState = {
  provider: "openai-compatible",
  model: "",
  baseUrl: "",
  keyCredential: "",
  connected: false,
  messages: [],        // [{role, content, time}] — actual model conversation history
  uiMessages: [],      // [{id, role, content, time, temp}] — UI display state (separate from model)
  isThinking: false,
  abortCtrl: null,
  pendingToolCall: null, // {tool, arguments, permission} awaiting approval
  routerSessionId: null, // session id for multi-step tool execution
  toolResults: [],     // [{tool, result, error, time}]
  contextEnabled: true,
};

function aiConnIndicator() {
  const cb = $("aiConnected");
  const text = $("aiConnText");
  const keyStatus = $("aiKeyStatus");
  if (!cb || !text) return;
  cb.checked = aiState.connected;
  text.textContent = aiState.connected ? "Connected" : "Not connected";
  text.style.color = aiState.connected ? "#4f8cd9" : "#e0686b";
  if (keyStatus) {
    keyStatus.textContent = aiState.keyCredential ? "Key stored" : "No key";
    keyStatus.style.color = aiState.keyCredential ? "#4f8cd9" : "#e0686b";
  }
}

// Escape text for safe DOM insertion (no innerHTML for user-provided content).
function esc(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function aiAddUIMessage(role, content, temp = false) {
  const id = `ai-msg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const div = document.createElement("div");
  div.id = id;
  div.style.marginBottom = "8px";
  div.style.padding = "6px";
  div.style.borderRadius = "4px";
  div.style.background = role === "user" ? "#2c3443" : "#1a2028";
  div.style.border = `1px solid ${role === "user" ? "var(--accent)" : "var(--line)"}`;
  const safe = esc(content);
  div.innerHTML = `
    <div style="font-size:11px;color:var(--muted);margin-bottom:2px;">${role === "user" ? "You" : "AI"} • ${new Date().toLocaleTimeString()}</div>
    <div style="font-size:13px;white-space:pre-wrap;">${safe}</div>
  `;
  const msgs = $("aiMessages");
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  aiState.uiMessages.push({ id, role, content, time: Date.now(), temp });
  return id;
}

function aiRemoveUIMessage(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
  aiState.uiMessages = aiState.uiMessages.filter((m) => m.id !== id);
}

function aiAppendModelMessage(role, content) {
  // Append to the actual model conversation history (never a placeholder).
  aiState.messages.push({ role, content, time: Date.now() });
  // Keep history within a reasonable limit.
  const maxHistory = 20;
  if (aiState.messages.length > maxHistory) {
    aiState.messages = aiState.messages.slice(-maxHistory);
  }
}

async function aiSaveConfig() {
  const provider = $("aiProvider").value;
  const model = $("aiModel").value.trim();
  const baseUrl = $("aiBaseUrl").value.trim();
  const keyInput = $("aiApiKey");
  const key = keyInput ? keyInput.value.trim() : "";

  if (!model) { log("Enter a model name first", "warn"); return; }

  let keyCredential = aiState.keyCredential;
  if (key && key !== "••••••••") {
    // New or changed key: store securely in the backend.
    try {
      keyCredential = await invoke("ai_save_api_key", { provider, key });
      keyInput.value = "••••••••"; // mask in UI
    } catch (err) {
      log(`Failed to store API key: ${errText(err)}`, "error");
      return;
    }
  }

  aiState.provider = provider;
  aiState.model = model;
  aiState.baseUrl = baseUrl;
  aiState.keyCredential = keyCredential;

  try {
    await invoke("ai_save_settings", {
      provider,
      model_id: model,
      key_credential_name: keyCredential,
      base_url: baseUrl,
      headers: {},
    });
    aiConnIndicator();
    log("AI configuration saved");
  } catch (err) {
    log(`Failed to save AI settings: ${errText(err)}`, "error");
  }
}

async function aiTestConnection() {
  if (!aiState.model) { log("Enter a model name first", "warn"); return; }
  try {
    const result = await invoke("ai_test_connection", {});
    aiState.connected = true;
    aiConnIndicator();
    log(`AI connected: ${result}`);
  } catch (err) {
    aiState.connected = false;
    aiConnIndicator();
    log(`AI connection failed: ${errText(err)}`, "error");
  }
}

async function aiSendMessage() {
  if (aiState.isThinking) return;
  const input = $("aiInput");
  const message = input.value.trim();
  if (!message) return;
  if (!aiState.connected) { log("AI provider not connected — configure and test first", "warn"); return; }

  input.value = "";
  aiState.isThinking = true;

  // Classify intent and select tools (intelligent routing).
  let intentResult = null;
  let selectedTools = null;
  try {
    intentResult = await invoke("ai_classify_intent", { message });
    const parsedIntent = JSON.parse(intentResult);
    if (parsedIntent.intent !== "unknown") {
      const sel = await invoke("ai_select_tools", { message, context: {} });
      selectedTools = JSON.parse(sel);
    }
  } catch (err) {
    // Intent classification is optional — continue without it.
  }

  // Append user message to model history exactly once (no placeholder).
  aiAppendModelMessage("user", message);
  aiAddUIMessage("user", message);

  // Build compact context (low-token) — only relevant project metadata.
  let context = "You are the WINTER ENGINE assistant.\n";
  if (aiState.contextEnabled && state.manifest) {
    context += `Project: ${state.manifest.name}\n`;
  }
  if (aiState.contextEnabled && state.scene) {
    context += `Scene: ${state.scene.name} (${state.scene.entities.length} entities)\n`;
    for (const e of state.scene.entities.slice(0, 10)) {
      const parts = [e.name];
      if (e.character) parts.push("character");
      if (e.body) parts.push(`body:${e.body.motion}`);
      if (e.enemy) parts.push("enemy");
      if (e.animation) parts.push("animated");
      context += `  - ${parts.join(", ")}\n`;
    }
    if (state.scene.entities.length > 10) context += `  ... and ${state.scene.entities.length - 10} more\n`;
  }

  // Add intent and tool info to context (compact).
  if (intentResult) {
    context += `\nDetected intent: ${intentResult.intent}\n`;
  }
  if (selectedTools && selectedTools.tools) {
    context += `Available tools: ${selectedTools.tools.map((t) => t.name).join(", ")}\n`;
  }
  context += "\nWhen you need to act, call a tool with {\"tool\": \"name\", \"input\": {...}}. Otherwise answer directly.\n";

  // Add system + context as the first message if not already present.
  const modelMessages = [];
  if (aiState.messages.length === 1) {
    modelMessages.push({ role: "system", content: context });
  }
  modelMessages.push(...aiState.messages);

  const thinkingId = aiAddUIMessage("assistant", "Thinking…", true);

  try {
    const ctrl = new AbortController();
    aiState.abortCtrl = ctrl;
    const responseText = await invoke("ai_chat", { messages: JSON.stringify(modelMessages) });
    aiState.abortCtrl = null;

    // Parse the response - could be plain text or contain tool calls.
    let response = responseText;
    if (typeof responseText === "string") {
      try {
        const parsed = JSON.parse(responseText);
        if (parsed.tool) {
          // AI wants to call a tool.
          aiRemoveUIMessage(thinkingId);
          await aiHandleToolCall(parsed.tool, parsed.input || {});
          return;
        }
        if (parsed.done) {
          response = parsed.done;
        }
      } catch {
        // Not JSON — treat as plain text response.
      }
    }

    aiRemoveUIMessage(thinkingId);
    aiAppendModelMessage("assistant", response);
    aiAddUIMessage("assistant", response);
    log("AI response received");
  } catch (err) {
    aiState.abortCtrl = null;
    aiRemoveUIMessage(thinkingId);
    const errMsg = `Error: ${errText(err)}`;
    aiAppendModelMessage("assistant", errMsg);
    aiAddUIMessage("assistant", errMsg);
    log(`AI error: ${errText(err)}`, "error");
  } finally {
    aiState.isThinking = false;
  }
}

async function aiHandleToolCall(toolName, input) {
  // Look up the tool to determine its permission level.
  let toolDef;
  try {
    const toolsJson = await invoke("ai_list_tools_cmd", {});
    const tools = JSON.parse(toolsJson);
    toolDef = tools.find((t) => t.name === toolName);
  } catch (err) {
    log(`Failed to list tools: ${errText(err)}`, "error");
    return;
  }

  if (!toolDef) {
    log(`Unknown tool: ${toolName}`, "error");
    return;
  }

  const permission = toolDef.permission || "approval-required";
  const needsApproval = permission === "approval-required";

  aiState.pendingToolCall = { tool: toolName, arguments: input, permission };

  if (needsApproval) {
    const argsStr = JSON.stringify(input, null, 2);
    const approved = window.confirm(
      `The AI wants to run tool "${toolName}" (requires approval).\n\nArguments:\n${argsStr}\n\nApprove this operation?`
    );
    if (!approved) {
      aiAppendModelMessage("user", `Tool "${toolName}" was not approved by the user.`);
      aiAddUIMessage("system", `Tool "${toolName}" rejected.`);
      aiState.pendingToolCall = null;
      // Continue the conversation after rejection.
      await aiSendMessage(); // let the AI respond to the rejection
      return;
    }
  }

  // Create or reuse an execution session for multi-step tool routing.
  if (!aiState.routerSessionId) {
    const sessJson = await invoke("ai_create_session", { projectRoot: state.root || "" });
    const sess = JSON.parse(sessJson);
    aiState.routerSessionId = sess.sessionId;
  }

  // Execute the tool through the intelligent router (session-based, audited).
  try {
    const resultJson = await invoke("ai_execute_step", {
      sessionId: aiState.routerSessionId,
      tool: toolName,
      args: input,
      approved: true,
    });
    const result = JSON.parse(resultJson);

    aiState.toolResults.push({ tool: toolName, result, error: result.error, time: Date.now() });
    aiAddExecutionHistoryRow(toolName, input, result);

    // A successful write changes files on disk, so reload the project.
    if (result.status === "completed" && toolDef.permission !== "read-only") {
      window.dispatchEvent(new Event("winter:reload"));
    }

    const payload = result.result !== undefined ? result.result : result;
    const payloadStr = JSON.stringify(payload) || "";
    const resultSummary = result.status === "completed"
      ? `Tool "${toolName}" succeeded: ${payloadStr.slice(0, 200)}`
      : `Tool "${toolName}" ${result.status}: ${result.error || result.message || ""}`;

    // Send the tool result back to the AI as a user message (correct ordering).
    aiAppendModelMessage("user", `Tool result: ${resultSummary}`);
    aiAddUIMessage("system", resultSummary);

    // Let the AI continue with the result (multi-step execution loop).
    aiState.pendingToolCall = null;
    await aiSendMessage();
  } catch (err) {
    aiState.pendingToolCall = null;
    log(`Tool execution failed: ${errText(err)}`, "error");
    aiAppendModelMessage("user", `Tool "${toolName}" error: ${errText(err)}`);
    aiAddUIMessage("system", `Tool "${toolName}" error: ${errText(err)}`);
    await aiSendMessage();
  }
}

function aiAddExecutionHistoryRow(toolName, args, result) {
  const panel = $("aiExecutionHistory");
  if (!panel) return;
  const row = document.createElement("div");
  row.style.padding = "4px 6px";
  row.style.borderBottom = "1px solid var(--line)";
  row.style.fontSize = "12px";
  const header = document.createElement("div");
  header.style.color = "var(--muted)";
  header.style.fontSize = "10px";
  header.textContent = `${new Date().toLocaleTimeString()} • ${toolName}`;
  const body = document.createElement("div");
  body.style.color = "var(--text)";
  const payload = result.result !== undefined ? result.result : result;
  const summary = result.error || (JSON.stringify(payload) || "").slice(0, 100);
  body.textContent = `${result.ok ? "✓" : "✗"} ${summary}`;
  row.appendChild(header);
  row.appendChild(body);
  panel.appendChild(row);
  panel.scrollTop = panel.scrollHeight;
}

function aiNewChat() {
  aiState.messages = [];
  aiState.uiMessages = [];
  aiState.toolResults = [];
  aiState.pendingToolCall = null;
  aiState.routerSessionId = null;
  $("aiMessages").innerHTML = "";
  $("aiExecutionHistory").innerHTML = "";
  log("AI conversation cleared");
}

function aiAbort() {
  if (aiState.abortCtrl) {
    aiState.abortCtrl.abort();
    aiState.abortCtrl = null;
  }
  aiState.isThinking = false;
  log("AI operation cancelled");
}

function aiToggleContext() {
  aiState.contextEnabled = !$aiState.contextEnabled;
  const btn = $("aiCtxToggle");
  if (btn) btn.textContent = aiState.contextEnabled ? "Context: On" : "Context: Off";
  log(`AI context ${aiState.contextEnabled ? "enabled" : "disabled"}`);
}

// Load saved AI settings on startup.
async function aiLoadSavedSettings() {
  try {
    const configJson = await invoke("ai_load_settings", {});
    const config = JSON.parse(configJson);
    if (config.provider) {
      $("aiProvider").value = config.provider;
      aiState.provider = config.provider;
    }
    if (config.model_id) {
      $("aiModel").value = config.model_id;
      aiState.model = config.model_id;
    }
    if (config.base_url) {
      $("aiBaseUrl").value = config.base_url;
      aiState.baseUrl = config.base_url;
    }
    if (config.key_credential_name) {
      aiState.keyCredential = config.key_credential_name;
      // Check if key still exists in backend.
      const hasKey = await invoke("ai_has_api_key", { provider: config.provider });
      if (hasKey) {
        $("aiApiKey").value = "••••••••";
        aiState.connected = true;
      }
    }
    aiConnIndicator();
  } catch (err) {
    // Settings may not exist yet — that's fine.
  }
}

$("aiProvider").addEventListener("change", async () => {
  aiState.provider = $("aiProvider").value;
  // Fetch provider presets from backend to set default base URL.
  try {
    const presetsJson = await invoke("ai_list_providers_cmd", {});
    const presets = JSON.parse(presetsJson);
    const match = presets.find((p) => p.key === aiState.provider);
    if (match) {
      const baseUrlInput = $("aiBaseUrl");
      baseUrlInput.placeholder = match.defaultBaseUrl;
    }
  } catch {
    const baseUrlInput = $("aiBaseUrl");
    if (aiState.provider === "openai") {
      baseUrlInput.placeholder = "https://api.openai.com/v1 (optional)";
    } else if (aiState.provider === "anthropic") {
      baseUrlInput.placeholder = "https://api.anthropic.com/v1 (optional)";
    } else if (aiState.provider === "nvidia") {
      baseUrlInput.placeholder = "https://integrate.api.nvidia.com/v1 (optional)";
    } else {
      baseUrlInput.placeholder = "http://localhost:11434/v1";
    }
  }
});

$("aiApiKey").addEventListener("input", () => {
  const val = $("aiApiKey").value;
  if (val && val !== "••••••••") {
    aiState.keyCredential = ""; // will be stored on save
  }
});

$("btnSaveAI").addEventListener("click", aiSaveConfig);
$("btnTestAI").addEventListener("click", aiTestConnection);
$("aiSend").addEventListener("click", aiSendMessage);
$("aiInput").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); aiSendMessage(); }
});
$("aiNewChat").addEventListener("click", aiNewChat);
$("btnAbortAI").addEventListener("click", aiAbort);
$("aiCtxToggle").addEventListener("click", aiToggleContext);
$("btnCloseAI").addEventListener("click", () => { $("aiAssistant").style.display = "none"; });

// Add AI toggle button to toolbar.
const btnAIToggle = document.createElement("button");
btnAIToggle.id = "btnAIToggle";
btnAIToggle.textContent = "AI";
btnAIToggle.style.padding = "6px 12px";
btnAIToggle.style.background = "var(--accent)";
btnAIToggle.style.border = "none";
btnAIToggle.style.borderRadius = "4px";
btnAIToggle.style.color = "#fff";
btnAIToggle.style.fontSize = "12px";
btnAIToggle.addEventListener("click", () => {
  const panel = $("aiAssistant");
  panel.style.display = panel.style.display === "none" ? "block" : "none";
  if (panel.style.display !== "none") $("aiInput").focus();
});
const toolbar = document.getElementById("toolbar");
if (toolbar) toolbar.appendChild(btnAIToggle);

aiConnIndicator();

// Initialize Animation/IK panel
initAnimationIK();

// Load saved settings after a brief delay to ensure Tauri is ready.
setTimeout(aiLoadSavedSettings, 500);

refreshAll();
log("WINTER ENGINE editor ready. Create or open a project to begin.");
requestAnimationFrame(frame);

// Menu and keyboard actions from the desktop shell. Buttons reuse the same handlers as the toolbar.
// The subscription goes through the bridge, so it works under Electron (window.winter.menu) and
// under Tauri alike; outside a shell there is no native menu and nothing is subscribed.
const actionButtons = { new: "btnNew", open: "btnOpen", save: "btnSave", play: "btnPlay", stop: "btnStop", undo: "btnUndo", redo: "btnRedo", add: "btnAdd", addChild: "btnAddChild", delete: "btnDelete", editors: "btnEditors", debugger: "btnDebugger", animationIK: "btnAnimationIK", aiGen: "btnAIGen" };
try {
  onMenuAction(async (msg) => {
    try {
      if (msg && msg.action in actionButtons) return $(actionButtons[msg.action]).click();
      if (msg && msg.action === "open-path") return await openRoot(msg.path);
      if (msg && msg.action === "save-as") {
        if (!state.root) throw new Error("open a project first");
        const result = await invoke("project_save_as", { path: state.root, dest: msg.dest });
        log(`Saved a copy of the project to ${result.path} (${result.files} files)`);
        return;
      }
    } catch (err) {
      log(`${errText(err)}`, "error");
    }
  });
} catch {
  // No desktop shell (plain browser): the toolbar and keyboard shortcuts still work.
}
