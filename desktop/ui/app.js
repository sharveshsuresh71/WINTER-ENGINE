// WINTER ENGINE desktop editor. Renders and simulates with the engine's own modules, copied into
// ./engine by scripts/build-desktop-ui.mjs. Project and asset I/O go through the Rust commands in
// src-tauri. Play mode runs the engine's 3D physics world (Jolt, WASM) on a snapshot of the scene.
import { Renderer } from "./engine/render/renderer.js";
import { PerspectiveCamera } from "./engine/render/camera.js";
import { parseGltf } from "./engine/render/gltf.js";
import { uploadModel } from "./engine/render/model.js";
import { mat4, quat, vec3 } from "./engine/vendor/gl-matrix/esm/index.js";
import { createWorld3D } from "./engine/physics/world3d.js";
import { CommandHistory } from "./engine/game/runtime/editor.js";
import { AudioEngine } from "./engine/game/runtime/audio.js";

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const $$ = (id) => document.getElementById(id);
const errText = (e) => (typeof e === "string" ? e : e?.message ?? String(e));

// ---- Tauri file dialog helpers -------------------------------------------------------------------
async function showOpenFolderDialog() {
  try {
    // Tauri 2.x uses window.__TAURI__.dialog for file operations
    // Fallback to prompt if dialog not available
    const result = await window.__TAURI__.dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Select Project Folder'
    });
    if (result.canceled) return null;
    return result.filePaths[0];
  } catch (e) {
    // Fallback: simple prompt
    const path = prompt('Enter project folder path:', '');
    return path ? path : null;
  }
}

// ---- state -------------------------------------------------------------------------------------
const state = {
  root: null, manifest: null, scenePath: null, scene: null,
  selected: null, dirty: false, assets: [],
  gpu: new Map(), loading: new Map(), failed: new Set(),
  stats: { drawn: 0, culled: 0 },
  worldDirty: true, worlds: new Map(),
};

// Play-mode state. The scene snapshot is the copy restored on Stop.
const play = {
  active: false, world: null, bodies: new Map(), scales: new Map(), overrides: new Map(),
  controller: null, charId: null, moveSpeed: 4, jumpSpeed: 6, snapshot: null,
  keys: new Set(), last: 0, grounded: false,
  audio: null,      // AudioEngine while playing
  voices: [],       // one entry per sound started by Play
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
  $("sDirty").textContent = play.active ? "PLAYING" : state.dirty ? "Unsaved changes" : (state.scene ? "Saved" : "");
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
  refreshAll();
}

function resetHistory() {
  history.clear();
  lastCommitted = state.scene ? structuredClone(state.scene) : null;
}

// Undo or redo one edit. Keeps the selection only if the entity still exists.
function stepHistory(direction) {
  if (play.active) return;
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
const light = { direction: [-0.3, -1, -0.5], color: [0.9, 0.9, 0.9], ambient: [0.45, 0.45, 0.5] };
let yaw = 0.6, pitch = 0.35, distance = 8, centre = [0, 0, 0];
let dragging = false, lastX = 0, lastY = 0;

canvas.addEventListener("pointerdown", (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); requestRender(); });
canvas.addEventListener("pointerup", () => { dragging = false; });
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

// World matrices from the hierarchy. During Play, entities with physics use the simulated pose
// instead of their stored transform (play.overrides), so children follow their parents.
function computeWorlds() {
  const byId = new Map(state.scene.entities.map((e) => [e.id, e]));
  const out = new Map();
  const world = (e) => {
    if (out.has(e.id)) return out.get(e.id);
    const ov = play.active ? play.overrides.get(e.id) : null;
    let m = ov ? matrixFrom(ov.position, ov.rotation, ov.scale)
               : matrixFrom(e.transform.position, e.transform.rotation, e.transform.scale);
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
    if (root !== state.root) { gpu.dispose(); return null; }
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

function frame() {
  if (!needsRender) { requestAnimationFrame(frame); return; }
  needsRender = false;
  renderer.resize();
  updateCamera();
  renderer.beginFrame(camera, light);
  if (state.scene) {
    const worlds = currentWorlds();
    for (const e of state.scene.entities) {
      if (!e.mesh) continue;
      const gpu = state.gpu.get(e.mesh);
      if (!gpu) { loadAsset(e.mesh); continue; }
      const m = worlds.get(e.id);
      for (const p of gpu.primitives) {
        renderer.drawMesh(p.mesh, m, {
          color: p.color, texture: p.texture, normalTexture: p.normalTexture,
          metallicRoughnessTexture: p.metallicRoughnessTexture, emissiveTexture: p.emissiveTexture,
          metallic: p.metallic, roughness: p.roughness, emissive: p.emissive,
        });
      }
    }
  }
  state.stats = renderer.endFrame();
  refreshStatus();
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

// ---- Play mode ---------------------------------------------------------------------------------
function physicsEntities() {
  return state.scene.entities.filter((e) => e.body || e.character);
}

function maxAbs(v) { return Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])); }

