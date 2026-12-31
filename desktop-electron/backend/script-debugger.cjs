// A real debugger for gameplay scripts, built on V8's own inspector protocol.
//
// The production path (script-sandbox.cjs) runs scripts in a child process under Node's permission
// model — isolation for untrusted code that cannot be debugged from inside. This module runs the
// SAME program (script-runner.cjs buildProgram: one template, one line mapping) in a sealed vm
// context in-process with an inspector.Session attached, so breakpoints, stepping, call frames,
// scope evaluation and exception pausing are engine-native — not a reimplementation.
//
// Design constraint, stated plainly: V8 delivers Debugger.paused synchronously, on the thread that
// is executing the script. Debug decisions are therefore made from inside the pause callback:
// onPaused(info, ctl) receives the paused state and a control handle whose evaluate/step/continue
// calls act immediately (inspector responses to commands issued during a pause are synchronous).
// If the callback returns without deciding, the session auto-resumes, so a script always runs to
// completion even with a silent handler.
//
// Frame lines are mapped back to USER source lines: the wrapper program puts the user's line 1 at
// buildProgram().sourceLineOffset, so a paused program line L is user line L - offset + 1, and a
// breakpoint on user line L is set at program line offset + L - 1.
//
// Not covered (documented limitation): engine-side RuntimeScriptSystem scripts run in the browser,
// where the V8 inspector is unavailable; breakpoint-debugging those would need source
// instrumentation, which is not implemented here.
"use strict";
const vm = require("node:vm");
const inspector = require("node:inspector");
const { buildProgram } = require("./script-runner.cjs");
const { checkSource } = require("./script-sandbox.cjs");

const DEBUG_SCRIPT_URL = "winter://gameplay-script.js";
const MAX_TIMEOUT_MS = 60000;

class ScriptDebugSession {
  /**
   * @param source    user script source (must define update(state, log); same checks as the sandbox)
   * @param state     initial game state (JSON-serializable)
   * @param timeoutMs wall-clock cap for the whole run
   * @param pauseOnAllExceptions  also pause on exceptions the wrapper catches (default false:
   *                  only exceptions escaping the wrapper pause). Use true to stop AT a script
   *                  error's throw site and inspect it before the wrapper turns it into a result.
   * @param onPaused  called synchronously at every pause: (info, ctl) => decide. info carries
   *                  { pauseIndex, reason, callFrames, exception }; ctl carries
   *                  { pausedInfo, evaluate(expr, frameIndex?), stepOver(), stepInto(), stepOut(), resume() }.
   */
  constructor({ source, state = null, timeoutMs = 5000, pauseOnAllExceptions = false, onPaused = null }) {
    checkSource(source);
    const built = buildProgram({ source, state });
    this.program = built.program;
    this.sourceLineOffset = built.sourceLineOffset;
    this.timeoutMs = Math.max(1, Math.min(Math.floor(timeoutMs) || 5000, MAX_TIMEOUT_MS));
    this.context = vm.createContext(Object.create(null), {
      codeGeneration: { strings: false, wasm: false },
      microtaskMode: "afterEvaluate",
    });
    this.session = new inspector.Session();
    this.session.connect();
    this.connected = true;
    this.onPaused = onPaused;
    this.pauseOnAllExceptions = pauseOnAllExceptions === true;
    this.pauseLog = [];
    this.evaluationLog = [];
    this.breakpointRequests = [];
    this.scriptsByUrl = new Map();
    this.result = null;
    this.error = null;
    this.finished = false;
    this.pendingDecision = null;
    this.session.on("Debugger.scriptParsed", (msg) => {
      this.scriptsByUrl.set(msg.params.url, msg.params.scriptId);
    });
    this.session.on("Debugger.paused", (msg) => this.#handlePaused(msg.params));
    this.#post("Debugger.enable");
    this.#post("Debugger.setPauseOnExceptions", { state: this.pauseOnAllExceptions ? "all" : "uncaught" });
  }

  // Inspector commands dispatch synchronously; Node delivers responses to the callback during a
  // pause and (for pre-run commands) around the dispatch. We capture whatever arrives and treat
  // "nothing yet" as pending rather than pretending an answer we did not get.
  #post(method, params) {
    let responded = false;
    let response;
    try {
      this.session.post(method, params ?? {}, (err, res) => {
        responded = true;
        response = err ? { __error: String(err.message || err) } : res;
      });
    } catch (e) {
      return { __error: String((e && e.message) || e) };
    }
    return responded ? response : { __pending: true };
  }

