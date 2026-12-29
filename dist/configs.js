// Builders for each provider's config file. Pure functions: they return
// { path, content } and never touch the user's home directory on their own.
import { LOCAL_MODEL_DEFAULTS } from "./providers.js";
const SERVER_NAME = "winter-engine";
export function mcpServerEntry(projectDir) {
    return {
        command: "node",
        args: ["bin/winter.js", "mcp", "--project", projectDir],
    };
}
// Claude Desktop: claude_desktop_config.json -> mcpServers
export function claudeDesktopConfig(projectDir) {
    const content = {
        mcpServers: { [SERVER_NAME]: mcpServerEntry(projectDir) },
    };
    return {
        file: "claude_desktop_config.json",
        note: "Merge into Claude Desktop's config (Settings > Developer > Edit Config), then restart Claude Desktop.",
        content: JSON.stringify(content, null, 2),
    };
}
// OpenCode: opencode.json -> mcp (local) + provider (OpenAI-compatible local model)
export function opencodeConfig(projectDir, { localModel = "ollama" } = {}) {
    const local = LOCAL_MODEL_DEFAULTS[localModel];
    if (!local)
        throw new Error(`Unknown local model host "${localModel}"`);
    const content = {
        $schema: "https://opencode.ai/config.json",
        provider: {
            "winter-local": {
                npm: "@ai-sdk/openai-compatible",
                name: `Winter local (${localModel})`,
                options: { baseURL: local.baseURL },
                models: { [local.model]: { name: local.model } },
            },
        },
        model: `winter-local/${local.model}`,
        mcp: {
            [SERVER_NAME]: {
                type: "local",
                command: ["node", "bin/winter.js", "mcp", "--project", projectDir],
                enabled: true,
            },
        },
    };
    return {
        file: "opencode.json",
        note: "Place in your project root, then run `opencode` there. Start your local model server first.",
        content: JSON.stringify(content, null, 2),
    };
}
// ChatGPT web: a prompt pack the person pastes into a chat. Winter never logs in
// to ChatGPT or automates it; it only formats the request and parses the reply.
export function chatgptPromptPack(task) {
    const header = [
        "You are assisting with Winter Engine, a game engine project.",
        "Reply with ONE fenced JSON block of the form:",
        '{"files":[{"path":"relative/path.js","content":"..."}]}',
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
