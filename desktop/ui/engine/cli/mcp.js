// WINTER ENGINE MCP server — newline-delimited JSON-RPC over stdio.
// Provides MCP clients with read and controlled write access to engine tools.
// Tools only operate inside the project folder; they never run arbitrary commands.
import { readdir, readFile, stat } from "node:fs/promises";
import { relative } from "node:path";
import { createInterface } from "node:readline";
import { VERSION } from "./version.js";
import { safeTarget } from "./apply.js";
import { z } from "../vendor/zod/index.js";
import { profiler } from "../engine/profiler.js";
const ReadFileArgs = z.object({ path: z.string().min(1) }).strict();
const ScenePathArgs = z.object({ scene: z.string().min(1).optional() }).strict();
const EntityArgs = z.object({ scene: z.string().min(1).optional(), id: z.number().int().nonnegative() }).strict();
const TOOLS = [
    {
        name: "winter_project_info",
        description: "Report the WINTER ENGINE project root and its top-level files.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
        name: "winter_read_file",
        description: "Read a text file inside the WINTER ENGINE project by relative path.",
        inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
            additionalProperties: false,
        },
    },
    {
        name: "winter_inspect_scene",
        description: "Inspect a WINTER scene file: entities, components, and metadata.",
        inputSchema: {
            type: "object",
            properties: { scene: { type: "string", description: "Relative path to scene JSON (default: scenes/main.scene.json)" } },
            additionalProperties: false,
        },
    },
    {
        name: "winter_list_scenes",
        description: "List all scene files in the project.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
        name: "winter_inspect_entity",
        description: "Inspect a specific entity in a scene by ID.",
        inputSchema: {
            type: "object",
            properties: {
                scene: { type: "string", description: "Relative path to scene JSON" },
                id: { type: "number", description: "Entity ID" },
            },
            required: ["id"],
            additionalProperties: false,
        },
    },
    {
        name: "winter_profiler_report",
        description: "Get performance profiling data: frame times, operation timings, and bottlenecks.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
        name: "winter_list_tools",
        description: "List all AI engine tools with their schemas and permission levels.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
];
function readScene(project, scene) {
    const target = safeTarget(project, scene);
    return readFile(target, "utf8").then((c) => JSON.parse(c));
}
export async function callTool(project, name, args = {}) {
    if (name === "winter_project_info") {
        const entries = await readdir(project);
        return { root: project, entries: entries.sort() };
    }
    if (name === "winter_read_file") {
        const parsed = ReadFileArgs.safeParse(args);
        if (!parsed.success)
            throw new Error(`Invalid arguments: ${parsed.error.issues[0].message}`);
        const target = safeTarget(project, parsed.data.path);
        const info = await stat(target);
        if (info.size > 512 * 1024)
            throw new Error("File too large (limit 512 KB).");
        return { path: relative(project, target), content: await readFile(target, "utf8") };
    }
    if (name === "winter_inspect_scene") {
        const parsed = ScenePathArgs.safeParse(args ?? {});
        if (!parsed.success)
            throw new Error(`Invalid arguments: ${parsed.error.issues[0].message}`);
        const scene = parsed.data.scene ?? "scenes/main.scene.json";
        const content = (await readScene(project, scene));
        const entities = content.entities ?? [];
        return {
            scene,
            entity_count: entities.length,
            entities: entities.map((e) => {
                const ent = e;
                return { id: ent.id, name: ent.name, parent: ent.parent };
            }),
        };
    }
    if (name === "winter_list_scenes") {
        const manifestPath = safeTarget(project, "winter.project.json");
        try {
            const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
            const scenes = manifest.scenes ?? [];
            return { scenes };
        }
        catch {
            return { scenes: [], error: "No winter.project.json found" };
        }
    }
    if (name === "winter_inspect_entity") {
        const parsed = EntityArgs.safeParse(args ?? {});
        if (!parsed.success)
            throw new Error(`Invalid arguments: ${parsed.error.issues[0].message}`);
        const scene = parsed.data.scene ?? "scenes/main.scene.json";
        const content = (await readScene(project, scene));
        const entities = content.entities ?? [];
        const entity = entities.find((e) => e.id === parsed.data.id);
        if (!entity)
            throw new Error(`Entity ${parsed.data.id} not found in ${scene}`);
        return { entity };
    }
    if (name === "winter_profiler_report") {
        return profiler.report();
    }
    if (name === "winter_list_tools") {
        return {
            tools: [
                { name: "winter_project_info", permission: "read-only" },
                { name: "winter_read_file", permission: "read-only" },
                { name: "winter_inspect_scene", permission: "read-only" },
                { name: "winter_list_scenes", permission: "read-only" },
                { name: "winter_inspect_entity", permission: "read-only" },
                { name: "winter_profiler_report", permission: "read-only" },
                { name: "winter_list_tools", permission: "read-only" },
            ],
        };
    }
    throw new Error(`Unknown tool: ${name}`);
}
function reply(id, result) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function fail(id, message) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) + "\n");
}
export function startStdioServer(project) {
    const rl = createInterface({ input: process.stdin });
    rl.on("line", async (line) => {
        if (!line.trim())
            return;
        let msg;
        try {
            msg = JSON.parse(line);
        }
        catch {
            return;
        }
        const { id, method, params } = msg;
        if (method === "initialize") {
            return reply(id, {
                protocolVersion: "2024-11-05",
                capabilities: { tools: {} },
                serverInfo: { name: "winter-engine", version: VERSION },
            });
        }
        if (method === "notifications/initialized")
            return;
        if (method === "tools/list")
            return reply(id, { tools: TOOLS });
        if (method === "tools/call") {
            try {
                const out = await callTool(project, params?.name, params?.arguments);
                return reply(id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] });
            }
            catch (err) {
                return fail(id, err.message);
            }
        }
        if (id !== undefined)
            fail(id, `Method not found: ${method}`);
    });
}
