// Provider registry: every AI front-end WINTER ENGINE can drive.
// Each provider says how it connects, so the CLI can generate the right config.

export type Transport = "mcp-stdio" | "manual-bridge";

export interface ProviderInfo {
  label: string;
  transport: Transport;
  summary: string;
}

export const PROVIDERS: Record<string, ProviderInfo> = {
  "claude-desktop": {
    label: "Claude Desktop",
    transport: "mcp-stdio",
    summary: "Claude Desktop launches the WINTER ENGINE MCP server locally over stdio.",
  },
  "opencode": {
    label: "OpenCode (local models)",
    transport: "mcp-stdio",
    summary: "OpenCode runs the WINTER ENGINE MCP server and talks to a local OpenAI-compatible model (Ollama, LM Studio, llama.cpp).",
  },
  "chatgpt-web": {
    label: "ChatGPT (web)",
    transport: "manual-bridge",
    summary: "ChatGPT's web app has no public engine API, so WINTER ENGINE writes a ready-to-paste prompt pack and reads your pasted reply back.",
  },
};

export interface LocalModelDefault {
  baseURL: string;
  model: string;
}

export const LOCAL_MODEL_DEFAULTS: Record<string, LocalModelDefault> = {
  ollama: { baseURL: "http://localhost:11434/v1", model: "qwen2.5-coder:14b" },
  "lm-studio": { baseURL: "http://localhost:1234/v1", model: "local-model" },
  "llama.cpp": { baseURL: "http://localhost:8080/v1", model: "local-model" },
};

export function getProvider(id: string | undefined): ProviderInfo & { id: string } {
  const p = id ? PROVIDERS[id] : undefined;
  if (!p) {
    throw new Error(`Unknown provider "${id}". Known: ${Object.keys(PROVIDERS).join(", ")}`);
  }
  return { id: id!, ...p };
}
