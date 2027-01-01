#!/usr/bin/env node
// WINTER ENGINE MCP server. Lets any MCP-capable coding agent (Claude Code, Cursor, Codex,
// OpenCode, Claude Desktop, and others) create, open, edit and validate WINTER projects through
// the same backend the editor uses. Transport: newline-delimited JSON-RPC 2.0 over stdio.
//
// Set WINTER_MCP_ROOTS to a list of folders (path-separator separated) to restrict which projects
// the agent may touch. If it is not set, any folder can be used.
"use strict";
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const project = require("../backend/project.cjs");
const registry = require("../backend/canonical-tool-registry");

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "winter-engine", version: "0.1.0" };

const allowedRoots = (process.env.WINTER_MCP_ROOTS || "")
  .split(path.delimiter)
  .filter(Boolean)
  .map((p) => path.resolve(p));

function assertAllowed(root) {
  if (typeof root !== "string" || root.trim() === "") throw new Error("path is required");
  const abs = path.resolve(root);
  if (allowedRoots.length > 0 && !allowedRoots.some((r) => abs === r || abs.startsWith(r + path.sep))) {
    throw new Error(`path ${abs} is outside WINTER_MCP_ROOTS`);
  }
  return abs;
}

function defaultScenePath(root) {
  return project.openProject(root).defaultScene;
}

const str = { type: "string" };
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: "winter_create_project",
    description: "Create a new WINTER project in an empty folder, with a manifest and one empty scene.",
    inputSchema: obj({ path: str, name: str }, ["path", "name"]),
    run: ({ path: p, name }) => project.createProject(assertAllowed(p), name),
  },
  {
    name: "winter_open_project",
    description: "Open a WINTER (or Three.js summer.json) project and return its manifest.",
    inputSchema: obj({ path: str }, ["path"]),
    run: ({ path: p }) => project.openProject(assertAllowed(p)),
  },
  {
    name: "winter_load_scene",
    description: "Load and validate a scene. Defaults to the project's default scene.",
    inputSchema: obj({ path: str, scene: str }, ["path"]),
    run: ({ path: p, scene }) => {
      const root = assertAllowed(p);
      return project.loadScene(root, scene || defaultScenePath(root));
    },
  },
  {
    name: "winter_save_scene",
    description: "Validate a scene and save it atomically. An invalid scene is refused and the file on disk is unchanged.",
    inputSchema: obj({ path: str, scene: str, data: { type: "object" } }, ["path", "data"]),
    run: ({ path: p, scene, data }) => {
      const root = assertAllowed(p);
      return project.saveScene(root, scene || defaultScenePath(root), data);
    },
  },
  {
    name: "winter_validate_scene",
    description: "Check a scene object against the WINTER scene rules without saving it.",
    inputSchema: obj({ data: { type: "object" } }, ["data"]),
    run: ({ data }) => {
      project.validateScene(data);
      return { ok: true };
    },
  },
  {
    name: "winter_missing_assets",
    description: "List assets that the scene references but that are missing from the project folder.",
    inputSchema: obj({ path: str, scene: str }, ["path"]),
    run: ({ path: p, scene }) => {
      const root = assertAllowed(p);
      return project.missingAssets(root, project.loadScene(root, scene || defaultScenePath(root)));
    },
  },
  {
    name: "winter_list_assets",
    description: "List the model, animation, audio and texture assets in the project.",
    inputSchema: obj({ path: str }, ["path"]),
    run: ({ path: p }) => project.listAssets(assertAllowed(p)),
  },
  {
    name: "winter_import_asset",
    description: "Import a .glb, .ozz, .wav, .ogg, .mp3, .png, .jpg, .jpeg, .webp or .ktx2 file into the project's assets folder. Headers are checked.",
    inputSchema: obj({ path: str, source: str }, ["path", "source"]),
    run: ({ path: p, source }) => project.importAsset(assertAllowed(p), source),
  },
  {
    name: "winter_save_editor_doc",
    description: "Save an editor document (nodeMaterial, geometry, particles or renderGraph) under editors/<kind>/.",
    inputSchema: obj({ path: str, kind: str, name: str, data: {} }, ["path", "kind", "name", "data"]),
    run: ({ path: p, kind, name, data }) => project.saveDoc(assertAllowed(p), kind, name, data),
  },
  {
    name: "winter_list_editor_docs",
    description: "List saved editor document names for one kind.",
    inputSchema: obj({ path: str, kind: str }, ["path", "kind"]),
    run: ({ path: p, kind }) => project.listDocs(assertAllowed(p), kind),
  },
  {
    name: "winter_load_editor_doc",
    description: "Load one saved editor document as JSON text.",
    inputSchema: obj({ path: str, kind: str, name: str }, ["path", "kind", "name"]),
    run: ({ path: p, kind, name }) => project.loadDoc(assertAllowed(p), kind, name),
  },
  {
    name: "winter_canonical_tools",
    description: "List all canonical AI tools (name, category, permission, compact description) shared across Electron AI, editor, CLI and MCP.",
    inputSchema: obj({ category: str }, []),
    run: ({ category }) => {
      const tools = category
        ? registry.TOOLS_BY_CATEGORY[category] || []
        : registry.TOOLS;
      return {
        categories: registry.CATEGORIES,
        categoryIndex: registry.CATEGORY_INDEX,
        tools: tools.map((t) => ({
          name: t.name,
          category: t.category,
          description: t.description,
          compact: registry.COMPACT[t.name] || t.description,
          permission: t.permission,
          input_schema: t.input_schema,
        })),
      };
    },
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// Tool results are text (JSON) so any agent can read them. Errors set isError, not a JSON-RPC error,
// so the agent sees the reason and can correct its input.
function callTool(name, args) {
  const tool = BY_NAME.get(name);
  if (!tool) return { content: [{ type: "text", text: `unknown tool ${name}` }], isError: true };
  try {
    const value = tool.run(args || {});
    const text = value === undefined ? "ok" : typeof value === "string" ? value : JSON.stringify(value, null, 2);
    return { content: [{ type: "text", text }] };
  } catch (err) {
    return { content: [{ type: "text", text: `${err.name || "Error"}: ${err.message}` }], isError: true };
  }
}

// Builds the JSON-RPC response for one message. Returns null for notifications (no reply).
// Both transports (stdio here, HTTP in http.cjs) use this, so they behave the same.
function dispatch(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    return { jsonrpc: "2.0", id: msg && msg.id !== undefined ? msg.id : null, error: { code: -32600, message: "invalid request" } };
  }
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const err = (code, message) => ({ jsonrpc: "2.0", id: isRequest ? id : null, error: { code, message } });
  if (method === "initialize") {
    return ok({
      protocolVersion: (params && params.protocolVersion) || PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    });
  }
  if (!isRequest) return null; // notifications such as notifications/initialized
  if (method === "ping") return ok({});
  if (method === "tools/list") {
    return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  }
  if (method === "tools/call") {
    return ok(callTool(params && params.name, params && params.arguments));
  }
  return err(-32601, `method not found: ${method}`);
}

function main() {
  const rl = readline.createInterface({ input: process.stdin });
  const write = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    try {
      const res = dispatch(msg);
      if (res) write(res);
    } catch (e) {
      write({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: e.message } });
    }
  });
  rl.on("close", () => process.exit(0));
}

if (require.main === module) main();

module.exports = { TOOLS, callTool, dispatch, assertAllowed };
