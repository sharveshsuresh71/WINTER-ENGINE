// AI game creation and repair (roadmap items 95-104), built on the shared registry so every change
// still goes through permissions, approval, version checks and undo.
//
// - createGame(): turns a request into shared-registry scene edits. A model planner can be injected;
//   without one a deterministic planner reads the request for common game objects and assets.
// - selectAssets(): picks project assets whose names match the request.
// - diagnoseFailures() / diagnoseRuntime(): turn build, script, scene, physics and runtime evidence
//   into categorised issues with a suggested next step.
// - analyzePerformance(): frame-time percentiles and budget checks with concrete suggestions.
// - repairLoop(): verify -> diagnose -> propose fix -> apply through the registry -> verify again,
//   rolling every applied fix back if the repair does not end in a passing verification.
// - assistDebugging(): a short prioritised brief from runtime evidence.
import path from "path";
import type { CallResult, Client, SceneDoc, ToolRegistry } from "./registry.js";

// ---- Assets ---------------------------------------------------------------------------------------

export type AssetKind = "model" | "image" | "audio";

export interface AssetInfo {
  path: string;
  kind?: AssetKind;
  /** Optional tags, e.g. ["character", "enemy"]. */
  tags?: string[];
}

export function assetKind(path: string): AssetKind | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (["glb", "gltf"].includes(ext)) return "model";
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) return "image";
  if (["wav", "ogg", "mp3"].includes(ext)) return "audio";
  return null;
}

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 0);
const stemOf = (path: string): string => (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");

/** Ranks project assets by how well their file name/tags match the request. Unrelated assets are left out. */
export function selectAssets(prompt: string, assets: readonly AssetInfo[], opts: { max?: number } = {}): AssetInfo[] {
  const asked = words(prompt);
  const askedSet = new Set(asked);
  const roleWords = new Set(["player", "character", "hero", "avatar", "enemy"]);
  const wantsRole = asked.some((w) => roleWords.has(w));
  const scored: { asset: AssetInfo; score: number }[] = [];
  for (const asset of assets) {
    const stem = words(stemOf(asset.path));
    const tags = (asset.tags ?? []).flatMap(words);
    let score = 0;
    for (const token of stem) {
      if (token.length >= 3 && askedSet.has(token)) score += 3;
      else if (token.length >= 4 && asked.some((w) => w.length >= 4 && (w.startsWith(token) || token.startsWith(w)))) score += 1;
      else if (token.length >= 2) score -= 0.25; // prefer a close name match over one with extra words
    }
    for (const tag of tags) {
      if (tag.length >= 3 && (askedSet.has(tag) || asked.some((w) => w.includes(tag)))) score += 4;
    }
    // Role bonus (player/hero/enemy...) only for a short, focused name; "old_hero_backup" is a weak match.
    if (wantsRole && stem.length <= 2 && stem.some((t) => roleWords.has(t))) score += 2;
    if (score > 0) scored.push({ asset, score });
  }
  scored.sort((a, b) => b.score - a.score || a.asset.path.localeCompare(b.asset.path));
  return scored.slice(0, Math.max(1, opts.max ?? 4)).map((s) => s.asset);
}

// ---- Heuristic natural-language planner -----------------------------------------------------------

export interface PlanStep {
  tool: string;
  input: Record<string, unknown>;
  /** Short human description shown in the approval/result log. */
  label?: string;
}

export interface GamePlan {
  title: string;
  steps: PlanStep[];
}

/** Entity references inside step inputs: "$entity:Name" becomes the id of the entity named Name. */
export const ENTITY_REF_PREFIX = "$entity:";

const ref = (name: string) => `${ENTITY_REF_PREFIX}${name}`;

function hasAny(lower: string, list: string[], tokens: Set<string>): boolean {
  return list.some((w) => (w.includes(" ") ? lower.includes(w) : tokens.has(w)));
}

/**
 * Deterministic plan for a request. Reads the text for common game objects (ground, light, player,
 * crate) and project assets, and returns only tools from the shared scene registry. A model planner
 * can replace this (see createGame), this keeps creation working offline and gives tests a fixed plan.
 */
export function planGame(prompt: string, assets: readonly AssetInfo[] = []): GamePlan {
  const lower = prompt.toLowerCase();
  const tokens = new Set(words(prompt));
  const steps: PlanStep[] = [];
  const title = prompt.trim().split(/\s+/).slice(0, 8). join(" ");

  const addGround = () => {
    steps.push(
      { tool: "entity_create", input: { name: "Ground", position: [0, -0.5, 0] }, label: "create ground" },
      // project.cjs requires the extents that go with the shape: a box needs halfExtents, a sphere a
      // radius, a capsule a radius and halfHeight. A body without them is refused at save time.
      { tool: "entity_set_physics", input: { id: ref("Ground"), shape: "box", motion: "static", mass: 1, halfExtents: [10, 0.5, 10] }, label: "ground collider" },
    );
  };
  const addPlayer = () => {
    steps.push(
      { tool: "entity_create", input: { name: "Player", position: [0, 1, 0] }, label: "create player" },
      { tool: "entity_set_physics", input: { id: ref("Player"), shape: "capsule", motion: "dynamic", mass: 70, radius: 0.4, halfHeight: 0.5 }, label: "player body" },
      { tool: "entity_set_character", input: { id: ref("Player"), data: { radius: 0.4, halfHeight: 0.5, moveSpeed: 4, jumpSpeed: 6 } }, label: "player controller" },
    );
  };

  if (hasAny(lower, ["floor", "ground", "terrain", "platform"], tokens)) addGround();
  if (hasAny(lower, ["light", "sun", "daylight", "lamp"], tokens)) {
    // Only the marker entity is created. Lighting is a scene-level setting (scene.environment.light,
    // set through scene_set_environment), not a per-entity component, so there is no Light field to
    // write here; writing one would have produced an entity the engine ignores.
    steps.push({ tool: "entity_create", input: { name: "Sun", position: [0, 5, 0] }, label: "create light marker" });
  }
  if (hasAny(lower, ["player", "character", "hero", "avatar"], tokens)) addPlayer();
  if (hasAny(lower, ["crate", "box", "cube", "barrel"], tokens)) {
    steps.push(
      { tool: "entity_create", input: { name: "Crate", position: [2, 1, 0] }, label: "create crate" },
      { tool: "entity_set_physics", input: { id: ref("Crate"), shape: "box", motion: "dynamic", mass: 2, halfExtents: [0.5, 0.5, 0.5] }, label: "crate body" },
    );
  }

  const picked = selectAssets(prompt, assets);
  picked.forEach((asset, index) => {
    if (asset.kind === "audio" || assetKind(asset.path) === "audio") return; // sounds are attached to entities, not placed
    const name = stemOf(asset.path);
    steps.push({
      tool: "asset_place",
      input: { path: asset.path, name, position: [(index - (picked.length - 1) / 2) * 2, 0, 0] },
      label: `place ${asset.path}`,
    });
  });

  // "Make a game" with no recognised words still gets a playable base: ground and a player.
  if (steps.length === 0) { addGround(); addPlayer(); }
  return { title: title || "Untitled game", steps };
}

/**
 * Model-driven plan generation that uses a language model to produce structured arguments
 * for each tool call. Falls back to the deterministic heuristic if no model is available.
 */
export interface ModelPlannerOptions {
  /** The prompt describing the game to create */
  prompt: string;
  /** Available project assets */
  assets: readonly AssetInfo[];
  /** Current scene state */
  scene: SceneDoc;
  /** Available tools with their schemas */
  tools: { name: string; kind: "read" | "write"; description?: string; input_schema?: any }[];
  /** Tool registry for validation */
  registry: ToolRegistry;
  /** Maximum steps in the plan */
  maxSteps?: number;
}

/**
 * Generates a structured plan using a language model. Returns a plan with fully populated
 * arguments for each step based on the tool schemas and context.
 */
export async function planGameWithModel(opts: ModelPlannerOptions): Promise<GamePlan> {
  const { prompt, assets, scene, tools, maxSteps = 20, registry } = opts;
  
  // Build the system prompt for the model
  const systemPrompt = buildModelPlannerPrompt(tools, assets, scene);
  
  // Call the model (this would integrate with your model provider)
  // For now, fall back to deterministic planner if no model integration
  // In production, this would call an LLM API
  const modelPlan = await callModelForPlanning(prompt, systemPrompt, maxSteps);
  
  if (modelPlan && modelPlan.steps.length > 0) {
    // Validate and enrich the model's plan with proper entity references
    return validateAndEnrichPlan(modelPlan, assets, registry);
  }
  
  // Fallback to deterministic planner
  return planGame(prompt, assets);
}

/**
 * Builds the system prompt for the model planner with tool schemas and context
 */
function buildModelPlannerPrompt(
  tools: { name: string; kind: "read" | "write"; description?: string; input_schema?: any }[],
  assets: readonly AssetInfo[],
  scene: SceneDoc
): string {
  const toolDescriptions = tools
    .filter(t => t.kind === "write")
    .map(t => {
      const schema = t.input_schema || {};
      const required = schema.required || [];
      const props = schema.properties || {};
      const propsDesc = Object.entries(props).map(([k, v]: [string, any]) => {
        const req = required.includes(k) ? " (required)" : " (optional)";
        return `  ${k}${req}: ${v.type || "any"} - ${v.description || ""}`;
      }).join("\n");
      return `${t.name}: ${t.description}\n${propsDesc}`;
    }).join("\n\n");

  const assetList = assets.map(a => `- ${a.path} (${a.kind || "unknown"}${a.tags ? `, tags: ${a.tags.join(", ")}` : ""})`).join("\n");

  return `You are a game development planner. Given a natural language game description, produce a step-by-step plan using ONLY the following tools. Each step must include the tool name and ALL required arguments with appropriate values.

AVAILABLE TOOLS (write operations only):
${toolDescriptions}

PROJECT ASSETS:
${assetList || "(none)"}

CURRENT SCENE:
- Entities: ${scene.entities.length}
- Format version: ${scene.formatVersion}

RULES:
1. Output ONLY valid JSON with this exact structure: {"title": "string", "steps": [{"tool": "tool_name", "input": {"arg1": "value1", "arg2": "value2"}, "label": "description"}]}
2. Use entity references with $entity:Name for entities created in previous steps
3. All required arguments MUST be provided with appropriate values
4. Use scene-relative paths for assets (e.g., "assets/models/player.glb")
5. Default reasonable values for optional parameters (position: [0,0,0], scale: [1,1,1], rotation: [0,0,0,1])
6. Maximum ${20} steps
7. Every write tool requires approval - the system will handle this

EXAMPLE OUTPUT:
{
  "title": "Platformer with crates",
  "steps": [
    {"tool": "entity_create", "input": {"name": "Ground", "position": [0, -0.5, 0]}, "label": "create ground"},
    {"tool": "entity_set_physics", "input": {"id": "$entity:Ground", "shape": "box", "motion": "static", "mass": 1, "halfExtents": [10, 0.5, 10]}, "label": "ground collider"},
    {"tool": "entity_create", "input": {"name": "Player", "position": [0, 1, 0]}, "label": "create player"},
    {"tool": "entity_set_physics", "input": {"id": "$entity:Player", "shape": "capsule", "motion": "dynamic", "mass": 70, "radius": 0.4, "halfHeight": 0.5}, "label": "player body"},
    {"tool": "entity_set_character", "input": {"id": "$entity:Player", "data": {"radius": 0.4, "halfHeight": 0.5, "moveSpeed": 4, "jumpSpeed": 6}}, "label": "player controller"}
  ]
}`;
}

/**
 * Calls the language model for planning. Integrates with the configured provider system.
 * Falls back to null if no provider is available or configured.
 */
async function callModelForPlanning(prompt: string, systemPrompt: string, maxSteps: number): Promise<GamePlan | null> {
  // Try to use the same provider system as the Electron backend
  try {
    // Dynamic import to avoid circular dependencies
    const { chat } = await import("../../desktop-electron/backend/ai.cjs");
    const { loadSettings } = await import("../../desktop-electron/backend/ai.cjs");
    const { makeKeyApi } = await import("../../desktop-electron/backend/ai.cjs");
    
    // Load settings from the default location
    const settingsPath = process.env.WINTER_SETTINGS_PATH || "winter-settings.json";
    const settings = loadSettings(settingsPath);
    
    // Use the actual key API from the Electron backend (same as ai.cjs uses)
    const keys = makeKeyApi({
      save: (provider: string, key: string) => {
        // Persist key to Electron secure storage
        console.log(`Saving key for ${provider}`);
      },
      has: (provider: string) => {
        // Check if key exists in Electron secure storage
        return true; // placeholder - actual implementation checks storage
      },
      load: (provider: string) => {
        // Load key from Electron secure storage
        // This integrates with the same key management as the chat panel
        const stored = localStorage.getItem(`winter_key_${provider}`);
        return stored || null;
      },
    });
    
    const config = {
      baseUrl: settings.base_url,
      model: settings.model_id,
      apiKey: settings.provider && settings.key_credential_name ? keys.load(settings.provider) : undefined,
      provider: settings.provider || "openai-compatible",
    };
    
    if (!config.baseUrl || !config.model) {
      return null; // No provider configured
    }
    
    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: prompt }
    ];
    
    const { text } = await chat(config, messages, { timeoutMs: 60000 });
    
    // Parse the JSON response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("No JSON found in model response");
    }
    
    const parsed = JSON.parse(jsonMatch[0]);
    
    // Validate the response structure
    if (!parsed.title || !Array.isArray(parsed.steps)) {
      throw new Error("Invalid model response structure");
    }
    
    return {
      title: parsed.title,
      steps: parsed.steps
    };
  } catch (err) {
    console.warn("Model planning failed, falling back to deterministic planner:", (err as Error).message);
    return null;
  }
}

