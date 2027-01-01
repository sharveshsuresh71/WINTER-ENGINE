// Debugger panel for the WINTER Engine editor.
// Connects to the V8 inspector backend (script-debugger.cjs) via the command bridge when running
// under Electron/Tauri. In the browser (standalone), falls back to client-side debugging using
// the browser's own debugging facilities.

const $ = (id) => document.getElementById(id);
const errText = (e) => (typeof e === "string" ? e : e?.message ?? String(e));

// Lazy bridge import: only available under Electron/Tauri; browser falls back to client-side debugging.
let bridgeInvoke = null;
let bridgeInvokeAttempted = false;
async function getInvoke() {
  if (bridgeInvokeAttempted) return bridgeInvoke;
  bridgeInvokeAttempted = true;
  try {
    const mod = await import("./bridge.js");
    bridgeInvoke = mod.invoke;
  } catch {
    bridgeInvoke = null;
  }
  return bridgeInvoke;
}

// State
let dbg = {
  session: null,
  connected: false,
  callFrames: [],
  scopes: [],
  breakpoints: [],
  watches: [],
  currentFrame: 0,
  paused: false,
};

async function showDebugger() {
  const dbgPanel = $("debugger");
  const aiPanel = $("aiAssistant");
  if (dbgPanel) dbgPanel.style.display = "flex";
  if (aiPanel) aiPanel.style.display = "none";
  if (!dbg.connected) await connectDebugger();
}

function hideDebugger() {
  const dbgPanel = $("debugger");
  if (dbgPanel) dbgPanel.style.display = "none";
}

async function connectDebugger() {
  if (dbg.connected) return;
  const invoker = await getInvoke();
  if (invoker) {
    dbg.connected = true;
    log("Debugger UI connected", "info");
    loadBreakpoints();
  } else {
    // Browser mode: client-side debugging only
    dbg.connected = true;
    log("Debugger UI (browser mode, client-side debugging)", "info");
    loadBreakpoints();
  }
}

function loadBreakpoints() {
  try {
    const stored = localStorage.getItem("winter-breakpoints");
    if (stored) {
      const bp = JSON.parse(stored);
      for (const bp of bp) {
        dbg.breakpoints.push({ file: bp.file, line: bp.line, condition: bp.condition, enabled: true });
      }
    }
  } catch (e) {
    log("Failed to load breakpoints: " + errText(e), "warn");
  }
}

function saveBreakpoints() {
  const bp = dbg.breakpoints.filter(b => b.enabled);
  localStorage.setItem("winter-breakpoints", JSON.stringify(bp));
}

// Breakpoint management
async function setBreakpoint(file, line, condition = "") {
  const invoker = await getInvoke();
  if (invoker) {
    const res = await invoker("script_debug_set_breakpoint", { file, line, condition });
    if (res.ok) {
      const bp = { file, line, condition, enabled: true };
      dbg.breakpoints.push(bp);
      saveBreakpoints();
      renderBreakpoints();
      log(`Breakpoint set at ${file}:${line}`, "info");
    } else {
      log("Failed to set breakpoint: " + (res.error || "unknown"), "error");
    }
  } else {
    // Browser mode: store breakpoint locally
    dbg.breakpoints.push({ file, line, condition, enabled: true });
    saveBreakpoints();
    renderBreakpoints();
    log(`Breakpoint set at ${file}:${line} (browser mode)`, "info");
  }
}

async function removeBreakpoint(file, line) {
  const invoker = await getInvoke();
  if (invoker) {
    await invoker("script_debug_remove_breakpoint", { file, line });
  }
  dbg.breakpoints = dbg.breakpoints.filter(bp => !(bp.file === file && bp.line === line));
  saveBreakpoints();
  renderBreakpoints();
}

async function clearAllBreakpoints() {
  const invoker = await getInvoke();
  if (invoker) {
    for (const bp of dbg.breakpoints) {
      if (bp.enabled) {
        await invoker("script_debug_remove_breakpoint", { line: bp.line });
      }
    }
  }
  dbg.breakpoints = [];
  saveBreakpoints();
  renderBreakpoints();
}

// Watch expressions
function addWatch() {
  const input = $("dbgWatch");
  const expr = input.value.trim();
  if (!expr) return;
  const id = Date.now();
  dbg.watches.push({ id, expression: expr, value: null });
  input.value = "";
  renderWatches();
}

function removeWatch(id) {
  dbg.watches = dbg.watches.filter(w => w.id !== id);
  renderWatches();
}

function clearWatches() {
  dbg.watches = [];
  renderWatches();
}

// Debug controls
async function sendCommand(cmd) {
  const invoker = await getInvoke();
  if (invoker) {
    try {
      await invoker("script_debug_control", { command: cmd });
    } catch (e) {
      log("Debug command failed: " + errText(e), "error");
    }
  } else {
    log("Debug command '" + cmd + "' not available in browser mode", "warn");
  }
}

function pause() { sendCommand("pause"); }
function resume() { sendCommand("resume"); }
function stepOver() { sendCommand("stepOver"); }
function stepInto() { sendCommand("stepInto"); }
function stepOut() { sendCommand("stepOut"); }

// Handle pause events from the backend (called when session reports pause)
function onPaused(info) {
  dbg.paused = true;
  dbg.callFrames = info.callFrames || [];
  dbg.scopes = info.scopes || [];
  dbg.currentFrame = 0;
  updateUI();
}

