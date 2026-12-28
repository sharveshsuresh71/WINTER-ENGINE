// AI assistant backend for the Electron app: provider client, settings, key handling, and the
// two project tools that are ported so far. Port of src/cli/ai/provider.ts and tools.ts.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");

const MAX_MESSAGES = 200;
const MAX_CONTENT = 200_000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ROLES = ["system", "user", "assistant"];

class AiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "AiError";
    this.status = status;
  }
}

function validateConfig(cfg) {
  let url;
  try {
    url = new URL(cfg.baseUrl);
  } catch {
    throw new AiError("baseUrl is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new AiError("baseUrl must be http or https");
  if (!cfg.model || !String(cfg.model).trim()) throw new AiError("model is required");
}

function redact(text, key) {
  return key ? String(text).split(key).join("[redacted]") : String(text);
}

// Port of chat(): one non-streaming request to an OpenAI-compatible /chat/completions endpoint.
async function chat(cfg, messages, { signal, fetchImpl } = {}) {
  validateConfig(cfg);
  const key = cfg.apiKey || undefined;
  const timeoutMs = cfg.timeoutMs ?? 60_000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => ctrl.abort(new Error("cancelled"));
  signal?.addEventListener("abort", onAbort, { once: true });
  const doFetch = fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: cfg.model, messages, stream: false }),
      signal: ctrl.signal,
    });
    const raw = await res.text();
    if (!res.ok) {
      throw new AiError(`provider returned HTTP ${res.status}: ${redact(raw.slice(0, 300), key)}`, res.status);
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new AiError("provider returned non-JSON body");
    }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new AiError("provider response has no choices[0].message.content");
    return { text };
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw new AiError(redact((err && err.message) || String(err), key));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

