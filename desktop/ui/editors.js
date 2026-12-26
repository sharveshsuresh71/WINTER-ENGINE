// Babylon.js node editors for WINTER (node material, geometry, particles, render graph, GUI).
// The editors are Babylon 9.40.0 UMD bundles in ./vendor/babylon. They expect the full BABYLON
// global, so the core bundles load first, in order. Each bundle is loaded once and then reused.
//
// Saving and loading go to the open WINTER project under editors/<kind>/<name>.json, through the
// Tauri commands editor_doc_save / editor_doc_load / editor_doc_list. The GUI editor keeps its own
// built-in save because its Babylon API has no serialize/load hook wired here yet.

const VENDOR = "./vendor/babylon/";

const CORE_BUNDLES = [
  "babylon.js",
  "babylon.gui.js",
  "babylonjs.materials.js",
  "babylonjs.serializers.js",
];

const EDITORS = {
  nodeMaterial: {
    label: "Node material", file: "babylon.nodeEditor.js", ns: "NodeEditor", cls: "NodeEditor",
    create: scene => new BABYLON.NodeMaterial("WinterMaterial", scene),
    options: target => ({ nodeMaterial: target }),
  },
  geometry: {
    label: "Geometry", file: "babylon.nodeGeometryEditor.js", ns: "NodeGeometryEditor", cls: "NodeGeometryEditor",
    create: () => new BABYLON.NodeGeometry("WinterGeometry"),
    options: (target, scene) => ({ nodeGeometry: target, hostScene: scene }),
  },
  particles: {
    label: "Particles", file: "babylon.nodeParticleEditor.js", ns: "NodeParticleEditor", cls: "NodeParticleEditor",
    create: () => new BABYLON.NodeParticleSystemSet("WinterParticles"),
    options: (target, scene) => ({ nodeParticleSet: target, hostScene: scene }),
  },
  renderGraph: {
    label: "Render graph", file: "babylon.nodeRenderGraphEditor.js", ns: "NodeRenderGraphEditor", cls: "NodeRenderGraphEditor",
    create: scene => new BABYLON.NodeRenderGraph("WinterRenderGraph", scene),
    options: (target, scene) => ({ nodeRenderGraph: target, hostScene: scene }),
  },
  gui: { label: "GUI", file: "babylon.guiEditor.js", ns: "GUIEditor", cls: null, create: null },
};

const loaded = new Map();
const overlay = document.getElementById("editorOverlay");
const host = document.getElementById("editorHost");
const status = document.getElementById("editorStatus");
const nameInput = document.getElementById("editorDocName");
const docList = document.getElementById("editorDocList");
let active = null; // { key, engine, scene, target, loadObs }

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const projectRoot = () => (typeof window.winterProjectRoot === "function" ? window.winterProjectRoot() : null);
const setStatus = msg => { if (status) status.textContent = msg; };

function loadScript(file) {
  if (!loaded.has(file)) {
    loaded.set(file, new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = VENDOR + file;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => { loaded.delete(file); reject(new Error(`Could not load ${file}`)); };
      document.head.appendChild(s);
    }));
  }
  return loaded.get(file);
}

async function ensureBabylon(editorFile) {
  for (const f of CORE_BUNDLES) await loadScript(f);
  await loadScript(editorFile);
  if (!window.BABYLON) throw new Error("BABYLON global is missing after loading the bundles");
}

// Resolves the object that exposes static Show(). The bundles attach a namespace to BABYLON, and
// Show sits on the class inside it (BABYLON.NodeEditor.NodeEditor.Show). The GUI editor is the
// exception: its class sits directly on BABYLON.
function showOwner(def) {
  const ns = BABYLON[def.ns];
  if (ns && typeof ns.Show === "function") return ns;
  if (ns && def.cls && typeof ns[def.cls]?.Show === "function") return ns[def.cls];
  throw new Error(`${def.label} editor has no Show() on BABYLON.${def.ns}`);
}

// A throwaway engine and scene back the editor's live preview, so WINTER's own scene is untouched.
function makePreviewScene() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
  const scene = new BABYLON.Scene(engine);
  return { engine, scene };
}

