export const PROVIDERS = {
    ollama: { baseURL: "http://127.0.0.1:11434/v1", modelsPath: "/models", label: "Ollama" },
    "lm-studio": { baseURL: "http://127.0.0.1:1234/v1", modelsPath: "/models", label: "LM Studio" },
    "llama.cpp": { baseURL: "http://127.0.0.1:8080/v1", modelsPath: "/models", label: "llama.cpp" },
};
/** Asks the server for its models. Never throws: an unreachable server is reported as reachable: false. */
export async function discover(provider, opts = {}) {
    const cfg = PROVIDERS[provider];
    if (!cfg)
        return { provider, reachable: false, models: [], error: `unknown provider ${provider}` };
    const base = (opts.baseURL ?? cfg.baseURL).replace(/\/$/, "");
    const doFetch = opts.fetchImpl ?? fetch;
    try {
        const res = await doFetch(`${base}${cfg.modelsPath}`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 3000) });
        if (!res.ok)
            return { provider, reachable: false, models: [], error: `${cfg.label} answered HTTP ${res.status}` };
        const body = await res.json();
        const models = Array.isArray(body?.data) ? body.data.map((m) => String(m.id)) : [];
        return { provider, reachable: true, models };
    }
    catch (err) {
        return { provider, reachable: false, models: [], error: `${cfg.label} is not reachable at ${base}: ${err.message}` };
    }
}
/**
 * Pulls tool calls out of a chat response. Accepts OpenAI-style tool_calls, and falls back to a JSON object
 * in the text ({"tool":"name","input":{...}}) for models that do not support native tool calls.
 */
export function parseToolCalls(response) {
    const msg = response?.choices?.[0]?.message;
    if (!msg)
        return [];
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
        return msg.tool_calls.map((c) => {
            let args = {};
            try {
                args = typeof c.function?.arguments === "string" ? JSON.parse(c.function.arguments) : c.function?.arguments ?? {};
            }
            catch {
                args = { __unparsable: true };
            }
            return { name: String(c.function?.name ?? ""), arguments: args };
        }).filter((c) => c.name);
    }
    const text = typeof msg.content === "string" ? msg.content : "";
    const match = text.match(/\{[\s\S]*\}/);
    if (!match)
        return [];
    try {
        const obj = JSON.parse(match[0]);
        if (typeof obj.tool === "string")
            return [{ name: obj.tool, arguments: obj.input ?? {} }];
    }
    catch { /* not a tool call */ }
    return [];
}
/** One chat request with the tool list. Returns the tool calls the model asked for. Nothing is executed here. */
export async function requestToolCalls(provider, model, prompt, tools, opts = {}) {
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
        if (!res.ok)
            return { ok: false, calls: [], error: `${cfg.label} answered HTTP ${res.status}` };
        return { ok: true, calls: parseToolCalls(await res.json()) };
    }
    catch (err) {
        return { ok: false, calls: [], error: `${cfg.label} request failed: ${err.message}` };
    }
}