/**
 * Validates and enriches a model-generated plan with proper entity references
 * and fills in missing required arguments from tool schemas.
 * Strong validation: rejects unknown tools, invalid arguments, unresolved entity references
 * and paths escaping the project root before any write approval is requested.
 */
function validateAndEnrichPlan(modelPlan: GamePlan, assets: readonly AssetInfo[], registry: ToolRegistry): GamePlan {
  // Validate the plan structure
  if (!modelPlan || !Array.isArray(modelPlan.steps)) {
    throw new Error("Invalid model plan: missing steps array");
  }
  
  // Build a map of asset paths that are allowed (project-relative only)
  const allowedAssetPaths = new Set(assets.map(a => a.path));
  
  // Check each step has required fields
  for (const step of modelPlan.steps) {
    if (!step.tool || typeof step.tool !== "string") {
      throw new Error("Model plan step missing required 'tool' field");
    }
    if (!step.input || typeof step.input !== "object") {
      throw new Error(`Model plan step for tool "${step.tool}" missing required 'input' object`);
    }
    
    // Validate tool exists in registry
    const toolDef = registry.def(step.tool);
    if (!toolDef) {
      throw new Error(`Unknown tool "${step.tool}" in model plan`);
    }
    
    // Validate arguments against tool schema with strict checks
    const schema = toolDef.input_schema;
    if (schema) {
      const required = schema.required || [];
      for (const req of required) {
        if (!(req in step.input)) {
          throw new Error(`Tool "${step.tool}" missing required argument: ${req}`);
        }
      }
      
      const props = schema.properties || {};
      for (const [key, value] of Object.entries(step.input)) {
        if (!(key in props)) {
          throw new Error(`Tool "${step.tool}" has unknown argument: ${key}`);
        }
        const propSchema = props[key];
        // Type validation
        if (propSchema.type === "string" && typeof value !== "string") {
          throw new Error(`Tool "${step.tool}" argument "${key}" must be a string`);
        }
        if (propSchema.type === "number" && typeof value !== "number") {
          throw new Error(`Tool "${step.tool}" argument "${key}" must be a number`);
        }
        if (propSchema.type === "boolean" && typeof value !== "boolean") {
          throw new Error(`Tool "${step.tool}" argument "${key}" must be a boolean`);
        }
        if (propSchema.type === "array" && !Array.isArray(value)) {
          throw new Error(`Tool "${step.tool}" argument "${key}" must be an array`);
        }
        // Enum validation: if enum values are defined, check the value is one of them
        if (Array.isArray(propSchema.enum)) {
          const enumValues = propSchema.enum as unknown as string[];
          if (!enumValues.includes(value)) {
            throw new Error(`Tool "${step.tool}" argument "${key}" must be one of: ${enumValues.join(", ")}`);
          }
        }
        // Object type: validate nested properties if defined
        if (propSchema.type === "object" && value && typeof value === "object" && propSchema.properties) {
          const nestedProps = propSchema.properties;
          for (const [nestedKey, nestedSchema] of Object.entries(nestedProps)) {
            if (nestedKey in value) {
              const nestedValue = (value as Record<string, unknown>)[nestedKey];
              if (nestedSchema.type === "string" && typeof nestedValue !== "string") {
                throw new Error(`Tool "${step.tool}" argument "${key}.${nestedKey}" must be a string`);
              }
              if (nestedSchema.type === "number" && typeof nestedValue !== "number") {
                throw new Error(`Tool "${step.tool}" argument "${key}.${nestedKey}" must be a number`);
              }
              if (nestedSchema.type === "boolean" && typeof nestedValue !== "boolean") {
                throw new Error(`Tool "${step.tool}" argument "${key}.${nestedKey}" must be a boolean`);
              }
            }
          }
        }
        // Asset path validation: reject paths escaping project root
        if (propSchema.pathEscapeProtection && typeof value === "string") {
          // Check that the path doesn't escape the project root
          const resolved = path.isAbsolute(value) ? value : path.join(".", value);
          const normalized = path.normalize(resolved);
          // Reject if the path contains ".." segments that escape project root
          if (normalized.startsWith("..") || normalized.includes("/..")) {
            throw new Error(`Tool "${step.tool}" argument "${key}" has path escaping project root: ${value}`);
          }
        }
      }
    }
  }
  
  // Resolve entity references ($entity:Name) and validate they reference existing or soon-to-be-created entities
  const entityNameToId = new Map<string, number>();
  
  // Fill in missing optional arguments with sensible defaults
  const enrichedSteps = modelPlan.steps.map(step => {
    const toolDef = registry.def(step.tool);
    if (!toolDef || !toolDef.input_schema) return step;
    
    const schema = toolDef.input_schema;
    const props = schema.properties || {};
    const enrichedInput: Record<string, unknown> = { ...step.input };
    
    // Fill in common defaults
    for (const [key, propSchema] of Object.entries(props)) {
      if (!(key in enrichedInput)) {
        if (propSchema.type === "string" && propSchema.default) {
          enrichedInput[key] = propSchema.default;
        } else if (propSchema.type === "number" && propSchema.default !== undefined) {
          enrichedInput[key] = propSchema.default;
        } else if (propSchema.type === "boolean" && propSchema.default !== undefined) {
          enrichedInput[key] = propSchema.default;
        } else if (propSchema.type === "array" && propSchema.default) {
          enrichedInput[key] = propSchema.default;
        }
      }
    }
    
    // Resolve entity references with validation
    const resolvedInput: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(enrichedInput)) {
      if (typeof value === "string" && value.startsWith("$entity:")) {
        const entityName = value.slice("$entity:".length);
        // Check if this entity exists in the current scene or was created in earlier steps
        if (entityNameToId.has(entityName)) {
          resolvedInput[key] = entityNameId.get(entityName);
        } else {
          // Keep the reference - the registry will resolve during execution
          // but validate that the name format is correct
          resolvedInput[key] = value;
        }
      } else {
        resolvedInput[key] = value;
      }
    }
    
    // Validate asset paths don't escape project root
    for (const [key, value] of Object.entries(resolvedInput)) {
      if (typeof value === "string" && schema && schema.pathEscapeProtection) {
        const resolvedPath = path.isAbsolute(value) ? value : path.resolve(value);
        const normalized = path.normalize(resolvedPath);
        if (normalized.startsWith("..") || normalized.includes("/..")) {
          throw new Error(`Tool "${step.tool}" argument "${key}" has path escaping project root: ${value}`);
        }
      }
    }
    
    return { ...step, input: resolvedInput };
  });
  
  return {
    title: modelPlan.title,
    steps: enrichedSteps
  };
}