// Settings are one small JSON file in the app's data folder. Keys are never stored here.
function loadSettings(settingsPath) {
  if (!fs.existsSync(settingsPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return {};
  }
}

function saveSettings(settingsPath, input) {
  const provider = String(input.provider ?? "");
  if (!/^[A-Za-z0-9-]{1,64}$/.test(provider)) throw new AiError("provider name is not valid");
  const settings = {
    provider,
    model_id: String(input.model_id ?? "").slice(0, 200),
    base_url: String(input.base_url ?? "").slice(0, 500),
    key_credential_name: input.key_credential_name ? String(input.key_credential_name).slice(0, 200) : null,
    headers: typeof input.headers === "object" && input.headers !== null && !Array.isArray(input.headers) ? input.headers : {},
  };
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const tmp = `${settingsPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, settingsPath);
  return { ok: true };
}

function checkProvider(provider) {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(String(provider ?? ""))) throw new AiError("provider name is not valid");
  return String(provider);
}

// Keys go through the secret store the host provides (Electron uses safeStorage).
function makeKeyApi(secrets) {
  return {
    save(provider, key) {
      const p = checkProvider(provider);
      if (typeof key !== "string" || key.trim() === "") throw new AiError("API key is empty");
      if (key.length > 1000) throw new AiError("API key is too long");
      secrets.save(p, key.trim());
      return `winter-${p}`;
    },
    has(provider) {
      return secrets.has(checkProvider(provider));
    },
    load(provider) {
      return secrets.load(checkProvider(provider));
    },
  };
}

function configFrom(settings, keys) {
  const apiKey = settings.provider && settings.key_credential_name ? keys.load(settings.provider) : null;
  return {
    baseUrl: settings.base_url,
    model: settings.model_id,
    apiKey: apiKey || undefined,
  };
}

// Tool definitions the editor shows. Only the tools ported so far are listed.
const TOOLS = [
  {
    name: "read_project_file",
    description: "Read one text file inside the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
  {
    name: "write_project_file",
    description: "Write one or more text files inside the open project. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          items: {
            type: "object",
            properties: { path: { type: "string" }, content: { type: "string" } },
            required: ["path", "content"],
          },
        },
      },
      required: ["files"],
    },
  },
  {
    name: "list_tools",
    description: "List all available AI engine tools and their permission requirements.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "inspect_scene",
    description: "Read and inspect a scene JSON file inside the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "check_missing_assets",
    description: "Check whether all assets referenced by a scene exist in the project.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "create_entity",
    description: "Create a new entity in a scene. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        scene: { type: "string" },
        name: { type: "string" },
        parent: { type: ["number", "null"] },
      },
      required: ["scene", "name"],
    },
  },
  {
    name: "add_terrain",
    description: "Add a procedural terrain entity to a scene. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        scene: { type: "string" },
        name: { type: "string" },
        size: { type: "array", items: { type: "number" } },
        resolution: { type: "integer" },
        height: { type: "number" },
        seed: { type: "integer" },
      },
      required: ["scene", "name"],
    },
  },
];

// Port of readProjectFile.
function readProjectFile(root, input) {
  const rel = String(input.path ?? "");
  const file = project.resolveInProject(root, rel);
  const st = fs.lstatSync(file);
  if (!st.isFile()) return { ok: false, error: `${rel} is not a file` };
  if (st.size > MAX_FILE_BYTES) return { ok: false, error: `${rel} is larger than 8 MB` };
  return { ok: true, result: { path: rel, content: fs.readFileSync(file, "utf8") } };
}

// Port of writeProjectFiles: validate every path first, ask for approval, then write each file
// through a temp file and roll back earlier files if a later one fails.
function writeProjectFiles(root, input, approved) {
  if (!input || !Array.isArray(input.files) || input.files.length === 0) {
    return { ok: false, error: "files must be a non-empty list" };
  }
  const seen = new Set();
  const plan = input.files.map((f) => {
    if (!f || typeof f.path !== "string" || typeof f.content !== "string") {
      throw new AiError("each file needs a path and text content");
    }
    const rel = project.safeRelative(f.path);
    const target = project.resolveInProject(root, rel);
    if (seen.has(target)) throw new AiError(`duplicate path in change: ${f.path}`);
    seen.add(target);
    return { path: rel, target, content: f.content };
  });
  if (!approved) return { ok: false, error: "change was not approved" };

  const backups = new Map();
  for (const p of plan) backups.set(p.target, fs.existsSync(p.target) ? fs.readFileSync(p.target, "utf8") : null);
  const done = [];
  try {
    for (const p of plan) {
      fs.mkdirSync(path.dirname(p.target), { recursive: true });
      const tmp = path.join(path.dirname(p.target), `.winter-${process.pid}-${Math.random().toString(36).slice(2)}.tmp`);
      fs.writeFileSync(tmp, p.content, "utf8");
      fs.renameSync(tmp, p.target);
      done.push(p.target);
    }
    return { ok: true, result: { written: plan.map((p) => p.path) } };
  } catch (err) {
    for (const target of done.reverse()) {
      const prior = backups.get(target);
      try {
        if (prior === null || prior === undefined) fs.unlinkSync(target);
        else fs.writeFileSync(target, prior, "utf8");
      } catch {
        // Best effort: a failed rollback is reported through the original error.
      }
    }
    return { ok: false, error: `rolled back after error: ${err.message}` };
  }
}

// Tools the Rust build defines but this build has not ported yet. They get a clear message, not "unknown".
const terrain = require("./terrain.cjs");
const { referencedAssets } = require("./export-game.cjs");

const PLANNED_TOOLS = [
  "inspect_project", "list_scenes", "find_entities", "inspect_entity", "inspect_assets",
  "validate_scene", "get_diagnostics", "delete_entity",
  "set_transform", "set_component", "save_scene", "rename_entity", "duplicate_entity", "run_build",
  "run_tests", "overwrite_asset", "modify_project_config",
];

function inspectSceneTool(root, input) {
  if (!input || typeof input.scene !== "string" || !input.scene) {
    return { ok: false, error: "scene path is required" };
  }
  const full = project.resolveInProject(root, input.scene);
  const scene = JSON.parse(fs.readFileSync(full, "utf8"));
  return { ok: true, result: { scene } };
}

function checkMissingAssetsTool(root, input) {
  if (!input || typeof input.scene !== "string" || !input.scene) {
    return { ok: false, error: "scene path is required" };
  }
  const full = project.resolveInProject(root, input.scene);
  const scene = JSON.parse(fs.readFileSync(full, "utf8"));
  const missing = [];
  for (const rel of referencedAssets(scene)) {
    try {
      const p = project.resolveInProject(root, rel);
      if (!fs.existsSync(p)) missing.push(rel);
    } catch {
      missing.push(rel);
    }
  }
  return { ok: true, result: { missing } };
}

function createEntityTool(root, input, approved) {
  if (!approved) return { ok: false, error: "create_entity requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.name !== "string" || !input.name.trim()) {
    return { ok: false, error: "scene and name are required" };
  }
  const full = project.resolveInProject(root, input.scene);
  const scene = JSON.parse(fs.readFileSync(full, "utf8"));
  const id = scene.nextId ?? 1;
  const entity = {
    id,
    name: input.name.trim(),
    parent: input.parent ?? null,
    transform: input.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  };
  scene.entities.push(entity);
  scene.nextId = id + 1;
  fs.writeFileSync(full, JSON.stringify(scene, null, 2));
  return { ok: true, result: { entity } };
}

function addTerrainTool(root, input, approved) {
  if (!approved) return { ok: false, error: "add_terrain requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.name !== "string") {
    return { ok: false, error: "scene and name are required" };
  }
  const full = project.resolveInProject(root, input.scene);
  const scene = JSON.parse(fs.readFileSync(full, "utf8"));
  const next = terrain.addTerrain(scene, input.name, {
    size: input.size ?? [64, 64],
    resolution: input.resolution ?? 33,
    height: input.height ?? 16,
    seed: input.seed ?? 0,
  });
  fs.writeFileSync(full, JSON.stringify(next, null, 2));
  const created = next.entities[next.entities.length - 1];
  return { ok: true, result: { entity: created } };
}

function executeTool(root, name, argsJson, approved) {
  try {
    const input = argsJson ? JSON.parse(argsJson) : {};
    if (name === "read_project_file") return readProjectFile(root, input);
    if (name === "write_project_file") return writeProjectFiles(root, input, approved === true);
    if (name === "list_tools") return { ok: true, result: { tools: TOOLS } };
    if (name === "inspect_scene") return inspectSceneTool(root, input);
    if (name === "check_missing_assets") return checkMissingAssetsTool(root, input);
    if (name === "create_entity") return createEntityTool(root, input, approved === true);
    if (name === "add_terrain") return addTerrainTool(root, input, approved === true);
    if (PLANNED_TOOLS.includes(name)) return { ok: false, error: `${name} is not available yet` };
    return { ok: false, error: `unknown tool ${name}` };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Builds the AI command handlers. settingsPath and secrets are supplied by the host.
function createAiCommands({ settingsPath, secrets, fetchImpl }) {
  const keys = makeKeyApi(secrets);
  return {
    ai_load_settings: () => JSON.stringify(loadSettings(settingsPath)),
    ai_save_settings: (a) => saveSettings(settingsPath, a),
    ai_save_api_key: (a) => keys.save(a.provider, a.key),
    ai_has_api_key: (a) => keys.has(a.provider),
    ai_test_connection: async () => {
      const cfg = configFrom(loadSettings(settingsPath), keys);
      validateConfig(cfg);
      const { text } = await chat(cfg, [{ role: "user", content: "Reply with the single word OK." }], { fetchImpl });
      return text;
    },
    ai_chat: async (a) => {
      const messages = JSON.parse(a.messages);
      if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
        throw new AiError(`messages must be a list of 1 to ${MAX_MESSAGES} items`);
      }
      for (const m of messages) {
        if (!ROLES.includes(m.role) || typeof m.content !== "string" || m.content.length > MAX_CONTENT) {
          throw new AiError("each message needs a valid role and text content");
        }
      }
      const cfg = configFrom(loadSettings(settingsPath), keys);
      const { text } = await chat(cfg, messages, { fetchImpl });
      return text;
    },
    ai_list_tools_cmd: () => JSON.stringify(TOOLS),
    ai_execute_tool: (a) => JSON.stringify(executeTool(a.project_root, a.tool_name, a.arguments, a.approved)),
  };
}

module.exports = { AiError, validateConfig, chat, loadSettings, saveSettings, createAiCommands, executeTool, TOOLS };
