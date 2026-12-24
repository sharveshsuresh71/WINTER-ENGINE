// Planner loop: the model proposes one tool call per turn as a JSON object; the engine
// validates and executes it, then returns the result. Every write needs approval.
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { chat, type ProviderConfig, type ChatMessage } from "./provider.js";
import { readProjectFile, writeProjectFiles, type Approver } from "./tools.js";
import { applyOps } from "./engine-ops.js";

export interface AgentOptions {
  provider: ProviderConfig;
  project: string;
  scenePath: string;        // project-relative path of the scene JSON
  approve: Approver;
  maxSteps?: number;
  fetchImpl?: typeof fetch;
}

export interface AgentRun { done: boolean; summary: string; steps: number; changed: string[] }

const SYSTEM = `You are the WINTER engine assistant. Reply with exactly one JSON object and nothing else.
Tools:
- {"tool":"read_file","input":{"path":"<project-relative path>"}}
- {"tool":"scene_ops","input":{"ops":[ ... ]}} where each op is one of:
  {"op":"create_entity","name":"..."}
  {"op":"set_transform","id":N,"position":[x,y,z],"scale":[x,y,z]}
  {"op":"set_material","id":N,"color":[r,g,b]}   (each 0..1)
When finished, reply {"done":"<short summary>"}.`;

export function parseAction(text: string): { tool: string; input: unknown } | { done: string } {
  const cleaned = text.replace(/```json|```/g, "").trim();
  const start = cleaned.indexOf("{"), end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("reply contains no JSON object");
  const obj = JSON.parse(cleaned.slice(start, end + 1));
  if (typeof obj.done === "string") return { done: obj.done };
  if (typeof obj.tool === "string") return { tool: obj.tool, input: obj.input ?? {} };
  throw new Error('reply must have "tool" or "done"');
}

export async function runAgent(goal: string, opts: AgentOptions): Promise<AgentRun> {
  const maxSteps = opts.maxSteps ?? 8;
  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM }, { role: "user", content: goal }];
  const changed: string[] = [];
  for (let step = 1; step <= maxSteps; step++) {
    const reply = await chat(opts.provider, messages, { fetchImpl: opts.fetchImpl });
    messages.push({ role: "assistant", content: reply.text });
    let action;
    try { action = parseAction(reply.text); }
    catch (err) {
      messages.push({ role: "user", content: `error: ${(err as Error).message}. Reply with one JSON object.` });
      continue;
    }
    if ("done" in action) return { done: true, summary: action.done, steps: step, changed };
    const result = await execTool(action.tool, action.input, opts, changed);
    messages.push({ role: "user", content: `tool result: ${JSON.stringify(result)}` });
  }
  return { done: false, summary: "step limit reached", steps: maxSteps, changed };
}

async function execTool(tool: string, input: unknown, opts: AgentOptions, changed: string[]) {
  try {
    if (tool === "read_file") {
      const r = await readProjectFile(opts.project, input);
      return r;
    }
    if (tool === "scene_ops") {
      const ops = (input as { ops?: unknown[] })?.ops;
      if (!Array.isArray(ops)) return { ok: false, message: "scene_ops needs an ops array" };
      if (!existsSync(`${opts.project}/${opts.scenePath}`)) return { ok: false, message: "scene file not found" };
      const scene = JSON.parse(await readFile(`${opts.project}/${opts.scenePath}`, "utf8"));
      const next = applyOps(scene, ops);
      const r = await writeProjectFiles(opts.project, { files: [{ path: opts.scenePath, content: JSON.stringify(next, null, 2) }] }, opts.approve);
      if (r.ok) changed.push(...(r.changed ?? []));
      return r;
    }
    return { ok: false, message: `unknown tool: ${tool}` };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}
