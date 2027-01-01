// AI assistant backend for the Electron app: provider client, settings, key handling, and the
// 24 implemented project, scene, asset, diagnostic, build, and test tools. Port of src/cli/ai/provider.ts and tools.ts.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");
const fetch = typeof globalThis.fetch === "function" ? globalThis.fetch : require("undici").fetch;
const router = require("./ai-tool-router");
const registry = require("./canonical-tool-registry");

const MAX_MESSAGES = 200;
const MAX_CONTENT = 200_000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ROLES = ["system", "user", "assistant"];

// Known provider presets: base URL, chat path, auth header name, and any extra default headers.
const PROVIDER_PRESETS = {
  "openai-compatible": {
    label: "OpenAI-Compatible (Ollama, LM Studio, local)",
    chatPath: "/chat/completions",
    authHeader: "authorization",
    authScheme: "Bearer",
    defaultBaseUrl: "http://localhost:11434/v1",
  },
  openai: {
    label: "OpenAI (ChatGPT)",
    chatPath: "/v1/chat/completions",
    authHeader: "authorization",
    authScheme: "Bearer",
    defaultBaseUrl: "https://api.openai.com",
  },
  anthropic: {
    label: "Anthropic Claude",
    chatPath: "/v1/messages",
    authHeader: "x-api-key",
    authScheme: "",
    defaultBaseUrl: "https://api.anthropic.com",
  },
  nvidia: {
    label: "NVIDIA NIM",
    chatPath: "/v1/chat/completions",
    authHeader: "authorization",
    authScheme: "Bearer",
    defaultBaseUrl: "https://integrate.api.nvidia.com/v1",
  },
};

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

// Convert messages to Anthropic format (system is separate, user/assistant only).
function toAnthropic(messages) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const msgs = messages.filter((m) => m.role !== "system").map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: m.content,
  }));
  return { system, messages: msgs };
}

