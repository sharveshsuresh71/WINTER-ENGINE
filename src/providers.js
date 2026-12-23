// Provider registry: every AI front-end Winter Engine can drive.
// Each provider says how it connects, so the CLI can generate the right config.

export const PROVIDERS = {
  "claude-desktop": {
    label: "Claude Desktop",
    transport: "mcp-stdio",
    summary: "Claude Desktop launches the Winter MCP server locally over stdio.",
  },
  "opencode": {
    label: "OpenCode (local models)",
    transport: "mcp-stdio",
    summary: "OpenCode runs the Winter MCP server and talks to a local OpenAI-compatible model (Ollama, LM Studio, llama.cpp).",
  },
  "chatgpt-web": {
    label: "ChatGPT (web)",
    transport: "manual-bridge",
    summary: "ChatGPT's web app has no public engine API, so Winter writes a ready-to-paste prompt pack and reads your pasted reply back.",
  },
};

export const LOCAL_MODEL_DEFAULTS = {
  ollama: { baseURL: "http://localhost:11434/v1", model: "qwen2.5-coder:14b" },
  "lm-studio": { baseURL: "http://localhost:1234/v1", model: "local-model" },
  "llama.cpp": { baseURL: "http://localhost:8080/v1", model: "local-model" },
};

export function getProvider(id) {
  const p = PROVIDERS[id];
  if (!p) {
    throw new Error(`Unknown provider "${id}". Known: ${Object.keys(PROVIDERS).join(", ")}`);
  }
  return { id, ...p };
}