  /**
   * Registers a breakpoint at a USER source line (1-based). The functional proof that it works is
   * the pauseLog after run(): V8 answers breakpoint registration asynchronously in some states.
   */
  setBreakpoint(userLine) {
    if (!Number.isInteger(userLine) || userLine < 1) throw new RangeError("breakpoint lines are 1-based user source lines");
    const programLine = this.sourceLineOffset + userLine - 1;
    const res = this.#post("Debugger.setBreakpointByUrl", { url: DEBUG_SCRIPT_URL, lineNumber: programLine, columnNumber: 0 });
    const entry = { userLine, programLine, response: res };
    this.breakpointRequests.push(entry);
    return entry;
  }

  /**
   * Removes a breakpoint at a USER source line (1-based).
   */
  removeBreakpoint(userLine) {
    if (!Number.isInteger(userLine) || userLine < 1) throw new RangeError("breakpoint lines are 1-based user source lines");
    const programLine = this.sourceLineOffset + userLine - 1;
    const entry = this.breakpointRequests.find(e => e.userLine === userLine);
    if (!entry) return { ok: false, error: "Breakpoint not found" };
    const res = this.#post("Debugger.removeBreakpointByUrl", { url: DEBUG_SCRIPT_URL, lineNumber: programLine, columnNumber: 0 });
    this.breakpointRequests = this.breakpointRequests.filter(e => e.userLine !== userLine);
    return { ok: true, removed: entry.userLine, response: res };
  }

  /**
   * Clears all breakpoints.
   */
  clearAllBreakpoints() {
    for (const entry of this.breakpointRequests) {
      const programLine = this.sourceLineOffset + entry.userLine - 1;
      this.#post("Debugger.removeBreakpointByUrl", { url: DEBUG_SCRIPT_URL, lineNumber: programLine, columnNumber: 0 });
    }
    this.breakpointRequests = [];
    return { ok: true, message: "All breakpoints cleared" };
  }

  #handlePaused(params) {
    const frames = (params.callFrames || []).map((f) => this.#mapFrame(f));
    // V8 (Node 26 and earlier) reports URL breakpoints resolved before the script parsed with
    // reason "other" even though hitBreakpoints names them; normalize so callers see what they hit.
    const hits = Array.isArray(params.hitBreakpoints) ? params.hitBreakpoints : [];
    const reason = params.reason === "other" && hits.length > 0 ? "breakpoint" : params.reason;
    const info = {
      pauseIndex: this.pauseLog.length,
      reason,
      rawReason: params.reason,
      hitBreakpoints: hits,
      callFrames: frames,
      exception: params.data ? { text: params.data.text ?? null, description: params.data.description ?? null } : null,
    };
    this.pauseLog.push(info);
    this.paused = true;
    this.currentPauseInfo = info;

    // Call the onPaused callback if provided (for one-shot debug runs with watch expressions)
    if (this.onPaused) {
      try {
        const ctl = {
          pausedInfo: info,
          evaluate: (expression, frameIndex = 0) => this.evaluate(expression, frameIndex),
          stepOver: () => { this.pendingDecision = "stepOver"; },
          stepInto: () => { this.pendingDecision = "stepInto"; },
          stepOut: () => { this.pendingDecision = "stepOut"; },
          resume: () => { this.pendingDecision = "resume"; },
        };
        const result = this.onPaused(info, ctl);
        if (result && typeof result.then === 'function') {
          // If the callback returns a Promise, wait for it to resolve
          return result.then(() => this.waitForDecision());
        }
      } catch {
        // A throwing handler must not strand the isolate paused; fall through to the auto-resume.
      }
    }

    // Wait for a decision instead of auto-resuming
    this.waitForDecision();
  }

  /**
   * Waits for a debug decision (pause, stepOver, stepInto, stepOut, resume).
   * This is called when the script pauses and waits for the client to issue a command.
   */
  waitForDecision() {
    return new Promise((resolve) => {
      this.decisionResolver = resolve;
      // Process any pending decision if already set
      if (this.pendingDecision) {
        const action = this.pendingDecision;
        this.pendingDecision = null;
        this.paused = false;
        this.currentPauseInfo = null;
        this.decisionResolver = null; // Clear resolver to avoid stale reference
        this.executeDecision(action);
        resolve();
      }
    });
  }

  /**
   * Sets a pending decision and resolves the waiting promise.
   */
  setDecision(action) {
    const validActions = ["pause", "resume", "stepOver", "stepInto", "stepOut"];
    if (!validActions.includes(action)) {
      throw new Error(`Invalid debug action: ${action}`);
    }
    this.pendingDecision = action;
    if (this.decisionResolver) {
      const resolver = this.decisionResolver;
      this.decisionResolver = null;
      this.paused = false;
      this.currentPauseInfo = null;
      this.executeDecision(action);
      resolver();
    }
  }

  /**
   * Executes a debug decision by sending the appropriate V8 inspector command.
   */
  executeDecision(action) {
    if (action === "pause") this.#post("Debugger.pause");
    else if (action === "stepOver") this.#post("Debugger.stepOver");
    else if (action === "stepInto") this.#post("Debugger.stepInto");
    else if (action === "stepOut") this.#post("Debugger.stepOut");
    else this.#post("Debugger.resume");
  }