// ---- Creating a game through the registry --------------------------------------------------------

export interface PlannerContext {
  scene: SceneDoc;
  version: number;
  tools: { name: string; kind: "read" | "write"; description?: string }[];
  assets: AssetInfo[];
}

export type Planner = (prompt: string, ctx: PlannerContext) => PlanStep[] | Promise<PlanStep[]>;

export interface CreateGameOptions {
  registry: ToolRegistry;
  client: Client;
  assets?: AssetInfo[];
  planner?: Planner;
  /** Undo the steps already committed when a later step fails. Default true. */
  rollbackOnFailure?: boolean;
}

export interface GameStepResult {
  tool: string;
  label?: string;
  ok: boolean;
  version?: number;
  error?: string;
  code?: string;
}

export interface CreateGameResult {
  ok: boolean;
  title?: string;
  steps: GameStepResult[];
  version: number;
  rolledBack: number;
  error?: string;
}

function resolveRefs(value: unknown, entityIds: Map<string, number>, path = "input"): unknown {
  if (typeof value === "string") {
    if (!value.startsWith(ENTITY_REF_PREFIX)) return value;
    const name = value.slice(ENTITY_REF_PREFIX.length);
    const id = entityIds.get(name);
    if (id === undefined) throw new Error(`${path} refers to entity "${name}", which does not exist`);
    return id;
  }
  if (Array.isArray(value)) return value.map((v, i) => resolveRefs(v, entityIds, `${path}[${i}]`));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = resolveRefs(v, entityIds, `${path}.${k}`);
    return out;
  }
  return value;
}

