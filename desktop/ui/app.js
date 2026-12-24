// WINTER ENGINE desktop editor. Renders with the engine's own renderer (copied into ./engine by
// scripts/build-desktop-ui.mjs). Project and asset I/O goes through the Rust commands in src-tauri.
import { Renderer } from "./engine/render/renderer.js";
import { PerspectiveCamera } from "./engine/render/camera.js";
import { parseGltf } from "./engine/render/gltf.js";
import { uploadModel } from "./engine/render/model.js";
import { mat4, quat } from "./engine/vendor/gl-matrix/esm/index.js";

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const $ = (id) => document.getElementById(id);

// ---- state -------------------------------------------------------------------------------------
const state = {
  root: null,          // project folder (absolute), as typed and accepted by the backend
  manifest: null,
  scenePath: null,     // project-relative scene file
  scene: null,         // Scene as stored on disk (camelCase, same shape as the Rust struct)
  selected: null,      // entity id
  dirty: false,
  assets: [],          // project-relative .glb paths
  gpu: new Map(),      // asset path -> uploaded model (engine GpuModel)
  loading: new Map(),  // asset path -> pending load promise
  failed: new Set(),   // asset paths that could not be loaded
  stats: { drawn: 0, culled: 0 },
  worldDirty: true,
  worlds: new Map(),
};

// Rendering is on demand: the frame loop draws only when something changed, so an idle editor
// does not spend the UI thread on redrawing the viewport.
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
const errText = (e) => (typeof e === "string" ? e : e?.message ?? String(e));

function refreshStatus() {
  $("sProject").textContent = state.manifest ? `Project: ${state.manifest.name}` : "No project";
  $("sScene").textContent = state.scene ? `Scene: ${state.scene.name}` : "";
  $("sCount").textContent = state.scene ? `Entities: ${state.scene.entities.length}` : "";
  $("sDrawn").textContent = state.scene ? `Drawn: ${state.stats.drawn}  Culled: ${state.stats.culled}` : "";
  $("sDirty").textContent = state.dirty ? "Unsaved changes" : (state.scene ? "Saved" : "");
}