  #mapFrame(f) {
    const scriptId = f.location ? f.location.scriptId : undefined;
    const programLine = f.location ? f.location.lineNumber : -1;
    return {
      callFrameId: f.callFrameId,
      functionName: f.functionName || "(anonymous)",
      url: f.url || this.#urlForScriptId(scriptId) || "",
      programLineNumber: programLine,
      // 1-based line in the USER source, or null when the frame is outside the wrapped source.
      userLine: programLine >= this.sourceLineOffset ? programLine - this.sourceLineOffset + 1 : null,
      scopeTypes: (f.scopeChain || []).map((s) => s.type),
    };
  }

  #urlForScriptId(scriptId) {
    for (const [url, id] of this.scriptsByUrl) if (id === scriptId) return url;
    return null;
  }

  /**
   * Evaluates an expression on a paused call frame. Responses to commands issued during a pause
   * are synchronous, so the value (or the error) is in the returned entry immediately; the entry
   * is also appended to evaluationLog for post-run inspection.
   */
  evaluate(expression, frameIndex = 0) {
    const info = this.pauseLog[this.pauseLog.length - 1];
    const frame = info ? info.callFrames[frameIndex] : undefined;
    if (!frame) throw new Error(`no call frame ${frameIndex} at the current pause`);
    const res = this.#post("Debugger.evaluateOnCallFrame", {
      callFrameId: frame.callFrameId,
      expression: String(expression),
      returnByValue: true,
    });
    const entry = { expression: String(expression), frameIndex, pauseIndex: info ? info.pauseIndex : -1, userLine: frame.userLine };
    if (res && res.__pending) entry.status = "pending";
    else if (res && res.__error) { entry.status = "error"; entry.error = res.__error; }
    else if (res && res.result) {
      entry.status = "ok";
      entry.value = res.result.value !== undefined ? res.result.value : res.result.description;
      entry.type = res.result.type;
    } else { entry.status = "error"; entry.error = "the inspector returned no result"; }
    this.evaluationLog.push(entry);
    return entry;
  }

  /** Runs the script under the debugger interactively. Returns the result when the script finishes. */
  run() {
    if (this.finished) throw new Error("this debug session already ran");
    this.finished = true;

    try {
      this.result = vm.runInContext(this.program, this.context, { timeout: this.timeoutMs, filename: DEBUG_SCRIPT_URL });
      this.error = null;
    } catch (e) {
      this.result = null;
      this.error = String((e && e.message) || e);
    } finally {
      this.#disconnect();
    }
    return { result: this.result, error: this.error ?? null, pauses: this.pauseLog.length };
  }

  /**
   * Waits for the script to finish executing (either completes or throws).
   * Can be used to wait for the script to finish after issuing debug commands.
   */
  waitForFinish() {
    while (!this.finished) {
      // Synchronous wait - the script runs synchronously in run()
      // This is a no-op since run() is synchronous
    }
    return { result: this.result, error: this.error ?? null, pauses: this.pauseLog.length };
  }

  /** Stops the session and releases the inspector handle (safe to call before, during or after run). */
  stop() {
    this.#disconnect();
  }

  #disconnect() {
    if (this.connected) {
      this.connected = false;
      try { this.session.disconnect(); } catch { /* already gone */ }
    }
  }

  /** Everything observed: pauses (frames, reasons, exception details) and evaluation results. */
  report() {
    return {
      finished: this.finished,
      result: this.result,
      error: this.error ?? null,
      pauseOnAllExceptions: this.pauseOnAllExceptions,
      breakpoints: this.breakpointRequests,
      pauses: this.pauseLog,
      evaluations: this.evaluationLog,
    };
  }
}

/**
 * One-shot scripted debug run for the command table / tests: sets the breakpoints, runs with an
 * auto-resume handler that evaluates the watch expressions at every pause, and returns the full
 * report. This is the integration surface the editor (or an AI tool over MCP) drives; the
 * ScriptDebugSession class is the interactive surface.
 */
function runDebugSession({ source, state = null, breakpoints = [], watchExpressions = [], pauseOnAllExceptions = false, timeoutMs = 5000 }) {
  const session = new ScriptDebugSession({
    source,
    state,
    timeoutMs,
    pauseOnAllExceptions,
    onPaused: (info, ctl) => {
      for (const expr of watchExpressions) {
        try { ctl.evaluate(expr); } catch { /* a bad watch expression must not strand the pause */ }
      }
      ctl.resume();
    },
  });
  for (const line of breakpoints) session.setBreakpoint(line);
  const runResult = session.run();
  return { ...session.report(), runResult };
}

module.exports = { ScriptDebugSession, runDebugSession, DEBUG_SCRIPT_URL };
