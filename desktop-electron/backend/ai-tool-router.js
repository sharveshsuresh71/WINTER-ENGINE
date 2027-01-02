// WINTER ENGINE — AI Tool Router
//
// Intelligent tool routing: progressive discovery, intent-based selection,
// multi-step execution planner, tool execution loop, low-token context,
// execution safety, and verification.
//
// Used by: Electron AI backend, Editor AI, CLI, MCP — all share one registry.

"use strict";
const fs = require("fs");
const path = require("path");
const registry = require("./canonical-tool-registry");

// Path to the persistent audit log
const AUDIT_LOG_PATH = path.join(__dirname, "..", "ai-audit.log");

// Ensure the audit log file exists
function ensureAuditLog() {
  try {
    if (!fs.existsSync(AUDIT_LOG_PATH)) {
      fs.writeFileSync(AUDIT_LOG_PATH, "[\n]", "utf8");
    }
  } catch (e) {
    // If we can't write to the audit log, continue but note it
  }
}

ensureAuditLog();

// ---------------------------------------------------------------------------
// Execution state
// ---------------------------------------------------------------------------

// Active execution sessions: id -> { steps, results, state, maxSteps, startTime }
const sessions = new Map();

const MAX_STEPS = 20;
const STEP_TIMEOUT_MS = 30000;
const SESSION_TTL_MS = 600000; // 10 minutes

// ---------------------------------------------------------------------------
// Progressive tool discovery
// ---------------------------------------------------------------------------

/** Returns the compact category index for low-token context. */
function getCompactIndex() {
  return registry.getCompactIndex();
}

/** Returns all tools with compact descriptions only. */
function getAllToolsCompact() {
  return registry.getAllToolsCompact();
}

/** Returns the full schema for one tool (loaded on demand). */
function getToolSchema(name) {
  return registry.getToolSchema(name);
}

/** Search tools by name, description, or capability. */
function searchTools(query) {
  const q = query.toLowerCase();
  return registry.TOOLS.filter((t) =>
    t.name.toLowerCase().includes(q) ||
    t.description.toLowerCase().includes(q) ||
    t.category.toLowerCase().includes(q)
  );
}

/** Classify user intent and return matching tools. */
function classifyIntent(message) {
  return registry.classifyIntent(message);
}

function getToolsForIntent(intent) {
  return registry.getToolsForIntent(intent);
}

// ---------------------------------------------------------------------------
// Intent-based tool selection
// ---------------------------------------------------------------------------

/** Select the smallest sufficient tool set for a user request. */
function selectTools(message, context = {}) {
  const intent = registry.classifyIntent(message);
  if (!intent) {
    // Default: essential read-only tools only
    return {
      intent: "unknown",
      tools: registry.getAllToolsCompact().filter((t) => t.permission === "read-only").slice(0, 8),
      reason: "No clear intent detected; returning essential read-only tools",
    };
  }
  const tools = registry.getToolsForIntent(intent);
  return {
    intent: intent.intent,
    tools: tools.map((t) => ({
      name: t.name,
      category: t.category,
      compact: registry.COMPACT[t.name] || t.description,
      permission: t.permission,
    })),
    reason: `Intent: ${intent.intent} (matched keywords: ${intent.keywords.join(", ")})`,
  };
}

// ---------------------------------------------------------------------------
// Multi-step execution planner
// ---------------------------------------------------------------------------

/** Build a dependency-aware execution plan for a complex task.
 *  Returns an ordered list of step descriptions with tool names.
 */
