// WINTER ENGINE — Canonical Tool Registry
//
// Single authoritative source for all AI tools used across:
//   • Electron AI backend (desktop-electron/backend/ai.cjs)
//   • Editor AI panel (desktop/ui/app.js)
//   • MCP server (desktop-electron/mcp/server.cjs)
//   • CLI agent
//
// Every tool has: name, category, description, permission, input_schema,
// compact description (for low-token context), and capability tags.

"use strict";

const CATEGORIES = [
  "project", "scene", "entity", "components", "materials", "physics",
  "terrain", "animation", "navigation", "particles", "audio", "assets",
  "ai-generation", "build", "diagnostics", "export",
];

// Compact descriptions for low-token context (under ~60 chars each).
const COMPACT = {
  read_project_file: "Read a project text file",
  write_project_file: "Write project files (needs approval)",
  list_tools: "List available AI tools",
  inspect_project: "Inspect project manifest and scenes",
  list_scenes: "List scene files",
  find_entities: "Search entities by name",
  inspect_entity: "Inspect one entity by id or name",
  inspect_assets: "List project assets",
  validate_scene: "Validate a scene JSON",
  create_entity: "Create an entity (needs approval)",
  add_terrain: "Add procedural terrain (needs approval)",
  delete_entity: "Delete an entity (needs approval)",
  set_transform: "Set entity transform (needs approval)",
  rename_entity: "Rename an entity (needs approval)",
  duplicate_entity: "Duplicate an entity (needs approval)",
  set_component: "Set component property (needs approval)",
  save_scene: "Save scene atomically (needs approval)",
  overwrite_asset: "Overwrite an asset file (needs approval)",
  modify_project_config: "Modify project config (needs approval)",
  run_build: "Run engine build (needs approval)",
  run_tests: "Run tests on a file (needs approval)",
  get_diagnostics: "Collect project diagnostics",
  generate_3d_model: "Generate 3D model from text (needs approval)",
  generate_texture: "Generate texture from text (needs approval)",
  create_game_from_story: "Create game from story (needs approval)",
};

