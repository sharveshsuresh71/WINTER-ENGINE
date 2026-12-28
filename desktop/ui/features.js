// Tools panel for the backend features: backup and restore, project archives, crash recovery,
// environment settings, asset placement, terrain, gameplay saves, scripts, physics diagnostics and
// editor diagnostics. It talks to the backend only through the editor's command bridge (bridge.js),
// and it uses textContent for anything it shows, so project data is never parsed as HTML.
import { invoke as call } from "./bridge.js";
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
const tName = input({ value: "Ground" });
const tSize = input({ value: "40", type: "number" });
const tRes = input({ value: "32", type: "number" });
const tHeight = input({ value: "3", type: "number" });
const tSeed = input({ value: "1", type: "number" });
const slot = input({ value: "slot1" });
const scriptBox = el("textarea", { rows: 5, style: "width:100%;font-family:monospace;font-size:11px;", value: "function update(state, log) {\n  state.flags.visited = true;\n  log('script ran');\n  return state;\n}" });
const recoveryBox = el("div", { id: "toolsRecovery", style: "display:none;background:#5a3b00;color:#fff;padding:6px;margin:4px 0;" });

// ---- physics diagnostics ---------------------------------------------------------------------------
// Live view of the running Play session: world counts, event queue, collected physics errors,
// contact pairs and step timing. Read from the editor's own hook (window.winterEditor.physics),
// which is in this page, so no backend command is involved.
const physStats = el("pre", { id: "physStats", textContent: "Not playing. Press Play to collect live physics data.", style: "max-height:160px;overflow:auto;background:#111;color:#ddd;padding:6px;margin:4px 0;font-size:11px;white-space:pre-wrap;" });
const physAuto = el("input", { type: "checkbox", checked: true });

function renderPhysics() {
  const hook = window.winterEditor && typeof window.winterEditor.physics === "function" ? window.winterEditor.physics() : null;
  if (!hook) {
    physStats.textContent = "The editor hook is not ready yet.";
    return;
  }
  if (!hook.playing) {
    physStats.textContent = hook.lastError
      ? `Physics last failed: ${hook.lastError.message}\n(${hook.lastError.at})`
      : "Not playing. Press Play to collect live physics data.";
    physStats.style.color = hook.lastError ? "#e0686b" : "#ddd";
    return;
  }
  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  const lines = [];
  lines.push(`Bodies: ${hook.bodies}   Constraints: ${hook.constraints}   Grounded: ${hook.grounded}`);
  lines.push(`WASM heap: ${mb(hook.wasmHeapBytes)}`);
  if (hook.eventStats) lines.push(`Events queued: ${hook.eventStats.queued}   dropped: ${hook.eventStats.dropped} (critical ${hook.eventStats.droppedCritical})`);
  if (hook.physicsStepMs) lines.push(`Physics step: avg ${hook.physicsStepMs.average.toFixed(2)} ms   max ${hook.physicsStepMs.max.toFixed(2)} ms   (${hook.physicsStepMs.count} steps)`);
  if (hook.constraintList && hook.constraintList.length) {
    lines.push("Constraints:");
    for (const c of hook.constraintList) lines.push(`  ${c.entityName} --${c.kind}--> ${c.targetName}`);
  }
  if (hook.contacts && hook.contacts.length) {
    lines.push("Contacts (top pairs):");
    for (const p of hook.contacts) lines.push(`  ${p.a} <-> ${p.b}: ${p.count}`);
  }
  if (hook.errors && hook.errors.length) {
    lines.push(`Physics errors (${hook.errors.length}):`);
    for (const err of hook.errors.slice(-5)) lines.push(`  step ${err.step} [${err.phase}]: ${err.message}`);
  }
  if (hook.failed) lines.push("!! The simulation failed; Play stops and the errors above stay readable.");
  physStats.textContent = lines.join("\n");
  physStats.style.color = hook.errors && hook.errors.length ? "#e0686b" : "#ddd";
}

setInterval(() => { if (physAuto.checked) renderPhysics(); }, 700);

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
    section("Terrain",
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
    section("Physics",
      physStats,
      field("Auto-refresh", physAuto),
      button("Refresh now", () => renderPhysics()),
      button("Physics report", () => show(window.winterEditor && window.winterEditor.physics ? window.winterEditor.physics() : { error: "editor hook not ready" }))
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