function buildPlan(task) {
  const lower = task.toLowerCase();
  const plan = [];

  // Heuristic plan based on task keywords
  if (lower.includes("sword") || lower.includes("combat") || lower.includes("fight")) {
    plan.push(
      { step: 1, tool: "inspect_project", reason: "Inspect current project state" },
      { step: 2, tool: "create_entity", reason: "Create player entity" },
      { step: 3, tool: "set_transform", reason: "Position the player" },
      { step: 4, tool: "set_component", reason: "Add character controller component" },
      { step: 5, tool: "create_entity", reason: "Create sword entity" },
      { step: 6, tool: "set_transform", reason: "Position the sword" },
      { step: 7, tool: "set_component", reason: "Add combat/damage component" },
      { step: 8, tool: "create_entity", reason: "Create enemy entity" },
      { step: 9, tool: "set_component", reason: "Add enemy AI component" },
      { step: 10, tool: "save_scene", reason: "Save the scene" },
      { step: 11, tool: "run_build", reason: "Build the game" },
    );
  } else if (lower.includes("game") || lower.includes("create game")) {
    plan.push(
      { step: 1, tool: "inspect_project", reason: "Inspect project" },
      { step: 2, tool: "create_entity", reason: "Create hero entity" },
      { step: 3, tool: "set_component", reason: "Add character controller" },
      { step: 4, tool: "add_terrain", reason: "Add ground terrain" },
      { step: 5, tool: "save_scene", reason: "Save scene" },
      { step: 6, tool: "run_build", reason: "Build for browser" },
    );
  } else if (lower.includes("model") || lower.includes("3d")) {
    plan.push(
      { step: 1, tool: "generate_3d_model", reason: "Generate 3D model from prompt" },
      { step: 2, tool: "inspect_assets", reason: "Verify asset was created" },
    );
  } else if (lower.includes("texture")) {
    plan.push(
      { step: 1, tool: "generate_texture", reason: "Generate texture from prompt" },
    );
  } else {
    plan.push(
      { step: 1, tool: "inspect_project", reason: "Inspect project" },
      { step: 2, tool: "get_diagnostics", reason: "Run diagnostics" },
    );
  }

  return { task, plan, totalSteps: plan.length };
}

// ---------------------------------------------------------------------------
// Tool execution loop
// ---------------------------------------------------------------------------

/** Create a new execution session. Returns session id. */
function createSession(projectRoot = "") {
  const id = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  sessions.set(id, {
    id,
    projectRoot,
    steps: [],
    results: [],
    state: "created", // created | running | completed | failed | cancelled
    maxSteps: MAX_STEPS,
    startTime: Date.now(),
  });
  // Cleanup old sessions
  const now = Date.now();
  for (const [sid, s] of sessions) {
    if (now - s.startTime > SESSION_TTL_MS) sessions.delete(sid);
  }
  return id;
}

/** Execute one tool step within a session. */
async function executeStep(sessionId, toolName, args, approved = false) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("Session not found");
  if (session.state === "completed" || session.state === "failed") {
    throw new Error(`Session ${sessionId} is already ${session.state}`);
  }
  if (session.steps.length >= session.maxSteps) {
    throw new Error(`Maximum steps (${session.maxSteps}) reached`);
  }

  const tool = registry.TOOL_BY_NAME[toolName];
  if (!tool) throw new Error(`Unknown tool: ${toolName}`);

  // Safety: permission check BEFORE argument validation - so unapproved tools
  // are rejected immediately without validating their (possibly incomplete) args.
  if (tool.permission === "approval-required" && !approved) {
    const step = { step: session.steps.length + 1, tool: toolName, args, status: "pending_approval", message: `Tool "${toolName}" requires user approval` };
    session.steps.push(step);
    return {
      sessionId,
      step: step.step,
      tool: toolName,
      status: "pending_approval",
      message: `Tool "${toolName}" requires user approval`,
    };
  }

  // Safety: validate arguments against schema
  validateArgs(tool, args);

  session.state = "running";
  const step = { step: session.steps.length + 1, tool: toolName, args, startedAt: Date.now() };
  session.steps.push(step);

  try {
    const result = await runTool(toolName, args, session);
    const ok = result.ok !== false; // treat missing ok as success
    session.results.push({ step: step.step, tool: toolName, result, ok, completedAt: Date.now() });
    step.status = ok ? "completed" : "failed";
    step.completedAt = Date.now();
    if (!ok) step.error = result.error || "tool returned ok=false";
    // Record audit entry
    auditEntry(sessionId, toolName, args, result, approved);
    return {
      sessionId,
      step: step.step,
      tool: toolName,
      status: step.status,
      result,
    };
  } catch (err) {
    session.results.push({ step: step.step, tool: toolName, error: err.message, ok: false, completedAt: Date.now() });
    step.status = "failed";
    step.error = err.message;
    step.completedAt = Date.now();
    // Record audit entry for failed execution
    auditEntry(sessionId, toolName, args, { ok: false, error: err.message }, approved);
    return {
      sessionId,
      step: step.step,
      tool: toolName,
      status: "failed",
      error: err.message,
    };
  }
}