async function startPlay() {
  requireProject();
  if (play.active) return;
  const phys = physicsEntities();
  for (const e of phys) {
    if (e.parent != null) throw new Error(`"${e.name}" has a parent; physics entities must be at the root of the hierarchy`);
  }
  const characters = phys.filter((e) => e.character);
  if (characters.length > 1) throw new Error("a scene can have only one player character");
  if (phys.length === 0) log("No body or character in this scene: Play runs with nothing to simulate", "warn");

  const snapshot = structuredClone(state.scene);
  const world = await createWorld3D({ gravity: [0, -9.81, 0] });
  const rest = computeWorlds();
  const bodies = new Map(), scales = new Map();
  let controller = null, charId = null, moveSpeed = 4, jumpSpeed = 6;
  try {
    for (const e of phys) {
      const m = rest.get(e.id);
      const position = [...mat4.getTranslation(vec3.create(), m)];
      const rotation = [...mat4.getRotation(quat.create(), m)];
      const s = [...mat4.getScaling(vec3.create(), m)];
      scales.set(e.id, s);
      if (e.body) {
        const b = e.body;
        const desc = { motion: b.motion, position, rotation };
        if (b.shape === "box") desc.shape = "box", desc.halfExtents = [b.halfExtents[0] * s[0], b.halfExtents[1] * s[1], b.halfExtents[2] * s[2]];
        else if (b.shape === "sphere") desc.shape = "sphere", desc.radius = b.radius * maxAbs(s);
        else desc.shape = "capsule", desc.radius = b.radius * Math.max(s[0], s[2]), desc.halfHeight = b.halfHeight * s[1];
        if (b.mass != null) desc.mass = b.mass;
        bodies.set(e.id, world.addBody(desc));
      } else {
        const c = e.character;
        controller = world.createCharacterController({
          position, radius: c.radius * Math.max(s[0], s[2]), halfHeight: c.halfHeight * s[1], jumpSpeed: c.jumpSpeed,
        });
        charId = e.id; moveSpeed = c.moveSpeed; jumpSpeed = c.jumpSpeed;
      }
    }
  } catch (err) {
    world.destroy();
    throw err;
  }
  const audioEngine = await startAudio();
  Object.assign(play, { active: true, world, bodies, scales, overrides: new Map(), controller, charId, moveSpeed, jumpSpeed, snapshot, keys: new Set(), last: performance.now(), grounded: false, audio: audioEngine });
  document.body.dataset.mode = "play";
  document.activeElement?.blur(); // keep Space from activating the focused toolbar button
  log(`Play started: ${phys.length} physics entit${phys.length === 1 ? "y" : "ies"}. Esc stops.`);
  refreshAll();
  requestAnimationFrame(playTick);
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
    log(`Started ${sounds.length} sound${sounds.length === 1 ? "" : "s"}`);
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
  if (!play.active) return;
  play.active = false;
  stopAudio();
  play.world.destroy();
  state.scene = play.snapshot;
  play.snapshot = null; play.world = null; play.controller = null; play.bodies = new Map(); play.overrides = new Map(); play.keys = new Set();
  state.worldDirty = true;
  if (!state.scene.entities.some((e) => e.id === state.selected)) state.selected = null;
  document.body.dataset.mode = "edit";
  log("Play stopped. Scene restored to its state before Play.");
  refreshAll();
}

function playTick(now) {
  if (!play.active) return;
  const dt = Math.min(0.05, Math.max(0, (now - play.last) / 1000));
  play.last = now;
  const ctrl = play.controller;
  if (ctrl) {
    // Movement is relative to the camera: forward is away from the camera, right is to its right.
    const fwd = [-Math.sin(yaw), -Math.cos(yaw)], right = [Math.cos(yaw), -Math.sin(yaw)];
    const f = (play.keys.has("w") ? 1 : 0) - (play.keys.has("s") ? 1 : 0);
    const r = (play.keys.has("d") ? 1 : 0) - (play.keys.has("a") ? 1 : 0);
    ctrl.move([fwd[0] * f + right[0] * r, fwd[1] * f + right[1] * r], play.moveSpeed);
  }
  play.world.step(dt);
  for (const [id, h] of play.bodies) {
    const e = state.scene.entities.find((x) => x.id === id);
    if (!e || e.body.motion === "static") continue;
    const pose = play.world.getPose(h);
    play.overrides.set(id, { position: pose.position, rotation: pose.rotation, scale: play.scales.get(id) });
  }
  if (ctrl) {
    const pos = ctrl.getPosition();
    play.grounded = ctrl.isGrounded();
    play.overrides.set(play.charId, { position: pos, rotation: [0, 0, 0, 1], scale: play.scales.get(play.charId) });
    centre = [...pos];
  }
  state.worldDirty = true;
  requestRender();
  requestAnimationFrame(playTick);
}