// Chat: one non-streaming request to a provider's chat endpoint.
// Supports OpenAI-compatible, OpenAI, Anthropic Claude, and NVIDIA NIM formats.
async function chat(cfg, messages, { signal, fetchImpl } = {}) {
  validateConfig(cfg);
  const key = cfg.apiKey || undefined;
  const timeoutMs = cfg.timeoutMs ?? 60_000;
  const providerPreset = PROVIDER_PRESETS[cfg.provider] || PROVIDER_PRESETS["openai-compatible"];
  const base = cfg.baseUrl.replace(/\/$/, "");
  // Avoid doubling /v1 when baseUrl already includes it (e.g. https://api.example.com/v1).
  const normalizedBase = providerPreset.chatPath.startsWith("/v1")
    ? base.replace(/\/v1$/, "")
    : base;
  const url = `${normalizedBase}${providerPreset.chatPath}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => ctrl.abort(new Error("cancelled"));
  signal?.addEventListener("abort", onAbort, { once: true });
  const doFetch = fetchImpl ?? fetch;
  const headers = { "content-type": "application/json" };
  if (key) {
    headers[providerPreset.authHeader] = providerPreset.authScheme
      ? `${providerPreset.authScheme} ${key}`
      : key;
  }
  // Anthropic requires an anthropic-version header.
  if (providerPreset.authHeader === "x-api-key") {
    headers["anthropic-version"] = "2023-06-01";
  }
  let body;
  if (providerPreset.authHeader === "x-api-key") {
    body = JSON.stringify({
      model: cfg.model,
      max_tokens: 1024,
      system: messages.filter((m) => m.role === "system").map((m) => m.content).join("\n") || "You are a helpful assistant.",
      messages: messages.filter((m) => m.role !== "system").map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
      stream: false,
    });
  } else {
    body = JSON.stringify({ model: cfg.model, messages, stream: false });
  }
  try {
    const res = await doFetch(url, {
      method: "POST",
      headers,
      body,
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
    let text;
    if (providerPreset.authHeader === "x-api-key") {
      // Anthropic: content is an array of blocks.
      text = data?.content?.[0]?.text || "";
    } else {
      text = data?.choices?.[0]?.message?.content || "";
    }
    if (typeof text !== "string" || text.trim() === "") throw new AiError("provider response has no text content");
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
    provider: settings.provider || "openai-compatible",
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
  {
    name: "inspect_project",
    description: "Read the open project manifest, version, and scenes.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_scenes",
    description: "List all scene files in the project's scenes/ directory.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "find_entities",
    description: "Search entities in a scene by name substring.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" }, query: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "inspect_entity",
    description: "Inspect a single entity in a scene by numeric id or exact name.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, name: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "inspect_assets",
    description: "List all assets in the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "validate_scene",
    description: "Validate a scene JSON file against the engine schema.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "delete_entity",
    description: "Delete an entity from a scene. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, recursive: { type: "boolean" } }, required: ["scene", "id"] },
  },
  {
    name: "set_transform",
    description: "Update an entity's position, rotation, or scale. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        scene: { type: "string" },
        id: { type: "number" },
        position: { type: "array", items: { type: "number" } },
        rotation: { type: "array", items: { type: "number" } },
        scale: { type: "array", items: { type: "number" } },
      },
      required: ["scene", "id"],
    },
  },
  {
    name: "rename_entity",
    description: "Rename an entity in a scene. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, name: { type: "string" } }, required: ["scene", "id", "name"] },
  },
  {
    name: "duplicate_entity",
    description: "Duplicate an entity in a scene with a new ID. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, name: { type: "string" } }, required: ["scene", "id"] },
  },
  {
    name: "set_component",
    description: "Set or remove a component property on an entity. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: { scene: { type: "string" }, id: { type: "number" }, component: { type: "string" }, value: {} },
      required: ["scene", "id", "component"],
    },
  },
  {
    name: "save_scene",
    description: "Validate and atomically save a scene JSON object. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, data: { type: "object" } }, required: ["scene", "data"] },
  },
  {
    name: "run_build",
    description: "Run the engine build (npm run build:winter). Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "run_tests",
    description: "Run node --test on a specific test file inside the project. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { testFile: { type: "string" } } },
  },
  {
    name: "get_diagnostics",
    description: "Collect project diagnostics: manifest status, scene validation, missing assets, and runtime info.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "overwrite_asset",
    description: "Safely overwrite an asset file inside assets/. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" }, encoding: { type: "string" } },
      required: ["path", "content"],
    },
  },
  {
    name: "modify_project_config",
    description: "Update fields in winter.project.json (or summer.json). Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { patch: { type: "object" } }, required: ["patch"] },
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

const { spawn, spawnSync } = require("child_process");

const PLANNED_TOOLS = [];

function getDiagnosticsTool(root) {
  const proj = project.openProject(root);
  const scenesDir = project.resolveInProject(root, "scenes");
  const sceneFiles = fs.existsSync(scenesDir)
    ? fs.readdirSync(scenesDir).filter((f) => f.endsWith(".scene.json") || f.endsWith(".json")).sort()
    : [];
  const sceneIssues = [];
  for (const f of sceneFiles) {
    const rel = `scenes/${f}`;
    try {
      const scene = project.loadScene(root, rel);
      project.validateScene(scene);
      const missing = [];
      for (const a of referencedAssets(scene)) {
        try {
          if (!fs.existsSync(project.resolveInProject(root, a))) missing.push(a);
        } catch {
          missing.push(a);
        }
      }
      if (missing.length > 0) sceneIssues.push({ scene: rel, missingAssets: missing });
    } catch (err) {
      sceneIssues.push({ scene: rel, error: err.message });
    }
  }
  return {
    ok: true,
    result: {
      project: proj.name ?? proj.id ?? path.basename(root),
      sceneCount: sceneFiles.length,
      sceneIssues,
      runtime: { node: process.version, platform: process.platform, arch: process.arch },
    },
  };
}

function overwriteAssetTool(root, input, approved) {
  if (!approved) return { ok: false, error: "overwrite_asset requires approval" };
  if (!input || typeof input.path !== "string" || typeof input.content !== "string") {
    return { ok: false, error: "path and content are required" };
  }
  const rel = project.safeRelative(input.path);
  if (!rel.startsWith("assets/")) return { ok: false, error: "overwrite_asset only permits paths inside assets/" };
  const target = project.resolveInProject(root, rel);
  const enc = input.encoding === "base64" ? "base64" : "utf8";
  const buf = Buffer.from(input.content, enc);
  if (buf.length > MAX_FILE_BYTES) return { ok: false, error: `asset exceeds ${MAX_FILE_BYTES} bytes` };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, target);
  return { ok: true, result: { path: rel, bytes: buf.length } };
}

function modifyProjectConfigTool(root, input, approved) {
  if (!approved) return { ok: false, error: "modify_project_config requires approval" };
  if (!input || !input.patch || typeof input.patch !== "object" || Array.isArray(input.patch)) {
    return { ok: false, error: "patch object is required" };
  }
  const manifestName = fs.existsSync(path.join(root, project.PROJECT_FILE)) ? project.PROJECT_FILE : "summer.json";
  const file = project.resolveInProject(root, manifestName);
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  const blocked = new Set(["__proto__", "constructor", "prototype"]);
  const updatedKeys = [];
  for (const [k, v] of Object.entries(input.patch)) {
    if (blocked.has(k)) continue;
    cfg[k] = v;
    updatedKeys.push(k);
  }
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), "utf8");
  fs.renameSync(tmp, file);
  return { ok: true, result: { file: manifestName, updatedKeys } };
}

function isFiniteVec(arr, len) {
  return Array.isArray(arr) && arr.length === len && arr.every((v) => typeof v === "number" && Number.isFinite(v));
}

function saveSceneValidated(root, sceneRel, scene) {
  project.validateScene(scene);
  return project.saveScene(root, sceneRel, scene);
}

function inspectProjectTool(root) {
  return { ok: true, result: { project: project.openProject(root) } };
}

function listScenesTool(root) {
  const dir = project.resolveInProject(root, "scenes");
  if (!fs.existsSync(dir)) return { ok: true, result: { scenes: [] } };
  const scenes = fs.readdirSync(dir)
    .filter((f) => f.endsWith(".scene.json") || f.endsWith(".json"))
    .sort()
    .map((f) => `scenes/${f}`);
  return { ok: true, result: { scenes } };
}

function findEntitiesTool(root, input) {
  if (!input || typeof input.scene !== "string" || !input.scene) return { ok: false, error: "scene path is required" };
  const scene = project.loadScene(root, input.scene);
  const q = typeof input.query === "string" ? input.query.toLowerCase() : "";
  const matches = scene.entities.filter((e) => !q || String(e.name || "").toLowerCase().includes(q));
  return { ok: true, result: { entities: matches } };
}

function inspectEntityTool(root, input) {
  if (!input || typeof input.scene !== "string" || !input.scene) return { ok: false, error: "scene path is required" };
  const scene = project.loadScene(root, input.scene);
  const entity = input.id !== undefined
    ? scene.entities.find((e) => e.id === input.id)
    : scene.entities.find((e) => e.name === input.name);
  if (!entity) return { ok: false, error: "entity not found" };
  return { ok: true, result: { entity } };
}

function inspectAssetsTool(root) {
  return { ok: true, result: { assets: project.listAssets(root) } };
}

function validateSceneTool(root, input) {
  if (!input || typeof input.scene !== "string" || !input.scene) return { ok: false, error: "scene path is required" };
  const scene = project.loadScene(root, input.scene);
  project.validateScene(scene);
  return { ok: true, result: { valid: true, entityCount: scene.entities.length } };
}

function deleteEntityTool(root, input, approved) {
  if (!approved) return { ok: false, error: "delete_entity requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.id !== "number") return { ok: false, error: "scene and numeric id are required" };
  const scene = project.loadScene(root, input.scene);
  const idx = scene.entities.findIndex((e) => e.id === input.id);
  if (idx === -1) return { ok: false, error: `entity ${input.id} not found` };
  const children = scene.entities.filter((e) => e.parent === input.id);
  if (children.length > 0 && !input.recursive) {
    return { ok: false, error: `entity ${input.id} has ${children.length} child(ren); pass recursive: true to delete them` };
  }
  const toRemove = new Set([input.id]);
  if (input.recursive) {
    let added = true;
    while (added) {
      added = false;
      for (const e of scene.entities) {
        if (toRemove.has(e.parent) && !toRemove.has(e.id)) {
          toRemove.add(e.id);
          added = true;
        }
      }
    }
  }
  scene.entities = scene.entities.filter((e) => !toRemove.has(e.id));
  saveSceneValidated(root, input.scene, scene);
  return { ok: true, result: { deleted: Array.from(toRemove) } };
}

function setTransformTool(root, input, approved) {
  if (!approved) return { ok: false, error: "set_transform requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.id !== "number") return { ok: false, error: "scene and numeric id are required" };
  const scene = project.loadScene(root, input.scene);
  const entity = scene.entities.find((e) => e.id === input.id);
  if (!entity) return { ok: false, error: `entity ${input.id} not found` };
  entity.transform = entity.transform || { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  if (input.position !== undefined) {
    if (!isFiniteVec(input.position, 3)) return { ok: false, error: "position must be 3 finite numbers" };
    entity.transform.position = input.position;
  }
  if (input.rotation !== undefined) {
    if (!isFiniteVec(input.rotation, 4)) return { ok: false, error: "rotation must be 4 finite numbers (quaternion)" };
    entity.transform.rotation = input.rotation;
  }
  if (input.scale !== undefined) {
    if (!isFiniteVec(input.scale, 3)) return { ok: false, error: "scale must be 3 finite numbers" };
    entity.transform.scale = input.scale;
  }
  saveSceneValidated(root, input.scene, scene);
  return { ok: true, result: { entity } };
}

function renameEntityTool(root, input, approved) {
  if (!approved) return { ok: false, error: "rename_entity requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.id !== "number" || typeof input.name !== "string" || !input.name.trim()) {
    return { ok: false, error: "scene, numeric id, and non-empty name are required" };
  }
  const scene = project.loadScene(root, input.scene);
  const entity = scene.entities.find((e) => e.id === input.id);
  if (!entity) return { ok: false, error: `entity ${input.id} not found` };
  entity.name = input.name.trim();
  saveSceneValidated(root, input.scene, scene);
  return { ok: true, result: { entity } };
}

function duplicateEntityTool(root, input, approved) {
  if (!approved) return { ok: false, error: "duplicate_entity requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.id !== "number") return { ok: false, error: "scene and numeric id are required" };
  const scene = project.loadScene(root, input.scene);
  const src = scene.entities.find((e) => e.id === input.id);
  if (!src) return { ok: false, error: `entity ${input.id} not found` };
  const id = Math.max(scene.nextId ?? 1, ...scene.entities.map((e) => (typeof e.id === "number" ? e.id + 1 : 1)));
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = id;
  copy.name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : `${src.name} Copy`;
  scene.entities.push(copy);
  scene.nextId = id + 1;
  saveSceneValidated(root, input.scene, scene);
  return { ok: true, result: { entity: copy } };
}

function setComponentTool(root, input, approved) {
  if (!approved) return { ok: false, error: "set_component requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.id !== "number" || typeof input.component !== "string" || !input.component.trim()) {
    return { ok: false, error: "scene, numeric id, and component name are required" };
  }
  const protectedKeys = new Set(["id", "name", "parent", "transform", "__proto__", "constructor", "prototype"]);
  if (protectedKeys.has(input.component)) return { ok: false, error: `component "${input.component}" is protected` };
  const scene = project.loadScene(root, input.scene);
  const entity = scene.entities.find((e) => e.id === input.id);
  if (!entity) return { ok: false, error: `entity ${input.id} not found` };
  if (input.value === null || input.value === undefined) delete entity[input.component];
  else entity[input.component] = input.value;
  saveSceneValidated(root, input.scene, scene);
  return { ok: true, result: { entity } };
}

function saveSceneTool(root, input, approved) {
  if (!approved) return { ok: false, error: "save_scene requires approval" };
  if (!input || typeof input.scene !== "string" || !input.data || typeof input.data !== "object") {
    return { ok: false, error: "scene path and data object are required" };
  }
  saveSceneValidated(root, input.scene, input.data);
  return { ok: true, result: { saved: input.scene, entityCount: input.data.entities.length } };
}

function runBuildTool(root, approved) {
  if (!approved) return { ok: false, error: "run_build requires approval" };
  const res = spawnSync("npm", ["run", "build:winter"], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
    shell: process.platform === "win32",
  });
  const ok = res.status === 0;
  return ok
    ? { ok: true, result: { status: 0, stdout: (res.stdout || "").slice(-4000) } }
    : { ok: false, error: (res.stderr || res.stdout || "build failed").slice(-4000) };
}

function runTestsTool(root, input, approved) {
  if (!approved) return { ok: false, error: "run_tests requires approval" };
  if (!input || typeof input.testFile !== "string" || !input.testFile.trim()) {
    return { ok: false, error: "testFile is required for run_tests" };
  }
  const safe = project.safeRelative(input.testFile.trim());
  const res = spawnSync(process.execPath, ["--test", safe], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
  });
  const ok = res.status === 0;
  return ok
    ? { ok: true, result: { status: 0, stdout: (res.stdout || "").slice(-4000) } }
    : { ok: false, error: (res.stderr || res.stdout || "tests failed").slice(-4000) };
}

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
  const scene = project.loadScene(root, input.scene);
  const id = Math.max(scene.nextId ?? 1, ...scene.entities.map((e) => (typeof e.id === "number" ? e.id + 1 : 1)));
  if (input.parent !== undefined && input.parent !== null && !scene.entities.some((e) => e.id === input.parent)) {
    return { ok: false, error: `parent entity ${input.parent} does not exist` };
  }
  const transform = input.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  if (!isFiniteVec(transform.position, 3) || !isFiniteVec(transform.rotation, 4) || !isFiniteVec(transform.scale, 3)) {
    return { ok: false, error: "invalid transform: position(3), rotation(4), and scale(3) must be finite numbers" };
  }
  const entity = { id, name: input.name.trim(), parent: input.parent ?? null, transform };
  scene.entities.push(entity);
  scene.nextId = id + 1;
  saveSceneValidated(root, input.scene, scene);
  return { ok: true, result: { entity } };
}

function addTerrainTool(root, input, approved) {
  if (!approved) return { ok: false, error: "add_terrain requires approval" };
  if (!input || typeof input.scene !== "string" || typeof input.name !== "string" || !input.name.trim()) {
    return { ok: false, error: "scene and name are required" };
  }
  const scene = project.loadScene(root, input.scene);
  const next = terrain.addTerrain(scene, input.name.trim(), {
    size: input.size ?? [64, 64],
    resolution: input.resolution ?? 33,
    height: input.height ?? 16,
    seed: input.seed ?? 0,
  });
  saveSceneValidated(root, input.scene, next);
  const created = next.entities[next.entities.length - 1];
  return { ok: true, result: { entity: created } };
}

function executeTool(root, name, argsJson, approved) {
  try {
    const input = argsJson ? JSON.parse(argsJson) : {};
    if (name === "read_project_file") return readProjectFile(root, input);
    if (name === "write_project_file") return writeProjectFiles(root, input, approved === true);
    if (name === "list_tools") return { ok: true, result: { tools: TOOLS } };
    if (name === "inspect_project") return inspectProjectTool(root);
    if (name === "list_scenes") return listScenesTool(root);
    if (name === "find_entities") return findEntitiesTool(root, input);
    if (name === "inspect_entity") return inspectEntityTool(root, input);
    if (name === "inspect_assets") return inspectAssetsTool(root);
    if (name === "validate_scene") return validateSceneTool(root, input);
    if (name === "inspect_scene") return inspectSceneTool(root, input);
    if (name === "check_missing_assets") return checkMissingAssetsTool(root, input);
    if (name === "create_entity") return createEntityTool(root, input, approved === true);
    if (name === "add_terrain") return addTerrainTool(root, input, approved === true);
    if (name === "delete_entity") return deleteEntityTool(root, input, approved === true);
    if (name === "set_transform") return setTransformTool(root, input, approved === true);
    if (name === "rename_entity") return renameEntityTool(root, input, approved === true);
    if (name === "duplicate_entity") return duplicateEntityTool(root, input, approved === true);
    if (name === "set_component") return setComponentTool(root, input, approved === true);
    if (name === "save_scene") return saveSceneTool(root, input, approved === true);
    if (name === "run_build") return runBuildTool(root, approved === true);
    if (name === "run_tests") return runTestsTool(root, input, approved === true);
    if (name === "get_diagnostics") return getDiagnosticsTool(root);
    if (name === "overwrite_asset") return overwriteAssetTool(root, input, approved === true);
    if (name === "modify_project_config") return modifyProjectConfigTool(root, input, approved === true);
    if (name === "generate_3d_model") return generateShapeTool(input, approved === true);
    if (name === "generate_texture") return generateTextureTool(input, approved === true);
    if (name === "create_game_from_story") return generateGameTool(input, approved === true);
    if (PLANNED_TOOLS.includes(name)) return { ok: false, error: `${name} is not available yet` };
    return { ok: false, error: `unknown tool ${name}` };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function killTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === "win32") {
    try {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      try { child.kill(); } catch { /* ignore */ }
    }
  } else {
    try { child.kill("SIGTERM"); } catch { /* ignore */ }
  }
}

function runBuildToolAsync(root, approved) {
  if (!approved) return Promise.resolve({ ok: false, error: "run_build requires approval" });
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "build:winter"], {
      cwd: root,
      shell: process.platform === "win32",
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (payload) => { if (!settled) { settled = true; clearTimeout(timer); resolve(payload); } };
    const timer = setTimeout(() => {
      killTree(child);
      done({ ok: false, error: "build timed out after 120s" });
    }, 120_000);
    child.stdout?.on("data", (d) => { stdout = (stdout + d).slice(-4000); });
    child.stderr?.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
    child.on("error", (err) => done({ ok: false, error: err.message }));
    child.on("close", (code) => {
      done(code === 0
        ? { ok: true, result: { status: 0, stdout } }
        : { ok: false, error: stderr || stdout || `build failed (exit ${code})` });
    });
  });
}

function runTestsToolAsync(root, input, approved) {
  if (!approved) return Promise.resolve({ ok: false, error: "run_tests requires approval" });
  if (!input || typeof input.testFile !== "string" || !input.testFile.trim()) {
    return Promise.resolve({ ok: false, error: "testFile is required for run_tests" });
  }
  const safe = project.safeRelative(input.testFile.trim());
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--test", safe], { cwd: root });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (payload) => { if (!settled) { settled = true; clearTimeout(timer); resolve(payload); } };
    const timer = setTimeout(() => {
      killTree(child);
      done({ ok: false, error: "tests timed out after 120s" });
    }, 120_000);
    child.stdout?.on("data", (d) => { stdout = (stdout + d).slice(-4000); });
    child.stderr?.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
    child.on("error", (err) => done({ ok: false, error: err.message }));
    child.on("close", (code) => {
      done(code === 0
        ? { ok: true, result: { status: 0, stdout } }
        : { ok: false, error: stderr || stdout || `tests failed (exit ${code})` });
    });
  });
}

async function executeToolAsync(root, name, argsJson, approved) {
  try {
    const input = argsJson ? JSON.parse(argsJson) : {};
    if (name === "run_build") return await runBuildToolAsync(root, approved === true);
    if (name === "run_tests") return await runTestsToolAsync(root, input, approved === true);
    return executeTool(root, name, argsJson, approved);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// AI generation tool implementations — call the Python generation service.
async function generateShapeTool(input, approved) {
  if (!approved) return { ok: false, error: "generate_3d_model requires approval" };
  const { prompt, output_path, image_path } = input;
  if (!prompt || typeof prompt !== "string") throw new AiError("prompt is required");
  const res = await fetchAIService("/generate/shape", {
    prompt,
    output_dir: output_path || "assets/generated",
    image_path: image_path || "",
  });
  if (!res.ok) throw new AiError(res.error || "shape generation failed");
  return { ok: true, asset: res.asset, prompt, mode: res.mode };
}

async function generateTextureTool(input, approved) {
  if (!approved) return { ok: false, error: "generate_texture requires approval" };
  const { prompt, model_path, output_path } = input;
  if (!prompt || typeof prompt !== "string") throw new AiError("prompt is required");
  const res = await fetchAIService("/generate/texture", {
    prompt,
    model_path: model_path || "",
    output_dir: output_path || "assets/generated",
  });
  if (!res.ok) throw new AiError(res.error || "texture generation failed");
  return { ok: true, asset: res.asset, prompt, model: model_path, mode: res.mode };
}

async function generateGameTool(input, approved) {
  if (!approved) return { ok: false, error: "create_game_from_story requires approval" };
  const { story, output_dir } = input;
  if (!story || typeof story !== "string") throw new AiError("story is required");
  const res = await fetchAIService("/generate/game", { story, output_dir: output_dir || "projects/generated" });
  if (!res.ok) throw new AiError(res.error || "game generation failed");
  return { ok: true, project: res.project, game: res.game, story };
}

// Builds the AI command handlers. settingsPath and secrets are supplied by the host.
function createAiCommands({ settingsPath, secrets, fetchImpl }) {
  const keys = makeKeyApi(secrets);

  // Wire the real backend executor into the AI tool router so tools actually execute
  // instead of returning fake success.
  router.setExecuteTool((toolName, args, root = "") => {
    return executeTool(root, toolName, JSON.stringify(args), true);
  });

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
    ai_list_providers_cmd: () => JSON.stringify(Object.entries(PROVIDER_PRESETS).map(([key, p]) => ({ key, label: p.label, defaultBaseUrl: p.defaultBaseUrl, authHeader: p.authHeader }))),
    ai_execute_tool: (a) => {
      if (a.tool_name === "run_build" || a.tool_name === "run_tests") {
        return executeToolAsync(a.project_root, a.tool_name, a.arguments, a.approved).then((r) => JSON.stringify(r));
      }
      return JSON.stringify(executeTool(a.project_root, a.tool_name, a.arguments, a.approved));
    },
    ai_generate_shape: async (a) => {
      const { prompt, output_path, image_path } = a;
      if (!prompt || typeof prompt !== "string") throw new AiError("prompt is required");
      const res = await fetchAIService("/generate/shape", {
        prompt,
        output_dir: output_path || "assets/generated",
        image_path: image_path || "",
        project_root: a.project_root || "",
      });
      if (!res.ok) throw new AiError(res.error || "shape generation failed");
      return JSON.stringify({ ok: true, asset: res.asset, prompt, mode: res.mode });
    },
    ai_generate_texture: async (a) => {
      const { prompt, model_path, output_path } = a;
      if (!prompt || typeof prompt !== "string") throw new AiError("prompt is required");
      const res = await fetchAIService("/generate/texture", {
        prompt,
        model_path: model_path || "",
        output_dir: output_path || "assets/generated",
        project_root: a.project_root || "",
      });
      if (!res.ok) throw new AiError(res.error || "texture generation failed");
      return JSON.stringify({ ok: true, asset: res.asset, prompt, model: model_path, mode: res.mode });
    },
    ai_generate_game: async (a) => {
      const { story, output_dir } = a;
      if (!story || typeof story !== "string") throw new AiError("story is required");
      const res = await fetchAIService("/generate/game", { story, output_dir: output_dir || "projects/generated" });
      if (!res.ok) throw new AiError(res.error || "game generation failed");
      return JSON.stringify({ ok: true, project: res.project, game: res.game, story });
    },
    // ---- Intelligent Tool Router commands ----
    ai_list_tools_cmd: () => JSON.stringify(router.getAllToolsCompact()),
    ai_list_providers_cmd: () => JSON.stringify(Object.entries(require("./canonical-tool-registry").INTENT_MAP).map(([k, v]) => ({ key: k, keywords: v.keywords, tools: v.tools }))),
    ai_select_tools: (a) => {
      const { message, context } = a || {};
      const selection = router.selectTools(message || "", context || {});
      return JSON.stringify(selection);
    },
    ai_search_tools: (a) => {
      const { query } = a || {};
      if (!query || typeof query !== "string") throw new AiError("query is required");
      const results = router.searchTools(query);
      return JSON.stringify(results.map((t) => ({ name: t.name, category: t.category, compact: router.COMPACT[t.name] || t.description, permission: t.permission })));
    },
    ai_get_tool_schema: (a) => {
      const { name } = a || {};
      if (!name || typeof name !== "string") throw new AiError("name is required");
      const schema = router.getToolSchema(name);
      if (!schema) throw new AiError(`Unknown tool: ${name}`);
      return JSON.stringify(schema);
    },
    ai_build_plan: (a) => {
      const { task } = a || {};
      if (!task || typeof task !== "string") throw new AiError("task is required");
      const plan = router.buildPlan(task);
      return JSON.stringify(plan);
    },
    ai_create_session: (a) => {
      const { sessionId } = router.createSession(a?.projectRoot || "");
      return JSON.stringify({ sessionId, maxSteps: router.MAX_STEPS });
    },
    ai_execute_step: async (a) => {
      const { sessionId, tool, args, approved } = a || {};
      if (!sessionId || typeof sessionId !== "string") throw new AiError("sessionId is required");
      if (!tool || typeof tool !== "string") throw new AiError("tool is required");
      const result = await router.executeStep(sessionId, tool, args || {}, approved === true);
      // Record audit entry
      router.auditEntry(sessionId, tool, args || {}, result, approved === true);
      return JSON.stringify(result);
    },
    ai_get_session: (a) => {
      const { sessionId } = a || {};
      if (!sessionId) throw new AiError("sessionId is required");
      return JSON.stringify(router.getSessionState(sessionId));
    },
    ai_approve_step: (a) => {
      const { sessionId, step } = a || {};
      if (!sessionId) throw new AiError("sessionId is required");
      if (!step || typeof step !== "number") throw new AiError("step is required");
      return JSON.stringify(router.approveStep(sessionId, step));
    },
    ai_verify_execution: async (a) => {
      const { sessionId, expectedEntities } = a || {};
      if (!sessionId) throw new AiError("sessionId is required");
      const report = await router.verifyExecution(sessionId, expectedEntities || []);
      return JSON.stringify(report);
    },
    ai_classify_intent: (a) => {
      const { message } = a || {};
      if (!message || typeof message !== "string") throw new AiError("message is required");
      const intent = router.classifyIntent(message);
      return JSON.stringify({ intent: intent ? intent.intent : "unknown", keywords: intent ? intent.keywords : [] });
    },
  };
}

// ---- AI generation service client (Python worker: Hunyuan3D-2 + NovelToGame) ----
const AI_GENERATION_SERVICE_URL = process.env.WINTER_AI_GEN_URL || "http://127.0.0.1:8765";

async function fetchAIService(path, body) {
  try {
    const res = await fetch(`${AI_GENERATION_SERVICE_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return await res.json();
  } catch (err) {
    return { ok: false, error: `AI generation service unavailable: ${err.message}` };
  }
}

module.exports = { AiError, validateConfig, chat, loadSettings, saveSettings, createAiCommands, executeTool, executeToolAsync, TOOLS: registry.TOOLS, fetchAIService, router };