function onResumed() {
  dbg.paused = false;
  dbg.callFrames = [];
  dbg.scopes = [];
  updateUI();
}

// UI rendering
function updateUI() {
  renderCallStack();
  renderScopes();
  renderBreakpoints();
  renderWatches();
  updateButtons();
}

function updateButtons() {
  const paused = dbg.paused;
  const btnPause = $("btnPause");
  const btnResume = $("btnResume");
  const btnStepOver = $("btnStepOver");
  const btnStepInto = $("btnStepInto");
  const btnStepOut = $("btnStepOut");
  if (btnPause) btnPause.disabled = paused;
  if (btnResume) btnResume.disabled = !paused;
  if (btnStepOver) btnStepOver.disabled = !paused;
  if (btnStepInto) btnStepInto.disabled = !paused;
  if (btnStepOut) btnStepOut.disabled = !paused;
}

function renderCallStack() {
  const container = $("dbgCallStack");
  if (!container) return;
  if (!dbg.callFrames.length) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Not paused</div>';
    return;
  }
  container.innerHTML = dbg.callFrames.map((frame, idx) => `
    <div class="call-frame ${idx === dbg.currentFrame ? "selected" : ""}" data-index="${idx}" style="padding:4px 8px; cursor:pointer; ${idx === dbg.currentFrame ? 'background:var(--accent);color:white;' : ''}">
      <div style="font-weight:bold;">${frame.functionName || "(anonymous)"}</div>
      <div style="font-size:10px;color:var(--muted);">${frame.url || "unknown"}:${frame.userLine ?? frame.programLineNumber}:${frame.columnNumber || 0}</div>
    </div>
  `).join("");

  container.querySelectorAll(".call-frame").forEach(el => {
    el.addEventListener("click", () => {
      dbg.currentFrame = parseInt(el.dataset.index);
      renderScopes();
    });
  });
}

function renderScopes() {
  const container = $("dbgScopes");
  if (!container) return;
  const frame = dbg.callFrames[dbg.currentFrame];
  if (!frame || !frame.scopeChain) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No scopes available</div>';
    return;
  }
  let html = "";
  for (const scope of frame.scopeChain) {
    html += `<div style="margin-bottom:8px;"><strong>${scope.type}</strong><ul style="margin:4px 0 0 16px;padding:0;list-style:none;font-size:11px;">`;
    for (const [name, value] of Object.entries(scope.object || {})) {
      html += `<li>${name}: <span style="color:var(--accent);">${formatValue(value)}</span></li>`;
    }
    html += "</ul></div>";
  }
  container.innerHTML = html || '<div style="color:var(--muted);font-size:11px;padding:8px;">No variables</div>';
}

function formatValue(v) {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return `"${v}"`;
  if (typeof v === "object") {
    if (Array.isArray(v)) return `[${v.length}]`;
    return `{${Object.keys(v).length}}`;
  }
  return String(v);
}

function renderBreakpoints() {
  const container = $("dbgBreakpoints");
  if (!container) return;
  if (!dbg.breakpoints.length) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No breakpoints</div>';
    return;
  }
  container.innerHTML = dbg.breakpoints.map((bp, i) => `
    <div style="padding:4px 8px; border-bottom:1px solid var(--line); font-size:11px; display:flex; justify-content:space-between; align-items:center;">
      <div>
        <strong>${bp.file}</strong>:${bp.line}
        ${bp.condition ? `<span style="color:var(--accent); font-size:10px;"> if ${bp.condition}</span>` : ""}
      </div>
      <button onclick="toggleBreakpoint(${i})" style="padding:2px 6px; font-size:10px;">
        ${bp.enabled ? "Disable" : "Enable"}
      </button>
      <button onclick="removeBreakpoint('${bp.file.replace(/'/g, "\\'")}', ${bp.line})" style="padding:2px 6px; font-size:10px; color:var(--bad);">Remove</button>
    </div>
  `).join("");
}

function toggleBreakpoint(index) {
  const bp = dbg.breakpoints[index];
  bp.enabled = !bp.enabled;
  saveBreakpoints();
  renderBreakpoints();
}

function renderWatches() {
  const container = $("dbgWatches");
  if (!container) return;
  if (!dbg.watches.length) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No watches</div>';
    return;
  }
  container.innerHTML = dbg.watches.map(w => `
    <div style="padding:4px 8px; border-bottom:1px solid var(--line); font-size:11px; display:flex; justify-content:space-between; align-items:center;">
      <div>
        <strong>${w.expression}</strong>: <span style="color:var(--accent);">${w.value !== null ? w.value : "..."}</span>
      </div>
      <button onclick="removeWatch(${w.id})" style="padding:2px 6px; font-size:10px; color:var(--bad);">Remove</button>
    </div>
  `).join("");
}

export {
  showDebugger,
  hideDebugger,
  connectDebugger,
  setBreakpoint,
  removeBreakpoint,
  clearAllBreakpoints,
  addWatch,
  removeWatch,
  clearWatches,
  pause,
  resume,
  stepOver,
  stepInto,
  stepOut,
  onPaused,
  onResumed,
  updateUI,
  renderBreakpoints,
  renderWatches,
  dbg,
};