/** Full JSON Schema validation for tool arguments. */
function validateArgs(tool, args) {
  const schema = tool.input_schema;
  if (!schema) return;

  // Validate required properties
  const required = schema.required || [];
  for (const req of required) {
    if (!(req in args)) throw new Error(`Missing required argument: ${req}`);
  }

  const props = schema.properties || {};

  // Reject unknown properties if additionalProperties is false
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!(key in props)) {
        throw new Error(`Unknown argument "${key}" not allowed by schema`);
      }
    }
  }

  for (const [key, val] of Object.entries(args)) {
    if (!(key in props)) continue;
    const expected = props[key].type;
    const itemSchema = props[key].items;

    switch (expected) {
      case "string":
        if (typeof val !== "string") throw new Error(`Argument "${key}" must be a string`);
        if (props[key].minLength !== undefined && val.length < props[key].minLength) {
          throw new Error(`Argument "${key}" must be at least ${props[key].minLength} characters`);
        }
        if (props[key].maxLength !== undefined && val.length > props[key].maxLength) {
          throw new Error(`Argument "${key}" must be at most ${props[key].maxLength} characters`);
        }
        if (props[key].pattern && !new RegExp(props[key].pattern).test(val)) {
          throw new Error(`Argument "${key}" does not match required pattern`);
        }
        break;
      case "number":
        if (typeof val !== "number") throw new Error(`Argument "${key}" must be a number`);
        if (props[key].minimum !== undefined && val < props[key].minimum) {
          throw new Error(`Argument "${key}" must be >= ${props[key].minimum}`);
        }
        if (props[key].maximum !== undefined && val > props[key].maximum) {
          throw new Error(`Argument "${key}" must be <= ${props[key].maximum}`);
        }
        break;
      case "boolean":
        if (typeof val !== "boolean") throw new Error(`Argument "${key}" must be a boolean`);
        break;
      case "array":
        if (!Array.isArray(val)) throw new Error(`Argument "${key}" must be an array`);
        if (props[key].minItems !== undefined && val.length < props[key].minItems) {
          throw new Error(`Argument "${key}" must have at least ${props[key].minItems} items`);
        }
        if (props[key].maxItems !== undefined && val.length > props[key].maxItems) {
          throw new Error(`Argument "${key}" must have at most ${props[key].maxItems} items`);
        }
        if (itemSchema && itemSchema.type) {
          for (let i = 0; i < val.length; i++) {
            const itemType = itemSchema.type;
            if (itemType === "string" && typeof val[i] !== "string") {
              throw new Error(`Argument "${key}[${i}]" must be a string`);
            }
            if (itemType === "number" && typeof val[i] !== "number") {
              throw new Error(`Argument "${key}[${i}]" must be a number`);
            }
          }
        }
        break;
      case "object":
        if (typeof val !== "object" || val === null || Array.isArray(val)) {
          throw new Error(`Argument "${key}" must be an object`);
        }
        break;
      case "integer":
        if (!Number.isInteger(val)) throw new Error(`Argument "${key}" must be an integer`);
        break;
    }
  }
}

/** Write a persistent audit log entry to disk. */
function auditEntry(sessionId, toolName, args, result, approved) {
  const entry = {
    timestamp: new Date().toISOString(),
    sessionId,
    tool: toolName,
    args,
    result: result.ok !== undefined ? (result.ok ? "success" : "failed") : "unknown",
    approved,
  };
  try {
    const logContent = fs.readFileSync(AUDIT_LOG_PATH, "utf8");
    // Remove trailing ] and add new entry
    const trimmed = logContent.trimEnd();
    let entries;
    if (trimmed === "[" || trimmed === "") {
      entries = [entry];
    } else {
      entries = JSON.parse(trimmed.replace(/\]$/, ""));
      entries.push(entry);
    }
    fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify(entries, null, 2), "utf8");
  } catch (e) {
    // If audit log is corrupted, start fresh
    try {
      fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify([entry], null, 2), "utf8");
    } catch (e2) {
      // Last resort: silently continue
    }
  }
  return entry;
}

/**
 * Set the backend tool executor function. Called by ai.cjs to wire up real execution.
 * The executor receives (toolName, args) and must return a result object.
 */
let executeToolFn = null;
function setExecuteTool(fn) {
  executeToolFn = fn;
}