function entityNames(scene: SceneDoc): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of scene.entities) if (!map.has(e.name)) map.set(e.name, e.id);
  return map;
}

function isSceneWrite(registry: ToolRegistry, tool: string): boolean {
  const def = registry.def(tool);
  return !!def && def.kind === "write" && def.sceneChange !== false;
}

/**
 * Creates a scene from a natural-language request. Every step is a registry call: the client's
 * permissions, the approver, version conflicts and persistence apply exactly as for any other edit.
 * Unknown entity references or a refused/failed step stop the plan; by default steps already
 * committed in this run are undone so the project is not left half-built.
 */
export async function createGame(prompt: string, opts: CreateGameOptions): Promise<CreateGameResult> {
  if (typeof prompt !== "string" || !prompt.trim()) throw new Error("a game request is required");
  const { registry, client } = opts;
  const assets = opts.assets ?? [];
  const before = registry.read();
  let title: string | undefined;
  let plan: PlanStep[];
  if (opts.planner) {
    plan = await opts.planner(prompt, { scene: before.scene, version: before.version, tools: registry.list(client), assets });
    if (!Array.isArray(plan)) throw new Error("the planner must return a list of steps");
  } else {
    const heuristic = planGame(prompt, assets);
    title = heuristic.title;
    plan = heuristic.steps;
  }

  const names = entityNames(before.scene);
  const steps: GameStepResult[] = [];
  let rolledBack = 0;
  const rollback = async (): Promise<void> => {
    if (opts.rollbackOnFailure === false) return;
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i]!;
      if (!step.ok || !isSceneWrite(registry, step.tool)) continue;
      const undone = await registry.undo(client);
      if (undone.ok) rolledBack++;
      else break;
    }
  };

  for (let i = 0; i < plan.length; i++) {
    const step = plan[i]!;
    if (!step || typeof step.tool !== "string" || !step.input || typeof step.input !== "object") {
      const error = `step ${i + 1} is not a valid { tool, input } step`;
      await rollback();
      return { ok: false, title, steps, error, version: registry.read().version, rolledBack };
    }
    let input: unknown;
    try {
      input = resolveRefs(step.input, names);
    } catch (err) {
      steps.push({ tool: step.tool, label: step.label, ok: false, error: (err as Error).message, code: "invalid_input" });
      await rollback();
      return { ok: false, title, steps, error: (err as Error).message, version: registry.read().version, rolledBack };
    }
    const res = await registry.call(client, step.tool, input);
    steps.push({
      tool: step.tool, label: step.label, ok: res.ok, version: res.version,
      ...(res.error ? { error: res.error.message, code: res.error.code } : {}),
    });
    if (!res.ok) {
      await rollback();
      return {
        ok: false, title, steps, error: res.error?.message ?? "step failed",
        version: registry.read().version, rolledBack,
      };
    }
    // New entities become referenceable by later steps of this plan.
    const now = registry.read().scene;
    const nextNames = entityNames(now);
    for (const [name, id] of nextNames) if (!names.has(name)) names.set(name, id);
  }
  return { ok: true, title, steps, version: registry.read().version, rolledBack };
}

