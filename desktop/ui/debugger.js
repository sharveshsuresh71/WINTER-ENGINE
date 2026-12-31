// Debugger panel for the WINTER Engine editor.
// Connects to the V8 inspector backend (script-debugger.cjs) via the command bridge.

const $ = (id) => document.getElementById(id);
const errText = (e) => (typeof e === "string" ? e : e?.message ?? String(e));

// State
let dbg = {
  session: null,
  connected: false,
  callFrames: [],
  scopes: [],
  breakpoints: [],
  watches: [],
  currentFrame: 0,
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
  // No persistent session until script_debug_start is called
  dbg.connected = true;
  log("Debugger UI connected", "info");
  loadBreakpoints();
}

function loadBreakpoints() {
  try {
    const stored = localStorage.getItem("winter-breakpoints");
    if (stored) {
      const bp = JSON.parse(stored);
      for (const bp of bp) {
        // Breakpoints are sent to backend when session starts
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
  const res = await invoke("script_debug_set_breakpoint", { line });
  if (res.ok) {
    const bp = { file, line, condition, enabled: true };
    dbg.breakpoints.push(bp);
    saveBreakpoints();
    renderBreakpoints();
    log(`Breakpoint set at ${file}:${line}`, "info");
  } else {
    log("Failed to set breakpoint: " + (res.error || "unknown"), "error");
  }
}

async function removeBreakpoint(file, line) {
  await invoke("script_debug_remove_breakpoint", { line });
  dbg.breakpoints = dbg.breakpoints.filter(bp => !(bp.file === file && bp.line === line));
  saveBreakpoints();
  renderBreakpoints();
}

async function clearAllBreakpoints() {
  for (const bp of dbg.breakpoints) {
    if (bp.enabled) {
      await invoke("script_debug_remove_breakpoint", { line: bp.line });
    }
  }
  dbg.breakpoints = [];
  saveBreakpoints();
  renderBreakpoints();
}

// Watch expressions
function addWatch(expression) {
  const id = Date.now();
  dbg.watches.push({ id, expression, value: null });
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
  try {
    await invoke("script_debug_control", { command: cmd });
  } catch (e) {
    log("Debug command failed: " + errText(e), "error");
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
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No breakpoints set</div>';
    return;
  }
  container.innerHTML = dbg.breakpoints.map(bp => `
    <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;cursor:pointer;" data-file="${bp.file}" data-line="${bp.line}">
      <input type="checkbox" ${bp.enabled ? "checked" : ""} onchange="debuggerUI.toggleBreakpoint('${bp.file}', ${bp.line}, this.checked)">
      <span style="font-family:monospace;font-size:11px;">${bp.file}:${bp.line}</span>
      ${bp.condition ? `<span style="color:var(--muted);font-size:10px;">if ${bp.condition}</span>` : ""}
      <button onclick="debuggerUI.removeBreakpoint('${bp.file}', ${bp.line})" style="margin-left:auto;padding:0 6px;background:none;border:none;color:var(--bad);cursor:pointer;">x</button>
    </div>
  `).join("");
}

function toggleBreakpoint(file, line, enabled) {
  const bp = dbg.breakpoints.find(b => b.file === file && b.line === line);
  if (bp) {
    bp.enabled = enabled;
    if (enabled) setBreakpoint(bp.file, bp.line, bp.condition);
    else removeBreakpoint(bp.file, bp.line);
  }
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

async function evaluateWatch(watch) {
  try {
    const res = await invoke("script_debug_evaluate", { expression: watch.expression, frameIndex: 0 });
    watch.value = res.value;
    watch.type = res.type;
    watch.error = null;
  } catch (e) {
    watch.error = String(e);
    watch.value = null;
  }
  renderWatches();
}

function renderWatches() {
  const container = $("dbgWatches");
  if (!container) return;
  if (!dbg.watches.length) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No watch expressions</div>';
    return;
  }
  container.innerHTML = dbg.watches.map(w => `
    <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;">
      <span style="font-family:monospace;font-size:11px;flex:1;">${w.expression}</span>
      <span style="color:${w.error ? "var(--bad)" : "var(--accent)"};font-family:monospace;font-size:11px;white-space:pre-wrap;">${w.error ? w.error : (w.value ?? "undefined")}</span>
      <button onclick="debuggerUI.removeWatch(${w.id})" style="padding:0 6px;background:none;border:none;color:var(--bad);cursor:pointer;">x</button>
    </div>
  `).join("");
}

// Breakpoint UI handlers
async function setBreakpointFromUI() {
  const input = $("dbgBreakpoint");
  const text = input.value.trim();
  if (!text) return;
  const match = text.match(/^([^:]+):(\d+)$/);
  if (!match) { log("Breakpoint format: file.js:line", "warn"); return; }
  const [, file, line] = match;
  await setBreakpoint(file, parseInt(match[2]));
  $("dbgBreakpoint").value = "";
}

// Global UI object for inline handlers
const debuggerUI = {
  setBreakpoint: setBreakpointFromUI,
  removeBreakpoint,
  toggleBreakpoint,
  addWatch,
  removeWatch,
  clearWatches,
  clearAllBreakpoints,
};

function initDebugger() {
  // UI event handlers
  $("btnCloseDbg")?.addEventListener("click", hideDebugger);
  $("btnPause")?.addEventListener("click", pause);
  $("btnResume")?.addEventListener("click", resume);
  $("btnStepOver")?.addEventListener("click", stepOver);
  $("btnStepInto")?.addEventListener("click", stepInto);
  $("btnStepOut")?.addEventListener("click", stepOut);
  $("btnSetBreakpoint")?.addEventListener("click", setBreakpointFromUI);
  $("btnClearBreakpoints")?.addEventListener("click", clearAllBreakpoints);
  $("btnAddWatch")?.addEventListener("click", addWatch);
  $("btnClearWatches")?.addEventListener("click", clearWatches);
  $("dbgBreakpoint")?.addEventListener("keydown", (e) => { if (e.key === "Enter") setBreakpointFromUI(); });
  $("dbgWatch")?.addEventListener("keydown", (e) => { if (e.key === "Enter") addWatch(); });
  
  // Make UI globally accessible for inline handlers
  window.debuggerUI = debuggerUI;
  
  loadBreakpoints();
}

// Export for module usage
export { showDebugger, hideDebugger, initDebugger };