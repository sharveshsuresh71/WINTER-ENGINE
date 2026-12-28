// Config generators and diagnostics for MCP clients: Claude Desktop and OpenCode.
// Generators return the JSON to paste or write. Diagnostics read a config and say what is wrong with it.
import { existsSync } from "node:fs";

export interface ServerSpec { command: string; args: string[]; name?: string }

export function claudeDesktopConfig(spec: ServerSpec): string {
  const name = spec.name ?? "winter-engine";
  return JSON.stringify({ mcpServers: { [name]: { command: spec.command, args: spec.args } } }, null, 2);
}

export function openCodeConfig(spec: ServerSpec): string {
  const name = spec.name ?? "winter-engine";
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    mcp: { [name]: { type: "local", command: [spec.command, ...spec.args], enabled: true } },
  }, null, 2);
}

export interface Diagnosis { ok: boolean; problems: string[] }

/**
 * Checks a Claude Desktop or OpenCode config for the points that cause "tools do not appear":
 * unparsable JSON, missing server entry, a command that does not exist on disk, and an empty args list.
 * `kind` picks the schema; `fileExists` is injectable for tests.
 */
export function diagnoseConfig(
  text: string,
  kind: "claude-desktop" | "opencode",
  opts: { serverName?: string; fileExists?: (p: string) => boolean } = {},
): Diagnosis {
  const name = opts.serverName ?? "winter-engine";
  const exists = opts.fileExists ?? existsSync;
  const problems: string[] = [];
  let doc: any;
  try { doc = JSON.parse(text); } catch (err) {
    return { ok: false, problems: [`the config is not valid JSON: ${(err as Error).message}`] };
  }
  let command: string | undefined;
  let args: unknown[] = [];
  if (kind === "claude-desktop") {
    const entry = doc?.mcpServers?.[name];
    if (!entry) problems.push(`no mcpServers entry named "${name}"`);
    else { command = entry.command; args = Array.isArray(entry.args) ? entry.args : []; }
  } else {
    const entry = doc?.mcp?.[name];
    if (!entry) problems.push(`no mcp entry named "${name}"`);
    else if (entry.enabled === false) problems.push(`the "${name}" entry is disabled`);
    else if (Array.isArray(entry.command)) { command = entry.command[0]; args = entry.command.slice(1); }
  }
  if (command !== undefined) {
    if (typeof command !== "string" || !command.trim()) problems.push("the server command is empty");
    else if ((command.includes("/") || command.includes("\\")) && !exists(command)) problems.push(`the server program does not exist: ${command}`);
    if (args.length === 0) problems.push("the server has no arguments; it probably needs the path to the MCP script");
  }
  return { ok: problems.length === 0, problems };
}
