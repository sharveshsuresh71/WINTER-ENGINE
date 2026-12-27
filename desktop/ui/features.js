// Tools panel for the backend features: backup and restore, project archives, crash recovery,
// environment settings, asset placement, terrain, gameplay saves, scripts, and diagnostics.
// It talks to the backend only through the editor's command bridge (window.__TAURI__.core.invoke),
// and it uses textContent for anything it shows, so project data is never parsed as HTML.
const call = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const current = { root: null, scenePath: null };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "style") node.style.cssText = value;
    else if (key.startsWith("on")) node[key] = value;
    else node[key] = value;
  }
  for (const child of children) node.append(child);
  return node;
}
const field = (label, input) => el("label", { style: "display:flex;gap:6px;align-items:center;margin:2px 0;" }, el("span", { textContent: label, style: "min-width:110px;" }), input);
const input = (props = {}) => el("input", { style: "flex:1;min-width:0;", ...props });
const button = (text, onclick) => el("button", { textContent: text, onclick, style: "margin:3px 0;" });
const section = (title, ...children) => el("div", { style: "border-top:1px solid #333;padding:6px 0;" }, el("strong", { textContent: title }), ...children);

const out = el("pre", { id: "toolsOut", textContent: "", style: "max-height:140px;overflow:auto;background:#111;color:#ddd;padding:6px;margin:4px 0;font-size:11px;white-space:pre-wrap;" });
const show = (value) => { out.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2); };
const reload = () => window.dispatchEvent(new Event("winter:reload"));
const need = () => { if (!current.root) throw new Error("open a project first"); return current.root; };

async function run(label, fn) {
  try {
    const result = await fn();
    show(`${label}: ok\n${typeof result === "undefined" ? "" : JSON.stringify(result, null, 2)}`);
    return result;
  } catch (err) {
    show(`${label} failed: ${err && err.message ? err.message : err}`);
    return undefined;
  }
}

// ---- controls ----
const bkDest = input({ placeholder: "backup file, e.g. /home/you/MyGame.zip" });
const bkZip = input({ placeholder: "backup or archive file to restore" });
const bkFolder = input({ placeholder: "new folder to restore into" });
const envShadows = el("input", { type: "checkbox" });
const envQuality = el("select", {}, ...["low", "medium", "high"].map((q) => el("option", { value: q, textContent: q })));
const envBloom = input({ type: "number", step: "0.05", min: "0", max: "1", value: "0" });
const envExposure = input({ type: "number", step: "0.1", min: "0.1", max: "8", value: "1" });
const envTone = el("select", {}, ...["none", "aces", "reinhard"].map((t) => el("option", { value: t, textContent: t })));
const envLight = input({ type: "number", step: "0.1", min: "0", max: "10", value: "1" });
const assetSel = el("select", { style: "flex:1;" });
const tName = input({ value: "Ground" });
const tSize = input({ value: "40", type: "number" });
const tRes = input({ value: "32", type: "number" });
const tHeight = input({ value: "3", type: "number" });
const tSeed = input({ value: "1", type: "number" });
const slot = input({ value: "slot1" });
const scriptBox = el("textarea", { rows: 5, style: "width:100%;font-family:monospace;font-size:11px;", value: "function update(state, log) {\n  state.flags.visited = true;\n  log('script ran');\n  return state;\n}" });
const recoveryBox = el("div", { id: "toolsRecovery", style: "display:none;background:#5a3b00;color:#fff;padding:6px;margin:4px 0;" });