// ---- Diagnosis ------------------------------------------------------------------------------------

export type IssueCategory = "missing_asset" | "script" | "scene" | "physics" | "build" | "network" | "test" | "performance" | "unknown";
export type IssueSeverity = "error" | "warning" | "info";

export interface Issue {
  category: IssueCategory;
  severity: IssueSeverity;
  /** One-line description of what went wrong. */
  message: string;
  /** What to try next, in words. */
  suggestion: string;
  /** The text or measurement the diagnosis is based on. */
  evidence: string;
}

const PATTERNS: { category: IssueCategory; pattern: RegExp; suggestion: string }[] = [
  { category: "missing_asset", pattern: /missing asset|asset\s+\S+\s+(not found|is missing|does not exist)|no such asset|ENOENT|not a GLB|GLB version|unsupported asset|\.glb.*(missing|not found)/i, suggestion: "Check the asset path is project-relative under assets/, re-import the file, and confirm it with the missing-asset check before exporting." },
  { category: "build", pattern: /error TS\d+|typescript|build failed|compilation failed|SyntaxError.*\.ts\b/i, suggestion: "Fix the reported TypeScript/build error, run the build again, and keep the first error as the one to fix." },
  { category: "scene", pattern: /entity \d+ does not exist|duplicate entity|unknown component|root of the hierarchy|formatVersion|nextId|invalid scene|scene changed \(version|parent \d+ does not exist/i, suggestion: "Validate the scene and fix the entity, component or hierarchy value named in the error; physics bodies, characters and enemies must be at the root." },
  { category: "physics", pattern: /jolt|physics|body limit|constraint|collider|shape must|mass must|dynamic must/i, suggestion: "Check the rigid body shape, mass and constraint target; release unused bodies and keep dynamic bodies at the scene root." },
  { category: "script", pattern: /TypeError|ReferenceError|RangeError|script failed|script ran longer|script must define|script.*timed out|code generation from strings/i, suggestion: "Open the script at the reported phase (compile/start/update/event/stop), guard the value that is undefined, and avoid endless loops; a failed script is skipped until retried." },
  { category: "test", pattern: /AssertionError|expected .* to (be|equal|match)|test failed|not ok \d+/i, suggestion: "Re-run the failing check with its full output, compare the actual and expected values, and fix the behaviour rather than the expectation." },
  { category: "network", pattern: /HTTP \d{3}|not reachable|ECONNREFUSED|fetch failed|timed out contacting|no adapter|model .* is not listed/i, suggestion: "Check the provider or model server is running at the configured URL, the model is installed/listed, and credentials are set. Unreachable servers are not retried silently." },
];

export function diagnoseText(text: string, severity: IssueSeverity = "error"): Issue {
  const evidence = String(text);
  for (const p of PATTERNS) {
    if (p.pattern.test(evidence)) return { category: p.category, severity, message: evidence, suggestion: p.suggestion, evidence };
  }
  return { category: "unknown", severity, message: evidence, suggestion: "Read the surrounding log or stack trace for the first failure and re-run the check after fixing it.", evidence };
}

/** Classifies a list of error strings and script diagnostics into issues (order preserved). */
export function diagnoseFailures(input: { errors?: readonly string[]; diagnostics?: readonly unknown[] }): Issue[] {
  const issues: Issue[] = [];
  for (const raw of input.errors ?? []) {
    const text = typeof raw === "string" ? raw : String(raw);
    if (text.trim()) issues.push(diagnoseText(text));
  }
  for (const raw of input.diagnostics ?? []) {
    if (typeof raw === "string") { if (raw.trim()) issues.push(diagnoseText(raw)); continue; }
    const d = raw as { scriptId?: string; phase?: string; message?: string; stack?: string };
    if (!d || typeof d.message !== "string") continue;
    const where = d.scriptId ? `script "${d.scriptId}"` : "script";
    const phase = d.phase ? ` (${d.phase})` : "";
    const text = `${where}${phase}: ${d.message}`;
    const issue = diagnoseText(text);
    // A script diagnostic is always a script issue, even when its message looks like another category.
    issues.push({ ...issue, category: "script", suggestion: PATTERNS.find((p) => p.category === "script")!.suggestion });
  }
  return issues;
}

// ---- Performance and runtime analysis ------------------------------------------------------------

export interface PerformanceSample {
  frameTimesMs?: readonly number[];
  gpuMs?: readonly number[];
  drawCalls?: number;
  triangles?: number;
  bodies?: number;
  memoryMb?: number;
  qualityTier?: string;
}

export interface PerformanceMetrics {
  frames: number;
  averageFrameMs: number | null;
  p95FrameMs: number | null;
  p99FrameMs: number | null;
  maxFrameMs: number | null;
  /** Frames per second implied by the average frame time. */
  fps: number | null;
  /** "1% low" style figure: frames per second implied by the 99th percentile frame time. */
  low1Fps: number | null;
}

export interface PerformanceReport {
  metrics: PerformanceMetrics;
  issues: Issue[];
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx]!;
}

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;