function markDirty() {
  state.dirty = true;
  state.worldDirty = true;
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

// Local transform -> matrix. Rotation is a stored quaternion [x, y, z, w]; a zero quaternion
// falls back to identity so a broken value never produces a degenerate matrix.
function localMatrix(t) {
  const q = t.rotation;
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  const rot = len > 1e-9 ? [q[0] / len, q[1] / len, q[2] / len, q[3] / len] : [0, 0, 0, 1];
  return mat4.fromRotationTranslationScale(mat4.create(), quat.fromValues(...rot), t.position, t.scale);
}

// World matrix per entity: parent world * local, computed from the stored hierarchy.
function computeWorlds() {
  const byId = new Map(state.scene.entities.map((e) => [e.id, e]));
  const out = new Map();
  const world = (e) => {
    if (out.has(e.id)) return out.get(e.id);
    let m = localMatrix(e.transform);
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
    if (root !== state.root) { gpu.dispose(); return null; } // project changed while loading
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

// ---- project lifecycle -------------------------------------------------------------------------
function closeProject() {
  for (const gpu of state.gpu.values()) gpu.dispose();
  state.gpu.clear();
  state.failed.clear();
  state.loading.clear();
  textureCache.clear();
  state.root = null; state.manifest = null; state.scenePath = null; state.scene = null;
  state.selected = null; state.dirty = false; state.assets = []; state.worldDirty = true;
}

function requireProject() {
  if (!state.scene) throw new Error("open or create a project first");
}

async function confirmDiscard() {
  return !state.dirty || window.confirm("You have unsaved changes. Discard them?");
}

async function openRoot(path) {
  if (!(await confirmDiscard())) return;
  const manifest = await invoke("project_open", { path });
  const scene = await invoke("scene_load", { path, scene: manifest.defaultScene });
  closeProject();
  state.root = path;
  state.manifest = manifest;
  state.scenePath = manifest.defaultScene;
  state.scene = scene;
  state.assets = await invoke("asset_list", { path });
  const missing = await invoke("scene_missing_assets", { path, scene: manifest.defaultScene });
  for (const m of missing) log(`Missing asset referenced by scene: ${m}`, "warn");
  for (const e of scene.entities) if (e.mesh && !missing.includes(e.mesh)) loadAsset(e.mesh);
  frameScene();
  $("hint").style.display = "none";
  refreshAll();
  log(`Opened "${manifest.name}" with ${scene.entities.length} entities`);
}

async function createProject() {
  const path = $("projPath").value.trim();
  const name = $("projName").value.trim();
  if (!path) throw new Error("type the project folder first");
  if (!(await confirmDiscard())) return;
  const manifest = await invoke("project_create", { path, name });
  log(`Created project "${manifest.name}" in ${path}`);
  await openRoot(path);
}

async function saveScene() {
  requireProject();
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
  // Place the imported model in the scene as a new entity, so it is visible straight away.
  const base = rel.split("/").pop().replace(/\.glb$/i, "");
  const e = newEntity(base, null);
  e.mesh = rel;
  state.scene.entities.push(e);
  state.selected = e.id;
  markDirty();
  log(`Imported ${rel} and placed it as "${e.name}"`);
  await loadAsset(rel);
  frameScene();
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
      li.addEventListener("click", () => { state.selected = e.id; refreshAll(); });
      tree.appendChild(li);
      visit(e.id, depth + 1);
    }
  };
  visit(null, 0);
}

function refreshMeshOptions(e) {
  const sel = $("fMesh");
  sel.textContent = "";
  const none = new Option("(none)", "");
  sel.appendChild(none);
  for (const a of state.assets) sel.appendChild(new Option(a, a));
  if (e?.mesh && !state.assets.includes(e.mesh)) sel.appendChild(new Option(`${e.mesh} (missing)`, e.mesh));
  sel.value = e?.mesh ?? "";
}

function refreshInspector() {
  const e = selectedEntity();
  const on = !!e;
  for (const id of ["fName", "px", "py", "pz", "sx", "sy", "sz", "fMesh", "btnResetRot"]) $(id).disabled = !on;
  $("btnAddChild").disabled = !on;
  $("btnDelete").disabled = !on;
  $("btnAdd").disabled = !state.scene;
  $("btnSave").disabled = !state.scene;
  $("btnImport").disabled = !state.scene;
  if (!on) {
    for (const id of ["fName", "px", "py", "pz", "sx", "sy", "sz"]) $(id).value = "";
    $("fParent").textContent = "none";
    $("fRot").textContent = "";
    $("fMesh").textContent = "";
    $("fNote").textContent = state.scene ? "Select an entity in the hierarchy." : "";
    return;
  }
  $("fName").value = e.name;
  const parent = state.scene.entities.find((p) => p.id === e.parent);
  $("fParent").textContent = parent ? parent.name : "none";
  [$("px").value, $("py").value, $("pz").value] = e.transform.position;
  [$("sx").value, $("sy").value, $("sz").value] = e.transform.scale;
  $("fRot").textContent = e.transform.rotation.map((v) => v.toFixed(3)).join(", ") + " (x, y, z, w)";
  refreshMeshOptions(e);
  $("fNote").textContent = e.mesh ? "" : "No mesh: this entity is invisible in the viewport.";
}

function refreshAll() {
  requestRender();
  refreshTree();
  refreshInspector();
  refreshStatus();
  $("btnPlay").disabled = true;
  $("btnStop").disabled = true;
}

// Number fields: accept only finite numbers, otherwise restore the stored value.
function bindNumber(id, apply) {
  $(id).addEventListener("change", () => {
    const e = selectedEntity();
    const v = Number($(id).value);
    if (!e || $(id).value.trim() === "" || !Number.isFinite(v)) { refreshInspector(); log("Enter a finite number", "warn"); return; }
    apply(e, v);
    markDirty();
  });
}
bindNumber("px", (e, v) => { e.transform.position[0] = v; });
bindNumber("py", (e, v) => { e.transform.position[1] = v; });
bindNumber("pz", (e, v) => { e.transform.position[2] = v; });
bindNumber("sx", (e, v) => { e.transform.scale[0] = v; });
bindNumber("sy", (e, v) => { e.transform.scale[1] = v; });
bindNumber("sz", (e, v) => { e.transform.scale[2] = v; });

$("fName").addEventListener("change", () => {
  const e = selectedEntity();
  const name = $("fName").value.trim();
  if (!e) return;
  if (!name || name.length > 128) { refreshInspector(); log("Name must be 1 to 128 characters", "warn"); return; }
  e.name = name;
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
$("btnOpen").addEventListener("click", run(() => openRoot($("projPath").value.trim())));
$("btnImport").addEventListener("click", run(importAsset));
$("btnSave").addEventListener("click", run(saveScene));
$("btnAdd").addEventListener("click", run(() => addEntity(null)));
$("btnAddChild").addEventListener("click", run(() => addEntity(state.selected)));
$("btnDelete").addEventListener("click", run(deleteSelected));

window.addEventListener("keydown", (ev) => {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
    ev.preventDefault();
    run(saveScene)();
  } else if (!typing && (ev.key === "Delete" || ev.key === "Backspace") && state.selected != null) {
    ev.preventDefault();
    run(deleteSelected)();
  }
});

window.addEventListener("resize", requestRender);
window.addEventListener("error", (ev) => log(`Unexpected error: ${ev.message}`, "error"));
window.addEventListener("unhandledrejection", (ev) => log(`Unexpected error: ${errText(ev.reason)}`, "error"));

// Startup: the engine needs WebGL2; say so clearly if it is missing.
refreshAll();
log("WINTER ENGINE editor ready. Create or open a project to begin.");
requestAnimationFrame(frame);