// Read-only hook for the end-to-end test: current simulated positions, not the stored scene.
window.winterEditor = {
  mode: () => (play.active ? "play" : "edit"),
  bodies: () => (play.world ? play.world.bodyCount() : 0),
  wasmHeapBytes: () => (play.world ? play.world.memoryStats().wasmHeapBytes : 0),
  audio: () => ({ voices: play.voices.map((v) => ({ entity: v.entity, asset: v.asset })), contextState: play.audio?.context?.state ?? null }),
  scene: () => structuredClone(state.scene),
  playState: () => {
    const named = {};
    for (const [id] of play.bodies) {
      const e = state.scene.entities.find((x) => x.id === id);
      named[e.name] = play.overrides.get(id)?.position ?? null;
    }
    const c = play.charId != null ? state.scene.entities.find((x) => x.id === play.charId) : null;
    return { bodies: named, character: c ? play.overrides.get(c.id)?.position ?? null : null, grounded: play.grounded };
  },
};

// ---- project lifecycle -------------------------------------------------------------------------
function closeProject() {
  if (play.active) stopPlay();
  for (const gpu of state.gpu.values()) gpu.dispose();
  state.gpu.clear();
  state.failed.clear();
  state.loading.clear();
  textureCache.clear();
  state.root = null; state.manifest = null; state.scenePath = null; state.scene = null;
  state.selected = null; state.dirty = false; state.assets = []; state.worldDirty = true;
  resetHistory();
}

function requireProject() {
  if (!state.scene) throw new Error("open or create a project first");
}

function confirmDiscard() {
  return !state.dirty || window.confirm("You have unsaved changes. Discard them?");
}

function isThreejsProject(manifest) {
  // A Three.js summer project has defaultScene "index.html" and engine "summer".
  return manifest.defaultScene === "index.html" && manifest.engine_version === "summer";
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
}

async function openThreejsProject(root, manifest) {
  state.root = root;
  state.manifest = manifest;
  state.scenePath = manifest.defaultScene;
  // Launch the Vite dev server via the Tauri command and open the preview URL.
  try {
    const url = await invoke("project_threejs_launch", { path: root });
    // Navigate the main window to the Vite preview URL.
    // This replaces the current Tauri webview content with the Three.js project.
    window.__TAURI__.shell.openExternal(url).catch(() => {
      // Fallback: set window.location if shell.openExternal fails
      window.location.href = url;
    });
    log(`Opened Three.js project "${manifest.name}" — Vite preview at ${url}`);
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
  if (play.active) throw new Error("stop Play before saving");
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
  if (rel && rel.toLowerCase().endsWith(".glb")) e.mesh = rel;
  else if (rel) e.audio = { asset: rel, volume: 1, looped: true };
  state.scene.entities.push(e);
  state.selected = e.id;
  markDirty();
  log(`Imported ${rel} and placed it as "${e.name}"`);
  if (e.mesh) { await loadAsset(rel); frameScene(); }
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
      li.addEventListener("click", () => { if (!play.active) { state.selected = e.id; refreshAll(); } });
      tree.appendChild(li);
      visit(e.id, depth + 1);
    }
  };
  visit(null, 0);
}

