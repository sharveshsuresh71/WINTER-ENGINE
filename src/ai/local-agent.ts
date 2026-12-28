// Runs a local model's tool calls through the shared registry. The client (and its permissions) comes from
// the host, never from the model's output. Each call is checked by the registry: permission, input
// validation, approval, scene version. A refused call is reported back as a failed step, not retried silently.
import { requestToolCalls, type LocalProvider, type ToolCall } from "./local-models.js";
import type { Client, ToolRegistry, CallResult } from "./registry.js";

export interface AgentStep { tool: string; input: unknown; result: CallResult }
export interface AgentRun { ok: boolean; error?: string; steps: AgentStep[]; modelCalls: ToolCall[] }

export async function runLocalAgent(opts: {
  registry: ToolRegistry;
  client: Client;
  provider: LocalProvider;
  model: string;
  prompt: string;
  baseURL?: string;
  fetchImpl?: typeof fetch;
  maxSteps?: number;
}): Promise<AgentRun> {
  const tools = opts.registry.list(opts.client);
  const described = tools.map((t) => ({ name: t.name, description: t.kind === "write" ? "changes the scene (needs approval)" : "reads the scene" }));
  const asked = await requestToolCalls(opts.provider, opts.model, opts.prompt, described, { baseURL: opts.baseURL, fetchImpl: opts.fetchImpl });
  if (!asked.ok) return { ok: false, error: asked.error, steps: [], modelCalls: [] };
  const steps: AgentStep[] = [];
  for (const call of asked.calls.slice(0, opts.maxSteps ?? 4)) {
    const result = await opts.registry.call(opts.client, call.name, call.arguments);
    steps.push({ tool: call.name, input: call.arguments, result });
  }
  return { ok: true, steps, modelCalls: asked.calls };
}
