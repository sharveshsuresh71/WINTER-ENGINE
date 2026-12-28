// Adapters for local model servers. Each speaks an HTTP API the server already exposes. Discovery and
// chat are plain fetch calls, so they can be tested against a mock server. Model output is never trusted:
// a tool call from a model goes through the shared registry, which applies permissions and approval.
export type LocalProvider = "ollama" | "lm-studio" | "llama.cpp";

export const PROVIDERS: Record<LocalProvider, { baseURL: string; modelsPath: string; label: string }> = {
  ollama: { baseURL: "http://127.0.0.1:11434/v1", modelsPath: "/models", label: "Ollama" },
  "lm-studio": { baseURL: "http://127.0.0.1:1234/v1", modelsPath: "/models", label: "LM Studio" },
  "llama.cpp": { baseURL: "http://127.0.0.1:8080/v1", modelsPath: "/models", label: "llama.cpp" },
};

export interface Discovery {
  provider: LocalProvider;
  reachable: boolean;
  models: string[];
  error?: string;
}

type Fetch = typeof fetch;

/** Asks the server for its models. Never throws: an unreachable server is reported as reachable: false. */
export async function discover(provider: LocalProvider, opts: { baseURL?: string; fetchImpl?: Fetch; timeoutMs?: number } = {}): Promise<Discovery> {
  const cfg = PROVIDERS[provider];
  if (!cfg) return { provider, reachable: false, models: [], error: `unknown provider ${provider}` };
  const base = (opts.baseURL ?? cfg.baseURL).replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${base}${cfg.modelsPath}`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 3000) });
    if (!res.ok) return { provider, reachable: false, models: [], error: `${cfg.label} answered HTTP ${res.status}` };
    const body: any = await res.json();
    const models = Array.isArray(body?.data) ? body.data.map((m: any) => String(m.id)) : [];
    return { provider, reachable: true, models };
  } catch (err) {
    return { provider, reachable: false, models: [], error: `${cfg.label} is not reachable at ${base}: ${(err as Error).message}` };
  }
}

export interface ToolCall { name: string; arguments: unknown }

/**
 * Pulls tool calls out of a chat response. Accepts OpenAI-style tool_calls, and falls back to a JSON object
 * in the text ({"tool":"name","input":{...}}) for models that do not support native tool calls.
 */
export function parseToolCalls(response: any): ToolCall[] {
  const msg = response?.choices?.[0]?.message;
  if (!msg) return [];
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
    return msg.tool_calls.map((c: any) => {
      let args: unknown = {};
      try { args = typeof c.function?.arguments === "string" ? JSON.parse(c.function.arguments) : c.function?.arguments ?? {}; }
      catch { args = { __unparsable: true }; }
      return { name: String(c.function?.name ?? ""), arguments: args };
    }).filter((c: ToolCall) => c.name);
  }
  const text = typeof msg.content === "string" ? msg.content : "";
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const obj = JSON.parse(match[0]);
    if (typeof obj.tool === "string") return [{ name: obj.tool, arguments: obj.input ?? {} }];
  } catch { /* not a tool call */ }
  return [];
}

/** One chat request with the tool list. Returns the tool calls the model asked for. Nothing is executed here. */
export async function requestToolCalls(
  provider: LocalProvider,
  model: string,
  prompt: string,
  tools: { name: string; description: string }[],
  opts: { baseURL?: string; fetchImpl?: Fetch; timeoutMs?: number } = {},
): Promise<{ ok: boolean; calls: ToolCall[]; error?: string }> {
  const cfg = PROVIDERS[provider];
  const base = (opts.baseURL ?? cfg.baseURL).replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  const body = {
    model,
    messages: [
      { role: "system", content: "You operate a game engine. Call a tool when a change or inspection is needed. Available tools: " + tools.map((t) => `${t.name} (${t.description})`).join("; ") },
      { role: "user", content: prompt },
    ],
    tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: { type: "object" } } })),
  };
  try {
    const res = await doFetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60000),
    });
    if (!res.ok) return { ok: false, calls: [], error: `${cfg.label} answered HTTP ${res.status}` };
    return { ok: true, calls: parseToolCalls(await res.json()) };
  } catch (err) {
    return { ok: false, calls: [], error: `${cfg.label} request failed: ${(err as Error).message}` };
  }
}