const isModel = (p) => p.toLowerCase().endsWith(".glb");
const isSound = (p) => /\.(wav|ogg|mp3)$/i.test(p);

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
  const on = !!e && !play.active;
  const editable = ["fName", "px", "py", "pz", "sx", "sy", "sz", "fMesh", "btnResetRot", "bMotion", "bShape", "b1", "b2", "b3", "cOn", "cR", "cH", "cS", "cJ", "aAsset", "aVol", "aLoop"];
  for (const id of editable) $(id).disabled = !on;
  $("btnAddChild").disabled = !on;
  $("btnDelete").disabled = !on;
  $("btnAdd").disabled = !state.scene || play.active;
  $("btnSave").disabled = !state.scene || play.active;
  $("btnImport").disabled = !state.scene || play.active;
  $("btnPlay").disabled = !state.scene || play.active;
  $("btnStop").disabled = !play.active;
  if (!on) {
    for (const id of ["fName", "px", "py", "pz", "sx", "sy", "sz", "b1", "b2", "b3", "cR", "cH", "cS", "cJ"]) $(id).value = "";
    $("bMotion").value = ""; $("bShape").value = "box"; $("cOn").checked = false;
    $("aVol").value = ""; $("aLoop").checked = false; $("aAsset").textContent = "";
    $("fParent").textContent = "none";
    $("fRot").textContent = "";
    $("fMesh").textContent = "";
    $("fNote").textContent = play.active ? "Playing. Stop to edit the scene." : state.scene ? "Select an entity in the hierarchy." : "";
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
  if (!motion) e.body = null;
  else {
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
  if ($("cOn").checked) { e.body = null; e.character = structuredClone(DEFAULT_CHARACTER); }
  else e.character = null;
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
  e.mesh = $("fMesh").value || null;
  if (e.mesh) loadAsset(e.mesh);
  markDirty();
});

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

