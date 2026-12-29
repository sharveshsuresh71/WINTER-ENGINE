// Minimal newline-delimited JSON-RPC over stdio, enough for MCP clients to
// list and call Winter's tools. Tools only read project files; they never run
// arbitrary commands.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { VERSION } from "./version.js";
import { GENERATION_TOOLS, callGeneration } from "./generation/index.js";
const TOOLS = [
    ...GENERATION_TOOLS,
    {
        name: "winter_project_info",
        description: "Report the Winter Engine project root and its top-level files.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
        name: "winter_read_file",
        description: "Read a text file inside the Winter project by relative path.",
        inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
            additionalProperties: false,
        },
    },
];
export async function callTool(project, name, args = {}) {
    const { safeTarget } = await import("./apply.js");
    if (name === "winter_project_info") {
        const entries = await readdir(project);
        return { root: project, entries: entries.sort() };
    }
    if (name === "winter_read_file") {
        const target = safeTarget(project, String(args.path ?? ""));
        const info = await stat(target);
        if (info.size > 512 * 1024)
            throw new Error("File too large (limit 512 KB).");
        return { path: relative(project, target), content: await readFile(target, "utf8") };
    }
    const generated = await callGeneration(project, name, args);
    if (generated)
        return generated;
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
