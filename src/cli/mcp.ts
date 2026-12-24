// Minimal newline-delimited JSON-RPC over stdio, enough for MCP clients to
// list and call WINTER ENGINE's tools. Tools only read project files; they never run
// arbitrary commands.
import { readdir, readFile, stat } from "node:fs/promises";
import { relative } from "node:path";
import { createInterface } from "node:readline";
import { VERSION } from "./version.js";
import { safeTarget } from "./apply.js";
import { z } from "../vendor/zod/index.js";

const ReadFileArgs = z.object({ path: z.string().min(1) }).strict();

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
];

export async function callTool(project: string, name: string | undefined, args: { path?: unknown } = {}): Promise<unknown> {
  if (name === "winter_project_info") {
    const entries = await readdir(project);
    return { root: project, entries: entries.sort() };
  }
  if (name === "winter_read_file") {
    const parsed = ReadFileArgs.safeParse(args);
    if (!parsed.success) throw new Error(`Invalid arguments: ${parsed.error.issues[0].message}`);
    const target = safeTarget(project, parsed.data.path);
    const info = await stat(target);
    if (info.size > 512 * 1024) throw new Error("File too large (limit 512 KB).");
    return { path: relative(project, target), content: await readFile(target, "utf8") };
  }
  throw new Error(`Unknown tool: ${name}`);
}

type Id = string | number | null | undefined;

function reply(id: Id, result: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function fail(id: Id, message: string): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) + "\n");
}

export function startStdioServer(project: string): void {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", async line => {
    if (!line.trim()) return;
    let msg: { id?: Id; method?: string; params?: { name?: string; arguments?: { path?: unknown } } };
    try { msg = JSON.parse(line); } catch { return; }
    const { id, method, params } = msg;
    if (method === "initialize") {
      return reply(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "winter-engine", version: VERSION },
      });
    }
    if (method === "notifications/initialized") return;
    if (method === "tools/list") return reply(id, { tools: TOOLS });
    if (method === "tools/call") {
      try {
        const out = await callTool(project, params?.name, params?.arguments);
        return reply(id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] });
      } catch (err) {
        return fail(id, (err as Error).message);
      }
    }
    if (id !== undefined) fail(id, `Method not found: ${method}`);
  });
}