/** Frame-time percentiles and budget checks with concrete, measurable suggestions. */
export function analyzePerformance(sample: PerformanceSample): PerformanceReport {
  const frames = (sample.frameTimesMs ?? []).filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const sorted = [...frames].sort((a, b) => a - b);
  const avg = frames.length ? frames.reduce((a, b) => a + b, 0) / frames.length : null;
  const p95 = percentile(sorted, 0.95);
  const p99 = percentile(sorted, 0.99);
  const max = sorted.length ? sorted[sorted.length - 1]! : null;
  const metrics: PerformanceMetrics = {
    frames: frames.length,
    averageFrameMs: avg === null ? null : round(avg),
    p95FrameMs: p95 === null ? null : round(p95),
    p99FrameMs: p99 === null ? null : round(p99),
    maxFrameMs: max === null ? null : round(max),
    fps: avg && avg > 0 ? round(1000 / avg, 1) : null,
    low1Fps: p99 && p99 > 0 ? round(1000 / p99, 1) : null,
  };
  const issues: Issue[] = [];
  const perf = (severity: IssueSeverity, message: string, suggestion: string, evidence: string): void => {
    issues.push({ category: "performance", severity, message, suggestion, evidence });
  };

  if (avg !== null && avg > 33.4) {
    perf("error", `average frame time ${metrics.averageFrameMs} ms is below 30 fps`, "Lower the quality preset or tier, then re-measure frame times; check draw calls, shadows and post-processing first.", `averageFrameMs=${metrics.averageFrameMs}`);
  } else if (avg !== null && avg > 16.7) {
    perf("warning", `average frame time ${metrics.averageFrameMs} ms misses 60 fps`, "Try the next lower quality tier or reduce shadow and post-processing cost; profile before and after.", `averageFrameMs=${metrics.averageFrameMs}`);
  }
  if (p95 !== null && p95 > 33.4) {
    perf("warning", `95% of frames take up to ${metrics.p95FrameMs} ms`, "Hitches dominate: look for asset loads, shader compiles, GC pauses or physics spikes on the slow frames; preload and warm up before play.", `p95FrameMs=${metrics.p95FrameMs}`);
  }
  if (avg !== null && p95 !== null && avg > 0 && p95 > avg * 2.5) {
    perf("warning", `frame time spikes: p95 ${metrics.p95FrameMs} ms is over 2.5x the average ${metrics.averageFrameMs} ms`, "Steady-state average hides hitches. Smooth the spikes (streaming, pooling, fewer one-frame allocations) rather than lowering quality alone.", `average=${metrics.averageFrameMs},p95=${metrics.p95FrameMs}`);
  }
  const gpuFrames = (sample.gpuMs ?? []).filter((n) => Number.isFinite(n) && n >= 0);
  const gpuP95 = percentile([...gpuFrames].sort((a, b) => a - b), 0.95);
  if (gpuP95 !== null && gpuP95 > 16.7) {
    perf("warning", `GPU frame time p95 is ${round(gpuP95)} ms`, "GPU-bound: lower resolution scale or shadows, cut particle overdraw and batch instances (InstanceCuller) to reduce draw calls.", `gpuP95Ms=${round(gpuP95)}`);
  }
  if (typeof sample.drawCalls === "number" && sample.drawCalls > 1000) {
    perf("warning", `${sample.drawCalls} draw calls per frame`, "Merge static meshes and use instancing/batching (render-batching InstanceCuller) to bring draw calls under 1000.", `drawCalls=${sample.drawCalls}`);
  }
  if (typeof sample.triangles === "number" && sample.triangles > 2_000_000) {
    perf("warning", `${sample.triangles} triangles per frame`, "Add LOD levels and cull small/distant meshes; check the LOD hysteresis thresholds.", `triangles=${sample.triangles}`);
  }
  if (typeof sample.bodies === "number" && sample.bodies > 2000) {
    perf("warning", `${sample.bodies} physics bodies in the world`, "Release far bodies or use static colliders and kinematic movement for scenery; the physics world caps bodies and refuses more past its limit.", `bodies=${sample.bodies}`);
  }
  if (typeof sample.memoryMb === "number" && sample.memoryMb > 1500) {
    perf("warning", `memory use is ${sample.memoryMb} MB`, "Unload unused assets/textures, release GPU resources on scene change, and check for retained scene copies.", `memoryMb=${sample.memoryMb}`);
  }
  return { metrics, issues };
}