function buildPanel() {
  const panel = el("section", { id: "toolsPanel", className: "panel", style: "padding:6px;overflow:auto;" },
    el("h2", { textContent: "Tools" }),
    recoveryBox,
    section("Backup and archives",
      field("Backup to", bkDest),
      button("Back up project", () => run("Backup", () => call("project_backup", { path: need(), dest: bkDest.value }))),
      field("Restore from", bkZip),
      field("Into folder", bkFolder),
      button("Restore backup", () => run("Restore", () => call("project_restore", { zip: bkZip.value, dest: bkFolder.value }))),
      button("Export archive", () => run("Archive export", () => call("project_archive_export", { path: need(), dest: bkDest.value }))),
      button("Open archive", () => run("Archive open", () => call("project_archive_open", { zip: bkZip.value, dest: bkFolder.value })))
    ),
    section("Environment",
      field("Shadows", envShadows), field("Shadow quality", envQuality), field("Bloom", envBloom),
      field("Exposure", envExposure), field("Tone map", envTone), field("Light intensity", envLight),
      button("Apply environment", () => run("Environment", async () => {
        const res = await call("scene_set_environment", { path: need(), scene: current.scenePath, environment: {
          light: { intensity: Number(envLight.value) },
          shadows: { enabled: envShadows.checked, quality: envQuality.value },
          postProcess: { bloom: Number(envBloom.value), exposure: Number(envExposure.value), tonemap: envTone.value },
        } });
        reload();
        return res;
      }))
    ),
    section("Assets and terrain",
      field("Asset", assetSel),
      button("Place asset at origin", () => run("Place asset", async () => {
        if (!assetSel.value) throw new Error("choose an asset");
        await call("scene_place_asset", { path: need(), scene: current.scenePath, asset: assetSel.value, position: [0, 0, 0] });
        reload();
        return assetSel.value;
      })),
      field("Terrain name", tName), field("Size (m)", tSize), field("Resolution", tRes), field("Height (m)", tHeight), field("Seed", tSeed),
      button("Add terrain", () => run("Terrain", async () => {
        await call("terrain_add", { path: need(), scene: current.scenePath, name: tName.value, definition: {
          size: [Number(tSize.value), Number(tSize.value)], resolution: Number(tRes.value), height: Number(tHeight.value), seed: Number(tSeed.value),
        } });
        reload();
        return "terrain added";
      }))
    ),
    section("Gameplay and scripts",
      field("Save slot", slot),
      button("List saves", () => run("Saves", () => call("gameplay_save_list", { path: need() }))),
      scriptBox,
      button("Run script (sandboxed)", () => run("Script", () => call("script_run", { source: scriptBox.value, state: { formatVersion: 1, checkpoint: null, inventory: {}, quests: {}, flags: {} } })))
    ),
    section("Diagnostics",
      button("Show diagnostics", () => run("Diagnostics", () => call("diagnostics_snapshot", {}))),
      button("Write crash report (test)", () => run("Crash report", () => call("crash_report_write", { message: "test crash from the Tools panel", context: "tools" }))),
      out
    )
  );
  const anchor = document.getElementById("console");
  if (anchor) anchor.before(panel); else document.body.append(panel);
}

async function refreshAssets() {
  assetSel.replaceChildren();
  try {
    const list = await call("asset_details", { path: need() });
    for (const a of list.filter((x) => x.kind === "mesh" || x.kind === "texture" || x.kind === "audio")) {
      assetSel.append(el("option", { value: a.path, textContent: `${a.path} (${a.kind})` }));
    }
  } catch { /* no project open */ }
}

// ---- crash recovery ----
function showRecovery(snapshot) {
  recoveryBox.replaceChildren();
  recoveryBox.style.display = "block";
  recoveryBox.append(
    el("div", { textContent: `Unsaved work from ${snapshot.savedAt} was found after an unexpected exit.` }),
    button("Restore unsaved work", async () => {
      await run("Restore", async () => {
        await call("scene_save", { path: current.root, scene: current.scenePath, data: JSON.parse(snapshot.scene) });
        return "restored";
      });
      recoveryBox.style.display = "none";
      reload();
    }),
    button("Discard", async () => {
      await call("recovery_discard", { path: current.root, scene: current.scenePath }).catch(() => {});
      recoveryBox.style.display = "none";
    })
  );
}

window.addEventListener("winter:project", async (e) => {
  current.root = e.detail.root;
  current.scenePath = e.detail.scenePath;
  await call("session_begin", { path: current.root }).catch(() => {});
  startHeartbeat();
  const snapshot = await call("recovery_check", { path: current.root, scene: current.scenePath }).catch(() => null);
  if (snapshot) showRecovery(snapshot);
  refreshAssets();
});

let recoveryTimer = null;
window.addEventListener("winter:dirty", (e) => {
  const { root, scenePath, scene } = e.detail;
  if (!root || !scenePath || !scene) return;
  current.root = root;
  current.scenePath = scenePath;
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(() => {
    call("recovery_write", { path: root, scene: scenePath, data: JSON.stringify(scene) }).catch(() => {});
  }, 2000);
});

// The session heartbeat tells a later open that this editor is still running. Without it, a crashed
// editor whose process id was reused would look alive. The timer stops when the page is hidden.
let heartbeatTimer = null;
function startHeartbeat() {
  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (current.root) call("session_touch", { path: current.root }).catch(() => {});
  }, 10000);
}

window.addEventListener("pagehide", () => {
  clearInterval(heartbeatTimer);
  if (current.root) call("session_end", { path: current.root }).catch(() => {});
});

buildPanel();
