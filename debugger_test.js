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

function showDebugger() {
  const dbgPanel = $("debugger");
  const aiPanel = $("aiAssistant");
  if (dbgPanel) dbgPanel.style.display = "flex";
  if (aiPanel) aiPanel.style.display = "none";
  if (!dbg.connected) connectDebugger();
}

function hideDebugger() {
  const dbgPanel = $("debugger");
  if (dbgPanel) dbgPanel.style.display = "none";
}

function connectDebugger() {
  if (dbg.connected) return;
  dbg.session = new DebuggerSession();
  dbg.connected = true;
  log("Debugger connected", "info");
}

class DebuggerSession {
  constructor() {
    this.sessionId = null;
    this.paused = false;
    this.callFrames = [];
    this.scopes = [];
    this.breakpoints = new Map();
    this.watches = [];
    this.nextBreakpointId = 1;
    this.nextWatchId = 1;
    
    this.session = new ScriptDebugSession();
    this.session.onPaused = (info) => this.onPaused(info);
    this.session.run();
    
    // Load existing breakpoints from storage
    this.loadBreakpoints();
  }

  async loadBreakpoints() {
    try {
      const stored = localStorage.getItem("winter-breakpoints");
      if (stored) {
        const bp = JSON.parse(stored);
        for (const bp of bp) {
          this.setBreakpoint(bp.file, bp.line, bp.condition);
        }
      } catch (e) {
        log("Failed to load breakpoints: " + errText(e), "warn");
      }
    }
  }

  saveBreakpoints() {
    const bp = Array.from(this.breakpoints.values());
    localStorage.setItem("winter-breakpoints", JSON.stringify(bp));
  }

  // Breakpoint management
  async setBreakpoint(file, line, condition = "") {
    const id = this.nextBreakpointId++;
    const bp = { id, file, line, condition, enabled: true };
    this.breakpoints.set(`${file}:${line}`, { id, file, line, condition, enabled: true });
    
    const res = await invoke("script_debug_set_breakpoint", { file, line, condition });
    if (res.ok) {
      this.breakpoints.set(`${file}:${line}`, { ...bp, id: res.breakpointId || id });
      this.saveBreakpoints();
      this.renderBreakpoints();
      log(`Breakpoint set at ${file}:${line}`, "info");
    } else {
      log("Failed to set breakpoint: " + (res.error || "unknown"), "error");
    }
  }

  async removeBreakpoint(file, line) {
    const key = `${file}:${line}`;
    const bp = this.breakpoints.get(key);
    if (bp) {
      await invoke("script_debug_remove_breakpoint", { breakpointId: bp.id });
      this.breakpoints.delete(key);
      this.saveBreakpoints();
      this.renderBreakpoints();
    }
  }

  async clearAllBreakpoints() {
    for (const bp of this.breakpoints.values()) {
      await invoke("script_debug_remove_breakpoint", { breakpointId: bp.id });
    }
    this.breakpoints.clear();
    this.saveBreakpoints();
    this.renderBreakpoints();
  }

  // Watch expressions
  addWatch(expression) {
    const id = this.nextWatchId++;
    this.watches.push({ id, expression, value: null });
    this.renderWatches();
  }

  removeWatch(id) {
    this.watches = this.watches.filter(w => w.id !== id);
    this.renderWatches();
  }

  clearWatches() {
    this.watches = [];
    this.renderWatches();
  }

  // Debug controls
  pause() { this.sendCommand("pause"); }
  resume() { this.sendCommand("resume"); }
  stepOver() { this.sendCommand("stepOver"); }
  stepInto() { this.sendCommand("stepInto"); }
  stepOut() { this.sendCommand("stepOut"); }

  sendCommand(cmd) {
    invoke("script_debug_control", { command: cmd }).catch(e => log("Debug command failed: " + errText(e), "error"));
  }

  // Handle pause events from the backend
  onPaused(info) {
    this.paused = true;
    this.callFrames = info.callFrames || [];
    this.scopes = info.scopes || [];
    this.currentFrame = 0;
    this.updateUI();
  }

  // UI rendering
  updateUI() {
    this.renderCallStack();
    this.renderScopes();
    this.renderBreakpoints();
    this.renderWatches();
    this.updateButtons();
  }

