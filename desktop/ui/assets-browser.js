// Asset browser: folders, search, kind filter, metadata with checksum, scene usage, texture preview,
// import through the native file dialog, place into the scene, and drag-to-viewport. It talks to the
// backend only through the editor's command bridge (window.__TAURI__), and uses textContent for
// anything it shows, so project data is never parsed as HTML.
const call = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const DRAG_TYPE = "application/x-winter-asset";
const KINDS = ["all", "mesh", "texture", "audio", "animation", "other"];

const st = { root: null, scenePath: null, assets: [], usage: {}, folder: "*", query: "", kind: "all", selected: null, previewUrl: null };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "style") node.style.cssText = value;
    else node[key] = value;
  }
  for (const child of children) node.append(child);
  return node;
}

const toolbarFolder = el("select", { id: "abFolder" });
const toolbarKind = el("select", { id: "abKind" }, ...KINDS.map((k) => el("option", { value: k, textContent: k })));
const toolbarSearch = el("input", { id: "abSearch", type: "search", placeholder: "search assets", style: "flex:1;min-width:0;" });
const countLabel = el("span", { id: "abCount", style: "color:#8c99ab;" });
const list = el("ul", { id: "abList", style: "list-style:none;margin:0;padding:0;max-height:160px;overflow:auto;border:1px solid #333;" });
const detail = el("pre", { id: "abDetail", style: "white-space:pre-wrap;font-size:11px;margin:4px 0;max-height:120px;overflow:auto;" });
const preview = el("img", { id: "abPreview", alt: "", style: "max-width:100%;max-height:120px;display:none;background:#111;" });
const message = el("div", { id: "abMessage", style: "color:#e7b35a;min-height:14px;" });
const placeButton = el("button", { id: "abPlace", textContent: "Place at origin", disabled: true });
const importButton = el("button", { id: "abImport", textContent: "Import asset..." });
const refreshButton = el("button", { id: "abRefresh", textContent: "Refresh" });

const panel = el("section", { id: "assetsPanel", className: "panel", style: "padding:6px;overflow:auto;" },
  el("h2", { textContent: "Assets" }),
  el("div", { style: "display:flex;gap:4px;align-items:center;flex-wrap:wrap;" }, toolbarFolder, toolbarKind, toolbarSearch),
  el("div", { style: "display:flex;gap:6px;align-items:center;margin:4px 0;" }, countLabel, refreshButton, importButton),
  list, detail, preview, message,
  el("div", { style: "display:flex;gap:6px;margin-top:4px;" }, placeButton),
  el("div", { style: "color:#8c99ab;font-size:11px;margin-top:4px;", textContent: "Drag a row onto the viewport to place it at the origin, or double-click a row." })
);

function fail(err) {
  message.textContent = err && err.message ? err.message : String(err);
}
function clearMessage() { message.textContent = ""; }

// The folder list is built from the assets on disk, so new folders show up after a refresh.
function folders() {
  const set = new Set(st.assets.map((a) => a.folder));
  return [...set].sort((a, b) => a.localeCompare(b));
}

function visibleAssets() {
  const q = st.query.trim().toLowerCase();
  return st.assets.filter((a) =>
    (st.folder === "*" || a.folder === st.folder) &&
    (st.kind === "all" || a.kind === st.kind) &&
    (q === "" || a.name.toLowerCase().includes(q) || a.path.toLowerCase().includes(q))
  );
}

function renderFolders() {
  const previous = toolbarFolder.value || "*";
  toolbarFolder.replaceChildren(
    el("option", { value: "*", textContent: "all folders" }),
    ...folders().map((f) => el("option", { value: f, textContent: f === "" ? "assets/ (root)" : f }))
  );
  toolbarFolder.value = [...toolbarFolder.options].some((o) => o.value === previous) ? previous : "*";
  st.folder = toolbarFolder.value;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function renderList() {
  const rows = visibleAssets();
  countLabel.textContent = `${rows.length} of ${st.assets.length}`;
  list.replaceChildren(...rows.map((a) => {
    const row = el("li", {
      draggable: true,
      style: `padding:3px 6px;cursor:pointer;display:flex;gap:8px;${st.selected === a.path ? "background:#2d4a6e;" : ""}`,
    },
    el("span", { textContent: a.name, style: "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" }),
    el("span", { textContent: a.kind, style: "color:#8c99ab;" }),
    el("span", { textContent: formatBytes(a.bytes), style: "color:#8c99ab;" }));
    row.dataset.path = a.path;
    row.addEventListener("click", () => select(a.path));
    row.addEventListener("dblclick", () => place(a.path));
    row.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData(DRAG_TYPE, a.path);
      e.dataTransfer.setData("text/plain", a.path);
      e.dataTransfer.effectAllowed = "copy";
    });
    return row;
  }));
  if (rows.length === 0) list.append(el("li", { textContent: "No assets match.", style: "padding:6px;color:#8c99ab;" }));
}

function assetFor(path) { return st.assets.find((a) => a.path === path) ?? null; }