/** Run a tool by name. Routes to the actual implementation. */
async function runTool(toolName, args, session) {
  // AI generation tools → call the generation service via HTTP
  if (toolName === "generate_3d_model" || toolName === "generate_texture" || toolName === "create_game_from_story") {
    return await callGenerationService(toolName, args, session);
  }

  // Execute via the wired backend executor.
  if (executeToolFn) {
    return await executeToolFn(toolName, args, session.projectRoot || "");
  }

  // Fallback: try to require ai.cjs and use its executeTool directly.
  // This avoids circular require issues by deferring the require.
  try {
    const ai = require("./ai.cjs");
    if (ai.executeTool) {
      const root = session ? session.projectRoot || "" : "";
      const result = ai.executeTool(root, toolName, JSON.stringify(args), true);
      return result;
    }
  } catch (e) {
    // Fall through to error
  }

  throw new Error(`No executor available for tool: ${toolName}`);
}

/** Call the AI generation service (Python worker). */
async function callGenerationService(toolName, args, session) {
  const http = require("http");
  // Pass project_root from session so worker confines output to the project
  if (session && session.projectRoot && !args.project_root) {
    args.project_root = session.projectRoot;
  }
  const payload = JSON.stringify(args);
  const url = new URL("http://127.0.0.1:8765");
  const pathMap = {
    generate_3d_model: "/generate/shape",
    generate_texture: "/generate/texture",
    create_game_from_story: "/generate/game",
  };
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: pathMap[toolName],
      method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          resolve({ ok: false, error: `Invalid response: ${data.slice(0, 200)}` });
        }
      });
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Tool result continuation (feed results back to model)
// ---------------------------------------------------------------------------

/** Get session state for the model to continue. */
function getSessionState(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  return {
    sessionId,
    state: session.state,
    steps: session.steps,
    results: session.results,
    stepCount: session.steps.length,
    maxSteps: session.maxSteps,
  };
}

/** Check if execution should continue (more steps needed, not blocked). */
function shouldContinue(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return false;
  if (session.state !== "running") return false;
  if (session.steps.length >= session.maxSteps) return false;
  // Check if last step failed critically
  const last = session.results[session.results.length - 1];
  if (last && !last.ok && last.error && last.error.includes("approval")) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Execution safety
// ---------------------------------------------------------------------------

/** Approve a pending tool call. */
function approveStep(sessionId, stepNumber) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("Session not found");
  const step = session.steps.find((s) => s.step === stepNumber);
  if (step) {
    step.approved = true;
    step.approvedAt = Date.now();
    return { ok: true, step: stepNumber };
  }
  // Step may be pending approval (not yet added to steps). Record it as approved.
  if (!session.pendingApprovals) session.pendingApprovals = new Map();
  session.pendingApprovals.set(stepNumber, true);
  return { ok: true, step: stepNumber };
}

/** Verify execution results against expected outcomes by independently checking backend state.
 * Returns a report with verificationState: "verified" | "failed" | "unavailable"
 * - "verified": All expected entities found, no failed steps
 * - "failed": Expected entities missing or steps failed
 * - "unavailable": Backend inspection failed, cannot confirm or deny
 * IMPORTANT: Never overwrites "failed" state with "unavailable" or "verified"
 */