  updateButtons() {
    const paused = this.paused;
    $("btnPause").disabled = paused;
    $("btnResume").disabled = !paused;
    $("btnStepOver").disabled = !paused;
    $("btnStepInto").disabled = !paused;
    $("btnStepOut").disabled = !paused;
  }

  renderCallStack() {
    const container = $("dbgCallStack");
    if (!container) return;
    if (!this.callFrames.length) {
      container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Not paused</div>';
      return;
    }
    container.innerHTML = this.callFrames.map((frame, idx) => `
      <div class="call-frame ${idx === this.currentFrame ? "selected" : ""}" data-index="${idx}" style="padding:4px 8px; cursor:pointer; ${idx === this.currentFrame ? 'background:var(--accent);color:white;' : ''}">
        <div style="font-weight:bold;">${frame.functionName || "(anonymous)"}</div>
        <div style="font-size:10px;color:var(--muted);">${frame.url || "unknown"}:${frame.lineNumber}:${frame.columnNumber}</div>
      </div>
    `).join("");
    
    container.querySelectorAll(".call-frame").forEach(el => {
      el.addEventListener("click", () => {
        this.currentFrame = parseInt(el.dataset.index);
        this.renderScopes();
      });
    });
  }

  renderScopes() {
    const container = $("dbgScopes");
    if (!container) return;
    const frame = this.callFrames[this.currentFrame];
    if (!frame || !frame.scopeChain) {
      container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No scopes available</div>';
      return;
    }
    let html = "";
    for (const scope of frame.scopeChain) {
      html += `<div style="margin-bottom:8px;"><strong>${scope.type}</strong><ul style="margin:4px 0 0 16px;padding:0;list-style:none;font-size:11px;">`;
      for (const [name, value] of Object.entries(scope.object || {})) {
        html += `<li>${name}: <span style="color:var(--accent);">${this.formatValue(value)}</span></li>`;
      }
      html += "</ul></div>";
    }
    container.innerHTML = html || '<div style="color:var(--muted);font-size:11px;padding:8px;">No variables</div>';
  }

  formatValue(v) {
    if (v === null) return "null";
    if (v === undefined) return "undefined";
    if (typeof v === "string") return `"${v}"`;
    if (typeof v === "object") {
      if (Array.isArray(v)) return `[${v.length}]`;
      return `{${Object.keys(v).length}}`;
    }
    return String(v);
  }

  renderBreakpoints() {
    const container = $("dbgBreakpoints");
    if (!container) return;
    if (!this.breakpoints.size) {
      container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No breakpoints set</div>';
      return;
    }
    container.innerHTML = Array.from(this.breakpoints.values()).map(bp => `
      <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;cursor:pointer;" data-file="${bp.file}" data-line="${bp.line}">
        <input type="checkbox" ${bp.enabled ? "checked" : ""} onchange="debuggerSession.toggleBreakpoint('${bp.file}', ${bp.line}, this.checked)">
        <span style="font-family:monospace;font-size:11px;">${bp.file}:${bp.line}</span>
        ${bp.condition ? `<span style="color:var(--muted);font-size:10px;">if ${bp.condition}</span>` : ""}
        <button onclick="debuggerSession.removeBreakpoint('${bp.file}', ${bp.line})" style="margin-left:auto;padding:0 6px;background:none;border:none;color:var(--bad);cursor:pointer;">✕</button>
      </div>
    `).join("");
  }

  toggleBreakpoint(file, line, enabled) {
    const key = `${file}:${line}`;
    const bp = this.breakpoints.get(key);
    if (bp) {
      bp.enabled = enabled;
      if (enabled) this.setBreakpoint(bp.file, bp.line, bp.condition);
      else this.removeBreakpoint(bp.file, bp.line);
    }
  }

  // Watch expressions
  addWatch() {
    const input = $("dbgWatch");
    const expr = input.value.trim();
    if (!expr) return;
    this.addWatch(expr);
    input.value = "";
  }

  removeWatch(id) {
    this.watches = this.watches.filter(w => w.id !== id);
    this.renderWatches();
  }