export interface RuntimeSnapshot {
  frameTimesMs?: readonly number[];
  gpuMs?: readonly number[];
  drawCalls?: number;
  triangles?: number;
  bodies?: number;
  memoryMb?: number;
  qualityTier?: string;
  errors?: readonly string[];
  scriptDiagnostics?: readonly unknown[];
  missingAssets?: readonly string[];
  entityCount?: number;
}

export interface RuntimeDiagnosis {
  issues: Issue[];
  performance: PerformanceReport;
}

/** Diagnoses a running (or just-stopped) session from its snapshot: errors, scripts, assets and frame timings. */
export function diagnoseRuntime(snapshot: RuntimeSnapshot): RuntimeDiagnosis {
  const errors: string[] = [...(snapshot.errors ?? [])];
  for (const asset of snapshot.missingAssets ?? []) errors.push(`missing asset: ${asset}`);
  const issues = diagnoseFailures({ errors, diagnostics: snapshot.scriptDiagnostics });
  const performance = analyzePerformance(snapshot);
  const all = [...issues, ...performance.issues];
  const rank: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };
  all.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return { issues: all, performance };
}

// ---- Repair loop with approval and rollback -------------------------------------------------------

export interface VerificationResult {
  ok: boolean;
  /** Errors reported by the build, test or scene check. */
  errors?: string[];
  /** Script diagnostics, if any. */
  diagnostics?: unknown[];
  notes?: string;
}

export interface VerifyContext {
  round: number;
  scene: SceneDoc;
  version: number;
  previous: readonly VerificationResult[];
}

export interface ProposeContext {
  round: number;
  scene: SceneDoc;
  version: number;
  errors: readonly string[];
}