async function verifyExecution(sessionId, expectedEntities = []) {
  const session = sessions.get(sessionId);
  if (!session) return { verificationState: "failed", verified: false, error: "Session not found" };

  const report = {
    sessionId,
    verificationState: "unavailable", // "verified" | "failed" | "unavailable"
    verified: true, // legacy compatibility
    stepsExecuted: session.steps.length,
    stepsSucceeded: session.results.filter((r) => r.ok).length,
    stepsFailed: session.results.filter((r) => !r.ok).length,
    toolsUsed: [...new Set(session.steps.map((s) => s.tool))],
    entitiesExpected: expectedEntities,
    warnings: [],
    errors: [],
    verificationDetails: [],
  };

  // Check for failed steps - this is a HARD failure that cannot be overridden
  const failed = session.results.filter((r) => !r.ok);
  if (failed.length > 0) {
    report.verificationState = "failed";
    report.verified = false;
    report.errors = failed.map((f) => `${f.tool}: ${f.error}`);
    // CRITICAL: Once failed, never allow overwrite
  }

  // Check for pending approvals
  const pending = session.steps.filter((s) => !s.approved && s.status === "pending_approval");
  if (pending.length > 0) {
    report.warnings.push(`${pending.length} step(s) awaiting approval`);
  }

  // CRITICAL FIX: Never overwrite "failed" state - it's a hard failure
  if (report.verificationState === "failed") {
    return report;
  }

  // Independently verify state by inspecting the backend scene
  let backendAvailable = false;
  try {
    const ai = require("./ai.cjs");
    if (ai.executeTool && session.projectRoot) {
      backendAvailable = true;
      // Try to load the project manifest first to find the default scene
      const manifestResult = ai.executeTool(session.projectRoot, "inspect_project", JSON.stringify({}), true);
      let scenePath = "scenes/main.scene.json";
      try {
        const manifestData = JSON.parse(manifestResult);
        const manifest = manifestData.result || manifestData;
        if (manifest.defaultScene) {
          scenePath = manifest.defaultScene;
        }
      } catch {
        // Use default scene path if manifest can't be read
      }
      // Try to load the scene to verify entities exist
      try {
        const sceneResult = ai.executeTool(session.projectRoot, "inspect_scene", JSON.stringify({ scene: scenePath }), true);
        const sceneData = JSON.parse(sceneResult);
        const scene = sceneData.result || sceneData.scene || sceneData;

        // Validate that we got a valid scene structure
        if (!scene || !Array.isArray(scene.entities)) {
          throw new Error("Invalid scene response: missing entities array");
        }

        if (expectedEntities && expectedEntities.length > 0) {
          const sceneEntities = scene.entities || [];
          const sceneEntityNames = new Set(sceneEntities.map((e) => e.name));
          const sceneEntityIds = new Set(sceneEntities.map((e) => e.id));

          let allFound = true;
          for (const expected of expectedEntities) {
            const foundByName = sceneEntityNames.has(expected.name || expected);
            const foundById = sceneEntityIds.has(expected.id || expected);
            if (!foundByName && !foundById) {
              allFound = false;
              report.verificationState = "failed";
              report.verified = false;
              report.errors.push(`Expected entity "${expected.name || expected}" not found in scene after tool execution`);
              report.verificationDetails.push({
                entity: expected.name || expected,
                found: false,
              });
            } else {
              report.verificationDetails.push({
                entity: expected.name || expected,
                found: true,
              });
            }
          }
          if (allFound) {
            report.verificationState = "verified";
            report.verified = true;
          }
        } else {
          // No expected entities to verify - DO NOT mark as verified
          // Mark as unavailable since we cannot confirm the scene state is correct
          if (report.verificationState !== "failed") {
            report.verificationState = "unavailable";
            report.verified = false;
            report.warnings.push("No expected entities provided for verification; cannot confirm scene state");
          }
        }
      } catch (e) {
        // Scene inspection failed - mark as unavailable ONLY if not already failed
        if (report.verificationState !== "failed") {
          report.verificationState = "unavailable";
          report.verified = false;
          report.warnings.push(`Could not independently verify scene state: ${e.message}`);
        }
      }
    }
  } catch (e) {
    // Backend not available
    backendAvailable = false;
    if (report.verificationState !== "failed") {
      report.verificationState = "unavailable";
      report.verified = false;
      report.warnings.push(`Backend not available for independent verification: ${e.message}`);
    }
  }

  // CRITICAL: Never overwrite "failed" state
  if (report.verificationState === "failed") {
    return report;
  }

  // If we have expected entities but verification state is still "unavailable" (e.g., scene inspection failed),
  // keep it as "unavailable" - we cannot verify the entities exist.
  // The verification state should only be "verified" if we actually confirmed all expected entities exist.

  return report;
}

// ---------------------------------------------------------------------------
// Low-token context helpers
// ---------------------------------------------------------------------------

/** Build a compact context summary for the model. */
function buildCompactContext(sessionId, projectInfo = {}) {
  const session = sessions.get(sessionId);
  const context = {
    tools: getAllToolsCompact().slice(0, 12), // essential tools only
    categories: getCompactIndex().map((c) => ({ category: c.category, count: c.count })),
  };
  if (session) {
    context.session = {
      state: session.state,
      stepsDone: session.steps.length,
      recentResults: session.results.slice(-3).map((r) => ({
        tool: r.tool,
        ok: r.ok,
        error: r.error || null,
      })),
    };
  }
  if (projectInfo.name) context.project = { name: projectInfo.name, scenes: projectInfo.scenes || 0 };
  return context;
}

module.exports = {
  sessions,
  getCompactIndex,
  getAllToolsCompact,
  getToolSchema,
  searchTools,
  classifyIntent,
  getToolsForIntent,
  selectTools,
  buildPlan,
  createSession,
  executeStep,
  validateArgs,
  runTool,
  getSessionState,
  shouldContinue,
  approveStep,
  auditEntry,
  verifyExecution,
  buildCompactContext,
  MAX_STEPS,
  STEP_TIMEOUT_MS,
  setExecuteTool,
};