// Full tool registry. This is the canonical source — all clients read from here.
const TOOLS = [
  // ---- Project inspection (read-only) ----
  {
    name: "inspect_project",
    category: "project",
    description: "Read the open project manifest, version, and scenes.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "read_project_file",
    category: "project",
    description: "Read one text file inside the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
  {
    name: "write_project_file",
    category: "project",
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
    name: "list_scenes",
    category: "project",
    description: "List all scene files in the project's scenes/ directory.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_diagnostics",
    category: "project",
    description: "Collect project diagnostics: manifest, scene validation, missing assets, runtime info.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },

  // ---- Scene (read-only) ----
  {
    name: "inspect_scene",
    category: "scene",
    description: "Read and inspect a scene JSON file inside the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "validate_scene",
    category: "scene",
    description: "Validate a scene JSON file against the engine schema.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "check_missing_assets",
    category: "scene",
    description: "Check whether all assets referenced by a scene exist in the project.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" } }, required: ["scene"] },
  },

  // ---- Entity (read + write) ----
  {
    name: "find_entities",
    category: "entity",
    description: "Search entities in a scene by name substring.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" }, query: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "inspect_entity",
    category: "entity",
    description: "Inspect a single entity in a scene by numeric id or exact name.",
    permission: "read-only",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, name: { type: "string" } }, required: ["scene"] },
  },
  {
    name: "create_entity",
    category: "entity",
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
    name: "delete_entity",
    category: "entity",
    description: "Delete an entity from a scene. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, recursive: { type: "boolean" } }, required: ["scene", "id"] },
  },
  {
    name: "rename_entity",
    category: "entity",
    description: "Rename an entity in a scene. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, name: { type: "string" } }, required: ["scene", "id", "name"] },
  },
  {
    name: "duplicate_entity",
    category: "entity",
    description: "Duplicate an entity in a scene with a new ID. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, id: { type: "number" }, name: { type: "string" } }, required: ["scene", "id"] },
  },
  {
    name: "set_transform",
    category: "entity",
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

  // ---- Components (write) ----
  {
    name: "set_component",
    category: "components",
    description: "Set or remove a component property on an entity. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: { scene: { type: "string" }, id: { type: "number" }, component: { type: "string" }, value: {} },
      required: ["scene", "id", "component"],
    },
  },

  // ---- Materials ----
  {
    name: "overwrite_asset",
    category: "materials",
    description: "Safely overwrite an asset file inside assets/. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" }, encoding: { type: "string" } },
      required: ["path", "content"],
    },
  },

  // ---- Physics ----
  {
    name: "add_terrain",
    category: "physics",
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

  // ---- Animation ----
  {
    name: "inspect_assets",
    category: "animation",
    description: "List all assets in the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },

  // ---- AI Generation (write) ----
  {
    name: "generate_3d_model",
    category: "ai-generation",
    description: "Generate a 3D model from a text prompt using AI. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Text description of the 3D model to generate" },
        output_path: { type: "string", description: "Output path within the project assets folder" },
        image_path: { type: "string", description: "Optional input image for image-to-3D" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "generate_texture",
    category: "ai-generation",
    description: "Generate a texture for a 3D model using AI. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Text description of the texture" },
        model_path: { type: "string", description: "Optional path to the 3D model to texture" },
        output_path: { type: "string", description: "Output path for the texture" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "create_game_from_story",
    category: "ai-generation",
    description: "Create a WINTER game project from a story/novel description using AI. Needs the user's approval.",
    permission: "approval-required",
    input_schema: {
      type: "object",
      properties: {
        story: { type: "string", description: "Story or novel description to turn into a game" },
        output_dir: { type: "string", description: "Output directory for the generated game project" },
      },
      required: ["story"],
    },
  },

  // ---- Build ----
  {
    name: "run_build",
    category: "build",
    description: "Run the engine build (npm run build:winter). Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "run_tests",
    category: "build",
    description: "Run node --test on a specific test file inside the project. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { testFile: { type: "string" } } },
  },

  // ---- Assets ----
  {
    name: "inspect_assets_alias",
    category: "assets",
    description: "List all assets in the open project.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },

  // ---- Diagnostics ----
  {
    name: "get_diagnostics_alias",
    category: "diagnostics",
    description: "Collect project diagnostics.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },

  // ---- Export ----
  {
    name: "modify_project_config",
    category: "export",
    description: "Update fields in winter.project.json (or summer.json). Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { patch: { type: "object" } }, required: ["patch"] },
  },
  {
    name: "save_scene",
    category: "export",
    description: "Validate and atomically save a scene JSON object. Needs the user's approval.",
    permission: "approval-required",
    input_schema: { type: "object", properties: { scene: { type: "string" }, data: { type: "object" } }, required: ["scene", "data"] },
  },

  // ---- Meta ----
  {
    name: "list_tools",
    category: "project",
    description: "List all available AI engine tools and their permission requirements.",
    permission: "read-only",
    input_schema: { type: "object", properties: {} },
  },
];

// Build lookup maps.
const TOOL_BY_NAME = {};
for (const t of TOOLS) {
  TOOL_BY_NAME[t.name] = t;
}

const TOOLS_BY_CATEGORY = {};
for (const cat of CATEGORIES) {
  TOOLS_BY_CATEGORY[cat] = TOOLS.filter((t) => t.category === cat);
}

// Compact category index for low-token context.
const CATEGORY_INDEX = CATEGORIES.map((cat) => ({
  category: cat,
  count: TOOLS_BY_CATEGORY[cat].length,
  tools: TOOLS_BY_CATEGORY[cat].map((t) => ({ name: t.name, compact: COMPACT[t.name] || t.description })),
}));

// Intent classification: keyword patterns -> category + tool names.
const INTENT_MAP = [
  {
    intent: "create_scene",
    keywords: ["create scene", "new scene", "make scene", "build scene"],
    categories: ["scene", "entity", "components"],
    tools: ["inspect_scene", "create_entity", "set_transform", "set_component", "save_scene"],
  },
  {
    intent: "create_project",
    keywords: ["create project", "new project", "make project"],
    categories: ["project"],
    tools: ["inspect_project", "modify_project_config"],
  },
  {
    intent: "generate_model",
    keywords: ["generate model", "create 3d", "make 3d model", "text to 3d", "3d model"],
    categories: ["ai-generation", "assets"],
    tools: ["generate_3d_model", "inspect_assets", "overwrite_asset"],
  },
  {
    intent: "generate_texture",
    keywords: ["generate texture", "make texture", "create texture", "paint texture"],
    categories: ["ai-generation", "materials"],
    tools: ["generate_texture", "inspect_assets"],
  },
  {
    intent: "create_game",
    keywords: ["create game", "make game", "build game", "story to game", "novel to game"],
    categories: ["project", "scene", "entity", "components", "physics", "ai-generation", "build"],
    tools: ["inspect_project", "create_entity", "set_transform", "set_component", "add_terrain", "generate_3d_model", "generate_texture", "create_game_from_story", "save_scene", "run_build"],
  },
  {
    intent: "fix_error",
    keywords: ["fix", "repair", "error", "broken", "diagnose", "debug"],
    categories: ["diagnostics", "project", "scene"],
    tools: ["get_diagnostics", "validate_scene", "check_missing_assets", "inspect_scene"],
  },
  {
    intent: "change_material",
    keywords: ["material", "color", "texture", "pbr", "metallic", "roughness"],
    categories: ["materials", "entity"],
    tools: ["set_component", "overwrite_asset", "inspect_entity"],
  },
  {
    intent: "move_entity",
    keywords: ["move", "position", "transform", "rotate", "scale"],
    categories: ["entity"],
    tools: ["set_transform", "inspect_entity"],
  },
  {
    intent: "inspect",
    keywords: ["inspect", "show", "list", "what", "where", "status"],
    categories: ["project", "scene", "entity", "assets"],
    tools: ["inspect_project", "inspect_scene", "inspect_entity", "inspect_assets", "get_diagnostics"],
  },
  {
    intent: "add_terrain",
    keywords: ["terrain", "ground", "landscape", "heightmap"],
    categories: ["physics", "scene"],
    tools: ["add_terrain", "inspect_scene"],
  },
  {
    intent: "add_enemy",
    keywords: ["enemy", "npc", "monster", "guard", "orc"],
    categories: ["entity", "components", "ai-generation"],
    tools: ["create_entity", "set_component", "generate_3d_model"],
  },
];

function classifyIntent(message) {
  const lower = message.toLowerCase();
  for (const intent of INTENT_MAP) {
    for (const kw of intent.keywords) {
      if (lower.includes(kw)) {
        return intent;
      }
    }
  }
  return null;
}

function getToolsForIntent(intent) {
  if (!intent) return [];
  const names = new Set(intent.tools);
  return TOOLS.filter((t) => names.has(t.name));
}

function getCompactIndex() {
  return CATEGORY_INDEX;
}

function getToolSchema(name) {
  const t = TOOL_BY_NAME[name];
  return t ? { name: t.name, description: t.description, permission: t.permission, input_schema: t.input_schema } : null;
}

function getAllToolsCompact() {
  return TOOLS.map((t) => ({
    name: t.name,
    category: t.category,
    compact: COMPACT[t.name] || t.description,
    permission: t.permission,
  }));
}

function getAllToolsFull() {
  return TOOLS;
}

module.exports = {
  TOOLS,
  TOOL_BY_NAME,
  TOOLS_BY_CATEGORY,
  CATEGORIES,
  CATEGORY_INDEX,
  COMPACT,
  INTENT_MAP,
  classifyIntent,
  getToolsForIntent,
  getCompactIndex,
  getToolSchema,
  getAllToolsCompact,
  getAllToolsFull,
};