  clearWatches() {
    this.watches = [];
    this.renderWatches();
  }

  async evaluateWatch(watch) {
    try {
      const res = await this.evaluate(watch.expression, 0);
      watch.value = res.value;
      watch.type = res.type;
      watch.error = null;
    } catch (e) {
      watch.error = String(e);
      watch.value = null;
    }
    this.renderWatches();
  }

  async evaluate(expression, frameIndex = 0) {
    const frame = this.callFrames[frameIndex];
    if (!frame) throw new Error("No call frame");
    const res = await invoke("script_debug_evaluate", { callFrameId: frame.callFrameId, expression });
    if (res.__error) throw new Error(res.__error);
    return res;
  }

  renderWatches() {
    const container = $("dbgWatches");
    if (!container) return;
    if (!this.watches.length) {
      container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No watch expressions</div>';
      return;
    }
    container.innerHTML = this.watches.map(w => `
      <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;">
        <span style="font-family:monospace;font-size:11px;flex:1;">${w.expression}</span>
        <span style="color:${w.error ? "var(--bad)" : "var(--accent)"};font-family:monospace;font-size:11px;white-space:pre-wrap;">${w.error ? w.error : (w.value ?? "undefined")}</span>
        <button onclick="debuggerSession.removeWatch(${w.id})" style="padding:0 6px;background:none;border:none;color:var(--bad);cursor:pointer;">✕</button>
      </div>
    `).join("");
  }

  // Breakpoint UI handlers
  async setBreakpointFromUI() {
    const input = $("dbgBreakpoint");
    const text = input.value.trim();
    if (!text) return;
    const match = text.match(/^([^:]+):(\d+)$/);
    if (!match) { log("Breakpoint format: file.js:line", "warn"); return; }
    const [, file, line] = match;
    await this.setBreakpoint(file, parseInt(match[2]));
    $("dbgBreakpoint").value = "";
  }

  clearAllBreakpoints() {
    this.clearAllBreakpoints();
  }

  // Watch UI
  addWatch() {
    const input = $("dbgWatch");
    const expr = input.value.trim();
    if (!expr) return;
    this.addWatch(expr);
    input.value = "";
  }

  clearWatches() {
    this.watches = [];
    this.renderWatches();
  }
}

// Global instance
let debuggerSession = null;

function initDebugger() {
  debuggerSession = new DebuggerSession();
  
  // UI event handlers
  $("btnCloseDbg")?.addEventListener("click", hideDebugger);
  $("btnPause")?.addEventListener("click", () => debuggerSession.pause());
  $("btnResume")?.addEventListener("click", () => debuggerSession.resume());
  $("btnStepOver")?.addEventListener("click", () => debuggerSession.stepOver());
  $("btnStepInto")?.addEventListener("click", () => debuggerSession.stepInto());
  $("btnStepOut")?.addEventListener("click", () => debuggerSession.stepOut());
  $("btnSetBreakpoint")?.addEventListener("click", () => debuggerSession.setBreakpointFromUI());
  $("btnClearBreakpoints")?.addEventListener("click", () => debuggerSession.clearAllBreakpoints());
  $("btnAddWatch")?.addEventListener("click", () => debuggerSession.addWatch());
  $("btnClearWatches")?.addEventListener("click", () => debuggerSession.clearWatches());
  $("dbgBreakpoint")?.addEventListener("keydown", (e) => { if (e.key === "Enter") debuggerSession.setBreakpointFromUI(); });
  $("dbgWatch")?.addEventListener("keydown", (e) => { if (e.key === "Enter") debuggerSession.addWatch(); });
  $("btnAddWatch")?.addEventListener("click", () => debuggerSession.addWatch());
  $("btnClearWatches")?.addEventListener("click", () => debuggerSession.clearWatches());
  
  // Make session globally accessible for inline handlers
  window.debuggerSession = null;
  Object.defineProperty(window, "debuggerSession", {
    get: () => debuggerSession,
    set: (v) => { debuggerSession = v; }
  });
}

// Export for module usage
export function showDebugger() { showDebugger(); }
export function hideDebugger() { hideDebugger(); }
export function initDebugger() { initDebugger(); }