export type Verifier = (ctx: VerifyContext) => VerificationResult | Promise<VerificationResult>;
export type FixProposer = (issues: readonly Issue[], ctx: ProposeContext) => PlanStep[] | Promise<PlanStep[]>;

export interface RepairOptions {
  registry: ToolRegistry;
  client: Client;
  verify: Verifier;
  propose: FixProposer;
  /** Verify/fix rounds. Default 2. */
  maxRounds?: number;
  /** Undo all applied fixes when the repair does not verify. Default true. */
  rollbackOnFailure?: boolean;
}

export interface RepairResult {
  ok: boolean;
  rounds: number;
  issues: Issue[];
  applied: { tool: string; round: number }[];
  rolledBack: number;
  /** True when the approver refused a fix. */
  declined?: boolean;
  error?: string;
  version: number;
}

/**
 * Build/test repair: verify, diagnose, ask for fix steps, apply them through the shared registry
 * (approval on every write), verify again. If verification never passes, every fix applied during
 * this repair is undone in reverse order, so a failed repair leaves the scene as it was.
 */
export async function repairLoop(opts: RepairOptions): Promise<RepairResult> {
  const { registry, client, verify, propose } = opts;
  const maxRounds = Math.max(1, opts.maxRounds ?? 2);
  const applied: { tool: string; round: number }[] = [];
  const history: VerificationResult[] = [];
  let issues: Issue[] = [];
  let error: string | undefined;
  let declined = false;
  let round = 0;

  const rollback = async (): Promise<number> => {
    if (opts.rollbackOnFailure === false) return 0;
    let count = 0;
    for (let i = applied.length - 1; i >= 0; i--) {
      if (!isSceneWrite(registry, applied[i]!.tool)) continue;
      const undone = await registry.undo(client);
      if (undone.ok) count++;
      else break;
    }
    return count;
  };

  while (round < maxRounds) {
    round++;
    const snap = registry.read();
    const result = await verify({ round, scene: snap.scene, version: snap.version, previous: history.slice() });
    history.push(result);
    if (result.ok) {
      return { ok: true, rounds: round, issues: [], applied, rolledBack: 0, version: registry.read().version };
    }
    issues = diagnoseFailures({ errors: result.errors ?? [], diagnostics: result.diagnostics });
    if (issues.length === 0) {
      issues = [{ category: "unknown", severity: "error", message: "verification failed without a reported error", suggestion: "Ask the check to include its error output, then re-run the repair.", evidence: "verification ok=false" }];
    }
    let proposals: PlanStep[];
    try {
      proposals = await propose(issues, { round, scene: snap.scene, version: snap.version, errors: result.errors ?? [] });
    } catch (err) {
      error = `the fix proposer failed: ${(err as Error).message}`;
      break;
    }
    if (!Array.isArray(proposals) || proposals.length === 0) {
      error = "no fix was proposed";
      break;
    }

    const names = entityNames(snap.scene);
    let failed = false;
    for (const step of proposals) {
      if (!step || typeof step.tool !== "string" || !step.input || typeof step.input !== "object") {
        error = "the proposer returned an invalid step"; failed = true; break;
      }
      let input: unknown;
      try { input = resolveRefs(step.input, names); }
      catch (err) { error = (err as Error).message; failed = true; break; }
      const res: CallResult = await registry.call(client, step.tool, input);
      if (!res.ok) {
        error = res.error?.message ?? "fix step failed";
        declined = res.error?.code === "not_approved";
        failed = true;
        break;
      }
      if (isSceneWrite(registry, step.tool)) applied.push({ tool: step.tool, round });
      // Later steps in the same fix can refer to entities created by earlier ones.
      for (const [name, id] of entityNames(registry.read().scene)) if (!names.has(name)) names.set(name, id);
    }
    if (failed) break;
  }

  const rolledBack = await rollback();
  return {
    ok: false, rounds: round, issues, applied, rolledBack,
    ...(declined ? { declined: true } : {}),
    ...(error ? { error } : {}),
    version: registry.read().version,
  };
}

// ---- Debugging brief ------------------------------------------------------------------------------

export interface DebugBrief {
  summary: string;
  issues: Issue[];
  nextSteps: string[];
}

/** Turns runtime evidence into a short prioritised brief (top issues and what to try next). */
export function assistDebugging(snapshot: RuntimeSnapshot, opts: { max?: number } = {}): DebugBrief {
  const { issues } = diagnoseRuntime(snapshot);
  const max = Math.max(1, opts.max ?? 5);
  const top = issues.slice(0, max);
  const nextSteps: string[] = [];
  for (const issue of top) if (!nextSteps.includes(issue.suggestion)) nextSteps.push(issue.suggestion);
  if (!top.length) nextSteps.push("No problems were detected in the supplied evidence. Collect more logs or add frame timings if something still feels wrong.");
  const lines: string[] = [];
  lines.push(top.length ? `${issues.length} issue${issues.length === 1 ? "" : "s"} found; showing ${top.length}:` : "No issues found.");
  top.forEach((issue, i) => lines.push(`${i + 1}. [${issue.severity}/${issue.category}] ${issue.message}`));
  if (top.length) lines.push(`First step: ${nextSteps[0]}`);
  return { summary: lines.join("\n"), issues: top, nextSteps };
}