// Changes only the highlight. Rebuilding the rows here would replace the element under the pointer,
// so a double-click (two clicks on the same row) would never reach the row's dblclick handler.
function paintSelection() {
  for (const row of list.querySelectorAll("li[data-path]")) {
    row.style.background = row.dataset.path === st.selected ? "#2d4a6e" : "";
  }
}

async function select(path) {
  st.selected = path;
  clearMessage();
  paintSelection();
  const a = assetFor(path);
  placeButton.disabled = !a || !["mesh", "texture", "audio"].includes(a.kind);
  if (!a) { detail.textContent = ""; preview.style.display = "none"; return; }
  const used = st.usage[a.path] ?? [];
  detail.textContent = [
    `path: ${a.path}`,
    `kind: ${a.kind}`,
    `size: ${formatBytes(a.bytes)} (${a.bytes} bytes)`,
    `sha256: ${a.sha256}`,
    used.length ? `used by: ${used.join(", ")}` : "used by: no scene (unused)",
    a.kind === "audio" || a.kind === "mesh" ? "" : null,
  ].filter((line) => line !== null).join("\n");
  await showPreview(a);
}

async function showPreview(a) {
  if (st.previewUrl) { URL.revokeObjectURL(st.previewUrl); st.previewUrl = null; }
  preview.style.display = "none";
  if (a.kind !== "texture" || !st.root) return;
  try {
    const bytes = await call("asset_read", { path: st.root, asset: a.path });
    const type = a.path.endsWith(".png") ? "image/png" : a.path.endsWith(".webp") ? "image/webp" : "image/jpeg";
    st.previewUrl = URL.createObjectURL(new Blob([bytes], { type }));
    // Only show the preview for the row that is still selected, in case the selection moved on.
    if (st.selected === a.path) { preview.src = st.previewUrl; preview.style.display = "block"; }
  } catch (err) {
    fail(err);
  }
}

async function refresh() {
  if (!st.root) {
    st.assets = []; st.usage = {};
    renderFolders(); renderList();
    countLabel.textContent = "open a project";
    return;
  }
  try {
    st.assets = await call("asset_tree", { path: st.root });
    st.usage = await call("asset_usage", { path: st.root });
    renderFolders();
    renderList();
    if (st.selected && assetFor(st.selected)) await select(st.selected);
    clearMessage();
  } catch (err) {
    fail(err);
  }
}

async function place(path) {
  clearMessage();
  try {
    if (!st.root || !st.scenePath) throw new Error("open a project first");
    const a = assetFor(path);
    if (!a || !["mesh", "texture", "audio"].includes(a.kind)) throw new Error(`${path} cannot be placed`);
    await call("scene_place_asset", { path: st.root, scene: st.scenePath, asset: path, position: [0, 0, 0] });
    window.dispatchEvent(new Event("winter:reload"));
    await refresh();
  } catch (err) {
    fail(err);
  }
}

async function importFromDialog() {
  clearMessage();
  try {
    if (!st.root) throw new Error("open a project first");
    const result = await window.__TAURI__.dialog.showOpenDialog({ properties: ["openFile"], title: "Import asset" });
    if (!result || result.canceled || !result.filePaths || !result.filePaths[0]) return;
    const rel = await call("asset_import", { path: st.root, source: result.filePaths[0] });
    await refresh();
    select(rel);
  } catch (err) {
    fail(err);
  }
}

toolbarFolder.addEventListener("change", () => { st.folder = toolbarFolder.value; renderList(); });
toolbarKind.addEventListener("change", () => { st.kind = toolbarKind.value; renderList(); });
toolbarSearch.addEventListener("input", () => { st.query = toolbarSearch.value; renderList(); });
refreshButton.addEventListener("click", refresh);
importButton.addEventListener("click", importFromDialog);
placeButton.addEventListener("click", () => { if (st.selected) place(st.selected); });

// Drop a browser row onto the viewport to place it. Placement is at the origin: the editor does not
// pick a point under the cursor yet, so the drop only tells which asset to place.
const view = document.getElementById("view");
if (view) {
  view.addEventListener("dragover", (e) => {
    if (e.dataTransfer && [...e.dataTransfer.types].includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
  });
  view.addEventListener("drop", (e) => {
    const path = e.dataTransfer && e.dataTransfer.getData(DRAG_TYPE);
    if (!path) return;
    e.preventDefault();
    place(path);
  });
}

window.addEventListener("winter:project", (e) => {
  st.root = e.detail.root;
  st.scenePath = e.detail.scenePath;
  st.selected = null;
  refresh();
});
window.addEventListener("winter:reload", () => { if (st.root) refresh(); });

// Mount the panel next to the Tools panel, above the console.
const anchor = document.getElementById("console");
if (anchor) anchor.before(panel); else document.body.append(panel);
renderFolders();
renderList();

// Exposed for the browser test, read-only.
window.winterAssets = {
  rows: () => visibleAssets().map((a) => a.path),
  selected: () => st.selected,
  detailText: () => detail.textContent,
  folders: () => [...toolbarFolder.options].map((o) => o.value),
  count: () => countLabel.textContent,
};
