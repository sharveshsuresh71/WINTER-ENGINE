// OpenAI-compatible chat client (works with hosted APIs and local servers such as
// Ollama, LM Studio, llama.cpp). Timeouts, cancellation, and key redaction in errors.
// The API key is read from an environment variable by name; it is never stored in a file.

export interface ProviderConfig {
  baseUrl: string;        // e.g. http://localhost:11434/v1 or https://api.openai.com/v1
  model: string;
  apiKeyEnv?: string;     // name of env var holding the key; omit for local servers
  timeoutMs?: number;
}

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }

export interface ChatResult {
  text: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ProviderError";
  }
}

export function validateConfig(cfg: ProviderConfig): void {
  let url: URL;
  try { url = new URL(cfg.baseUrl); } catch { throw new ProviderError("baseUrl is not a valid URL"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ProviderError("baseUrl must be http or https");
  if (!cfg.model || !cfg.model.trim()) throw new ProviderError("model is required");
}

function redact(text: string, secret: string | undefined): string {
  return secret ? text.split(secret).join("[REDACTED]") : text;
}

export async function chat(cfg: ProviderConfig, messages: ChatMessage[], opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<ChatResult> {
  validateConfig(cfg);
  const key = cfg.apiKeyEnv ? process.env[cfg.apiKeyEnv] : undefined;
  if (cfg.apiKeyEnv && !key) throw new ProviderError(`environment variable ${cfg.apiKeyEnv} is not set`);
  const timeoutMs = cfg.timeoutMs ?? 60_000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => ctrl.abort(new Error("cancelled"));
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: cfg.model, messages, stream: false }),
      signal: ctrl.signal,
    });
    const raw = await res.text();
    if (!res.ok) throw new ProviderError(`provider returned HTTP ${res.status}: ${redact(raw.slice(0, 300), key)}`, res.status);
    let data: any;
    try { data = JSON.parse(raw); } catch { throw new ProviderError("provider returned non-JSON body"); }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new ProviderError("provider response has no choices[0].message.content");
    return {
      text,
      usage: data.usage ? { promptTokens: data.usage.prompt_tokens, completionTokens: data.usage.completion_tokens } : undefined,
    };
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    const msg = (err as Error).message || String(err);
    throw new ProviderError(redact(msg, key));
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
