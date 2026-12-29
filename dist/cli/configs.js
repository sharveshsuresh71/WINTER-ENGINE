// Builders for each provider's config file. Pure functions: they return
// { file, note, content } and never touch the user's home directory on their own.
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { LOCAL_MODEL_DEFAULTS } from "./providers.js";
const SERVER_NAME = "winter-engine";
export function mcpServerEntry(projectDir) {
    const root = resolve(projectDir);
    // Resolve the server relative to this CLI module, not the selected game
    // project. The selected project is only the allowed MCP workspace.
    const serverPath = fileURLToPath(new URL("../../desktop-electron/mcp/server.cjs", import.meta.url));
    return {
        command: "node",
        args: [serverPath],
        env: { WINTER_MCP_ROOTS: root },
    };
}
// Claude Desktop starts the shared Electron MCP backend over stdio.
export function claudeDesktopConfig(projectDir) {
    const entry = mcpServerEntry(projectDir);
    const content = {
        mcpServers: {
            [SERVER_NAME]: {
                command: entry.command,
                args: entry.args,
                env: entry.env,
            },
        },
    };
    return {
        file: "claude_desktop_config.json",
        note: "Merge this mcpServers entry into %APPDATA%\\Claude\\claude_desktop_config.json, then fully restart Claude Desktop. WINTER_MCP_ROOTS restricts the server to this project folder.",
        content: JSON.stringify(content, null, 2),
    };
}
// OpenCode V2 local MCP configuration. The same backend and project boundary
// are used as Claude Desktop; the local model provider remains optional.
export function opencodeConfig(projectDir, { localModel = "ollama" } = {}) {
    const local = LOCAL_MODEL_DEFAULTS[localModel];
    if (!local)
        throw new Error(`Unknown local model host "${localModel}"`);
    const entry = mcpServerEntry(projectDir);
    const content = {
        $schema: "https://opencode.ai/config.json",
        provider: {
            "winter-local": {
                npm: "@ai-sdk/openai-compatible",
                name: `WINTER local (${localModel})`,
                options: { baseURL: local.baseURL },
                models: { [local.model]: { name: local.model } },
            },
        },
        model: `winter-local/${local.model}`,
        mcp: {
            servers: {
                [SERVER_NAME]: {
                    type: "local",
                    command: [entry.command, ...entry.args],
                    cwd: resolve(projectDir),
                    environment: entry.env,
                    disabled: false,
                    timeout: 30000,
                },
            },
        },
    };
    return {
        file: "opencode.json",
        note: "Place this config in the WINTER project root, start your selected local model server if using one, then run `opencode`. WINTER_MCP_ROOTS restricts MCP access to this project folder.",
        content: JSON.stringify(content, null, 2),
    };
}
function psQuote(value) {
    return "'" + value.replace(/'/g, "''") + "'";
}
// ChatGPT connects to a remote HTTPS MCP endpoint or a supported secure tunnel.
// The generated script keeps the MCP listener on loopback and requires a random bearer token.
export function chatgptMcpSetup(projectDir) {
    const root = resolve(projectDir);
    const serverPath = fileURLToPath(new URL("../../desktop-electron/mcp/http.cjs", import.meta.url));
    const token = randomBytes(32).toString("hex");
    const script = [
        "$ErrorActionPreference = 'Stop'",
        `$env:WINTER_MCP_ROOTS = ${psQuote(root)}`,
        `$env:WINTER_MCP_TOKEN = ${psQuote(token)}`,
        "$env:WINTER_MCP_HOST = '127.0.0.1'",
        "$env:WINTER_MCP_PORT = '8765'",
        `node ${psQuote(serverPath)}`,
    ].join("\r\n") + "\r\n";
    const guide = [
        "# Connect ChatGPT to WINTER ENGINE",
        "",
        "This uses WINTER's authenticated Streamable HTTP MCP server. The listener binds to 127.0.0.1 and is restricted to the selected project root.",
        "",
        "## 1. Start WINTER MCP",
        "Run `chatgpt-connect.ps1` in PowerShell. Keep that window open.",
        "",
        "## 2. Provide a secure HTTPS tunnel",
        "Use ChatGPT's supported Secure MCP Tunnel if it is available in your account. Otherwise, use an authenticated HTTPS tunnel provider and forward it to `http://127.0.0.1:8765`.",
        "Do not expose port 8765 directly to the public internet.",
        "",
        "## 3. Add the MCP server in ChatGPT",
        "Open ChatGPT → Plugins → + → Add custom MCP server. Enter the tunnel's HTTPS URL with `/mcp` appended. Configure Bearer authentication using the token in `chatgpt-connect.ps1`, then review and approve the discovered tools.",
        "",
        "## 4. Verify",
        "Ask ChatGPT to list the scenes in this project. Remote ChatGPT connections currently expose read-only inspection tools; writes are disabled until the approval and rollback milestone is complete. Refresh the app after tool metadata changes.",
        "",
        "## Security",
        "The bearer token grants access to the MCP tools. Keep this script private, do not commit it, and regenerate it if exposed. The project root is allow-listed by `WINTER_MCP_ROOTS`.",
        "ChatGPT's web app cannot connect directly to a local stdio server; it needs a remote HTTPS MCP endpoint or supported secure tunnel.",
    ].join("\n") + "\n";
    return [
        { file: "chatgpt-connect.ps1", note: "Starts the authenticated WINTER MCP HTTP server for the selected project. Keep this token-bearing script private.", content: script },
        { file: "CHATGPT_CONNECT.md", note: "Instructions for connecting ChatGPT to WINTER through an HTTPS MCP endpoint or secure tunnel.", content: guide },
    ];
}
// ChatGPT web: a prompt pack the person pastes into a chat. WINTER ENGINE never logs in
// to ChatGPT or automates it; it only formats the request and parses the reply.
export function chatgptPromptPack(task) {
    const header = [
        "You are assisting with WINTER ENGINE, a game engine project.",
        "Reply with ONE fenced JSON block of the form:",
        '{"files":[{"path":"relative/path.ts","content":"..."}]}',
        "Use only relative paths inside the project. Do not include anything outside the block.",
        "",
        "Task:",
        task,
    ].join("\n");
    return {
        file: "chatgpt-prompt.md",
        note: "Paste this into ChatGPT on the web, then save its reply as chatgpt-reply.md and run `winter apply chatgpt-reply.md`.",
        content: header,
    };
}