function documentName(key) {
  const typed = nameInput?.value.trim();
  if (typed) return typed;
  return active?.target?.name || key;
}

// Babylon's deserializer reads obj.blocks. An empty graph serializes without it, so add an empty list.
function normalizeDocument(json) {
  const obj = JSON.parse(json);
  if (!Array.isArray(obj.blocks)) obj.blocks = [];
  return JSON.stringify(obj);
}

async function saveDocument(key, json) {
  const root = projectRoot();
  if (!root) throw new Error("open a project first");
  const rel = await invoke("editor_doc_save", { path: root, kind: key, name: documentName(key), data: normalizeDocument(json) });
  setStatus(`Saved ${rel}`);
  await refreshDocList(key);
  return rel;
}

// Used by Babylon's own "save" action inside the editor. It receives the editor's JSON string.
function editorSaveAction(key) {
  return async data => { await saveDocument(key, data); };
}

async function refreshDocList(key) {
  if (!docList) return;
  docList.innerHTML = "";
  const root = projectRoot();
  if (!root) return;
  try {
    const names = await invoke("editor_doc_list", { path: root, kind: key });
    for (const n of names) docList.appendChild(new Option(n, n));
    if (!names.length) docList.appendChild(new Option("(no saved documents)", ""));
  } catch (err) {
    setStatus(`List failed: ${err}`);
  }
}

async function openEditor(key) {
  const def = EDITORS[key];
  if (!def) return;
  closeEditor(false);
  overlay.style.display = "flex";
  host.innerHTML = "";
  setStatus(`Loading ${def.label} editor...`);
  try {
    await ensureBabylon(def.file);
    const { engine, scene } = makePreviewScene();
    if (!def.create) {
      await showOwner(def).Show({ hostElement: host });
      active = { key, engine, scene, target: null, loadObs: null };
      setStatus(`${def.label} editor open (uses its built-in save)`);
      return;
    }
    const target = def.create(scene);
    const loadObs = new BABYLON.Observable();
    showOwner(def).Show({
      ...def.options(target, scene),
      hostElement: host,
      customSave: { label: "Save to project", action: editorSaveAction(key) },
      customLoadObservable: loadObs,
    });
    active = { key, engine, scene, target, loadObs };
    await refreshDocList(key);
    setStatus(`${def.label} editor open`);
  } catch (err) {
    console.error(err);
    setStatus(`Editor failed: ${err.message || err}`);
  }
}

async function saveFromOverlay() {
  try {
    if (!active?.target) throw new Error("open an editor first");
    const json = JSON.stringify(active.target.serialize());
    await saveDocument(active.key, json);
  } catch (err) {
    setStatus(`Save failed: ${err.message || err}`);
  }
}

async function loadSelected() {
  try {
    if (!active?.loadObs) throw new Error("open an editor first");
    const name = docList?.value;
    if (!name) throw new Error("choose a saved document");
    const root = projectRoot();
    if (!root) throw new Error("open a project first");
    const json = await invoke("editor_doc_load", { path: root, kind: active.key, name });
    active.loadObs.notifyObservers(JSON.parse(normalizeDocument(json)));
    setStatus(`Loaded ${name}`);
  } catch (err) {
    setStatus(`Load failed: ${err.message || err}`);
  }
}

function closeEditor(hide = true) {
  if (active) {
    try { active.scene.dispose(); active.engine.dispose(); } catch (_) { /* already gone */ }
    active = null;
  }
  host.innerHTML = "";
  if (hide) { overlay.style.display = "none"; setStatus(""); }
}

document.getElementById("btnEditors")?.addEventListener("click", () => {
  overlay.style.display = overlay.style.display === "flex" ? "none" : "flex";
});
document.getElementById("editorClose")?.addEventListener("click", () => closeEditor(true));
document.getElementById("editorSave")?.addEventListener("click", saveFromOverlay);
document.getElementById("editorLoad")?.addEventListener("click", loadSelected);
document.querySelectorAll("[data-editor]").forEach(btn => {
  btn.addEventListener("click", () => openEditor(btn.dataset.editor));
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && overlay.style.display === "flex") closeEditor(true);
});