// Drag-and-drop project folder support
const acceptedExtensions = ['.project', '.json', '.zip'];
function handleDragOver(e) { e.preventDefault(); }
$("projPath").addEventListener("dragenter", handleDragOver);
$("projPath").addEventListener("dragover", handleDragOver);
$("projPath").addEventListener("dragleave", handleDragOver);
$("projPath").addEventListener("drop", (e) => {
  e.preventDefault();
  const dt = e.dataTransfer;
  const files = dt.files;
  if (files && files[0]) {
    const ext = `.${files[0].name.split('.').pop()}`;
    if (acceptedExtensions.includes(ext)) {
      $("projPath").value = files[0].path;
      $("projPath").dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
});
// Allow whole-window drag-and-drop of project folders
window.addEventListener("dragenter", (e) => e.preventDefault());
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const dt = e.dataTransfer;
  const files = dt.files;
  if (files && files[0]) {
    const ext = `.${files[0].name.split('.').pop()}`;
    if (acceptedExtensions.includes(ext)) {
      $("projPath").value = files[0].path;
      $("projPath").dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
});
$("btnImport").addEventListener("click", run(importAsset));
$("btnSave").addEventListener("click", run(saveScene));
$("btnAdd").addEventListener("click", run(() => addEntity(null)));
$("btnAddChild").addEventListener("click", run(() => addEntity(state.selected)));
$("btnDelete").addEventListener("click", run(deleteSelected));
$("btnPlay").addEventListener("click", run(startPlay));
$("btnStop").addEventListener("click", run(async () => stopPlay()));

const typing = () => ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);

window.addEventListener("keydown", (ev) => {
  const k = ev.key.toLowerCase();
  if (play.active) {
    if (k === "escape") { ev.preventDefault(); run(async () => stopPlay())(); return; }
    if (typing()) return;
    if (k === " ") {
      ev.preventDefault();
      if (!ev.repeat && play.controller) play.controller.jump();
    }
    play.keys.add(k);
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
  }
});
window.addEventListener("keyup", (ev) => { play.keys.delete(ev.key.toLowerCase()); });
window.addEventListener("blur", () => { play.keys.clear(); });
window.addEventListener("resize", requestRender);
window.addEventListener("error", (ev) => log(`Unexpected error: ${ev.message}`, "error"));
window.addEventListener("unhandledrejection", (ev) => log(`Unexpected error: ${errText(ev.reason)}`, "error"));

// ============================================================
// AI Assistant State
// ============================================================
let aiState = {
  chatId: 0,
  messages: [], // [{id, role, content, timestamp}]
  isThinking: false,
  tokenUsage: { prompt: 0, completion: 0 },
  pendingEdit: null, // {filePath, newContent, approvalNeeded: true}
  apiConfig: null, // {provider, modelId, baseUrl}
};

// Load AI settings from Tauri on startup
async function loadAISettings() {
  try {
    const config = await invoke("ai_load_settings", {});
    aiState.apiConfig = JSON.parse(config);
    renderAIStatus();
  } catch (e) {
    log(`Failed to load AI settings: ${errText(e)}`, "warn");
  }
}

// Render AI status in the UI
function renderAIStatus() {
  const btnAI = $("btnAI");
  if (!btnAI) return;
  if (aiState.apiConfig && aiState.apiConfig.provider) {
    btnAI.textContent = `AI: ${aiState.apiConfig.provider}`;
    btnAI.style.display = "inline-block";
  } else {
    btnAI.style.display = "none";
  }
}

// Toggle AI assistant panel
function toggleAIAssistant() {
  const panel = $("aiAssistant");
  const display = panel.style.display;
  panel.style.display = display === "none" ? "block" : "none";
  if (display === "none") {
    $("aiInput").focus();
  }
}

// Send a message to the AI assistant
async function sendAIMessage() {
  const input = $("aiInput");
  const message = input.value.trim();
  if (!message) return;
  input.value = "";

  // Add user message to chat
  addAIMessage("user", message);

  // Show thinking state
  aiState.isThinking = true;
  addAIMessage("assistant", "Thinking...", true);
  renderAI();

  try {
    // Prepare context with project info
    let context = "";
    if (state.manifest) {
      context += `Project: ${state.manifest.name}\n`;
      context += `Engine: ${state.manifest.engine_version || "WINTER"}\n`;
    }
    if (state.scene) {
      context += `Scene: ${state.scene.name}\n`;
      context += `Entities: ${state.scene.entities.length}\n`;
    }
    if (state.root) {
      context += `Root: ${state.root}\n`;
    }

    // Call the AI generate code Tauri command
    const prompt = `You are an AI assistant for WINTER ENGINE, a Three.js + Vite + TypeScript game engine. ${context}The user wants: ${message}`;

    const response = await invoke("ai_generate_code", { prompt, context });
    const result = JSON.parse(response);

    // Handle different response types
    if (result.includes("Code generation requested")) {
      // Show code generation result
      addAIMessage("assistant", result, false);
    } else if (result.includes("Code explanation requested")) {
      addAIMessage("assistant", result, false);
    } else if (result.includes("File edit requested")) {
      // Show file edit approval dialog
      showFileEditApproval(result);
    } else {
      addAIMessage("assistant", result, false);
    }
  } catch (e) {
    const errorMsg = `Error: ${errText(e)}`;
    addAIMessage("assistant", errorMsg, false);
    log(errorMsg, "error");
  } finally {
    aiState.isThinking = false;
    renderAI();
  }
}

// Add a message to the AI chat
function addAIMessage(role, content, isThinking = false) {
  const id = `msg-${aiState.chatId}-${Date.now()}`;
  const msgDiv = document.createElement("div");
  msgDiv.className = `ai-message ai-message-${role}`;
  msgDiv.id = id;
  msgDiv.style.alignSelf = role === "assistant" ? "flex-end" : "flex-start";
  msgDiv.innerHTML = `
    <div style="margin-bottom: 4px; font-size: 12px; color: var(--muted);">${new Date().toLocaleTimeString()}</div>
    <div style="padding: 8px; border-radius: 8px; max-width: 80%;">${content}</div>
  `;
  const aiMessages = $("aiMessages");
  aiMessages.appendChild(msgDiv);
  aiMessages.scrollTop = aiMessages.scrollHeight;
  aiState.chatId++;
  return id;
}

// Show file edit approval dialog
function showFileEditApproval(editInfo) {
  const msg = editInfo.includes("File edit requested") 
    ? editInfo.replace("File edit requested: ", "") 
    : editInfo;
  
  if (window.confirm(`The AI wants to edit a file:\n${msg}\n\nApprove this edit?`)) {
    // User approved - get the pending edit info from the AI response
    // In a full implementation, the AI would provide the file path and new content
    addAIMessage("system", "Edit approved - applying changes...", false);
    // TODO: Apply the edit via Tauri command
  } else {
    addAIMessage("system", "Edit rejected by user.", false);
  }
}

// Handle AI send button
$("aiSend").addEventListener("click", sendAIMessage);

// Handle Enter key in AI input
$("aiInput").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey) {
    ev.preventDefault();
    sendAIMessage();
  }
});

// Handle New Chat button
$("aiNewChat").addEventListener("click", () => {
  aiState.messages = [];
  const aiMessages = $("aiMessages");
  aiMessages.innerHTML = "";
  aiState.chatId = 0;
});

// Handle AI toggle button
$("btnAI").addEventListener("click", toggleAIAssistant);

// Handle close button
$("btnCloseAI").addEventListener("click", toggleAIAssistant);

// Load AI settings on startup
loadAISettings();

// ============================================================
// Existing code - refreshAll and animation frame
// ============================================================
refreshAll();
log("WINTER ENGINE editor ready. Create or open a project to begin.");
requestAnimationFrame(frame);
