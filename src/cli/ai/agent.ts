// Planner loop: the model proposes one tool call per turn as a JSON object; the engine
// validates and executes it, then returns the result. Every write needs approval.
// Shares the same scene data model as the desktop Tauri assistant (winter.scene format).
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { chat, type ProviderConfig, type ChatMessage } from "./provider.js";
import { readProjectFile, writeProjectFiles, type Approver, ToolResult } from "./tools.js";
import { applyOps } from "./engine-ops.js";
import { profiler } from "../../engine/profiler.js";

export interface AgentOptions {
  provider: ProviderConfig;
  project: string;
  scenePath: string;        // project-relative path of the scene JSON (e.g. "scenes/main.scene.json")
  approve: Approver;
  maxSteps?: number;
  fetchImpl?: typeof fetch;
}

export interface AgentRun { done: boolean; summary: string; steps: number; changed: string[] }

const SYSTEM = `You are the WINTER engine assistant. You operate on a WINTER scene using the shared scene data model.
Scene entities have: id (number), name (string), parent (number|null), transform {position, rotation, scale},
mesh (string|null), body, character, audio, animation, enemy components.

Tools:
- read_file: {"tool":"read_file","input":{"path":"<project-relative path>"}}
- inspect_scene: {"tool":"inspect_scene","input":{"scene":"scenes/main.scene.json"}}
- create_entity: {"tool":"create_entity","input":{"name":"Hero","scene":"scenes/main.scene.json"}}
- set_transform: {"tool":"set_transform","input":{"id":1,"position":[0,2,0],"scale":[1,1,1],"scene":"scenes/main.scene.json"}}
- set_component: {"tool":"set_component","input":{"id":1,"component":"character","data":{"radius":0.4,"halfHeight":0.9,"moveSpeed":4,"jumpSpeed":6},"scene":"scenes/main.scene.json"}}
- delete_entity: {"tool":"delete_entity","input":{"id":1,"scene":"scenes/main.scene.json"}}
- rename_entity: {"tool":"rename_entity","input":{"id":1,"name":"Player","scene":"scenes/main.scene.json"}}
- duplicate_entity: {"tool":"duplicate_entity","input":{"id":1,"new_name":"Hero Copy","scene":"scenes/main.scene.json"}}
- save_scene: {"tool":"save_scene","input":{"scene":"scenes/main.scene.json","data":{...full scene JSON...}}}
- validate_scene: {"tool":"validate_scene","input":{"scene":"scenes/main.scene.json"}}
- check_missing_assets: {"tool":"check_missing_assets","input":{"scene":"scenes/main.scene.json"}}
- write_project_file: {"tool":"write_project_file","input":{"path":"scenes/main.scene.json","content":"{...}"}}
- inspect_assets: {"tool":"inspect_assets","input":{}}
- inspect_project: {"tool":"inspect_project","input":{}}

When finished, reply {"done":"<short summary>"}.
Every modification to the scene requires approval unless it is read-only.`;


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
    profiler.begin("agent_step");
    const reply = await chat(opts.provider, messages, { fetchImpl: opts.fetchImpl });
    messages.push({ role: "assistant", content: reply.text });
    let action;
    try { action = parseAction(reply.text); }
    catch (err) {
      messages.push({ role: "user", content: `error: ${(err as Error).message}. Reply with one JSON object.` });
      profiler.end("agent_step");
      continue;
    }
    if ("done" in action) { profiler.end("agent_step"); return { done: true, summary: action.done, steps: step, changed }; }
    const result = await execTool(action.tool, action.input, opts, changed);
    messages.push({ role: "user", content: `tool result: ${JSON.stringify(result)}` });
    profiler.end("agent_step");
  }
  return { done: false, summary: "step limit reached", steps: maxSteps, changed };
}

async function execTool(tool: string, input: unknown, opts: AgentOptions, changed: string[]): Promise<ToolResult> {
  try {
    // Read-only tools
    if (tool === "read_file") {
      return await readProjectFile(opts.project, input as { path: string });
    }
    if (tool === "inspect_project") {
      return await readProjectFile(opts.project, { path: "winter.project.json" });
    }
    if (tool === "inspect_scene") {
      const { scene } = input as { scene?: string };
      const scenePath = scene ?? opts.scenePath;
      if (!existsSync(`${opts.project}/${scenePath}`)) {
        return { ok: false, message: `scene file not found: ${scenePath}` };
      }
      const content = await readFile(`${opts.project}/${scenePath}`, "utf8");
      return { ok: true, message: content };
    }
    if (tool === "inspect_assets") {
      return await readProjectFile(opts.project, { path: "assets" });
    }

    // Scene modification tools (require scene file)
    const scenePath = (input as { scene?: string })?.scene ?? opts.scenePath;
    if (!existsSync(`${opts.project}/${scenePath}`)) {
      return { ok: false, message: `scene file not found: ${scenePath}` };
    }

    // Legacy scene_ops tool (used by tests and desktop assistant)
    if (tool === "scene_ops") {
      const { ops } = input as { ops?: unknown[] };
      if (!Array.isArray(ops)) return { ok: false, message: "scene_ops needs an ops array" };
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }

    if (tool === "validate_scene" || tool === "check_missing_assets") {
      // Read-only validation
      const content = await readFile(`${opts.project}/${scenePath}`, "utf8");
      const scene = JSON.parse(content);
      if (tool === "validate_scene") {
        return validateScene(scene);
      }
      return checkMissingAssets(opts.project, scene);
    }

    // Write tools - need approval
    if (tool === "create_entity") {
      const { name } = input as { name: string };
      const ops: unknown[] = [{ op: "create_entity", name }];
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }
    if (tool === "set_transform") {
      const { id, position, scale, rotation } = input as { id: number; position?: number[]; scale?: number[]; rotation?: number[] };
      const ops: unknown[] = [{ op: "set_transform", id, position, scale, rotation }];
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }
    if (tool === "set_component") {
      const { id, component, data } = input as { id: number; component: string; data: unknown };
      const ops: unknown[] = [{ op: "set_component", id, component, data }];
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }
    if (tool === "delete_entity") {
      const { id } = input as { id: number };
      const ops: unknown[] = [{ op: "delete_entity", id }];
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }
    if (tool === "rename_entity") {
      const { id, name } = input as { id: number; name: string };
      const ops: unknown[] = [{ op: "rename_entity", id, name }];
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }
    if (tool === "duplicate_entity") {
      const { id, new_name } = input as { id: number; new_name: string };
      const ops: unknown[] = [{ op: "duplicate_entity", id, new_name }];
      return applySceneOps(opts.project, scenePath, ops, opts.approve, changed);
    }
    if (tool === "save_scene") {
      const { data } = input as { data: unknown };
      const r = await writeProjectFiles(opts.project, { files: [{ path: scenePath, content: JSON.stringify(data, null, 2) }] }, opts.approve);
      if (r.ok) changed.push(...(r.changed ?? []));
      return r;
    }
    if (tool === "write_project_file") {
      const { path, content } = input as { path: string; content: string };
      const r = await writeProjectFiles(opts.project, { files: [{ path, content }] }, opts.approve);
      if (r.ok) changed.push(...(r.changed ?? []));
      return r;
    }

    return { ok: false, message: `unknown tool: ${tool}` };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

async function applySceneOps(
  project: string,
  scenePath: string,
  ops: unknown[],
  approve: Approver,
  changed: string[],
): Promise<ToolResult> {
  const content = await readFile(`${project}/${scenePath}`, "utf8");
  const scene = JSON.parse(content);
  const next = applyOps(scene, ops);
  const r = await writeProjectFiles(project, { files: [{ path: scenePath, content: JSON.stringify(next, null, 2) }] }, approve);
  if (r.ok) changed.push(...(r.changed ?? []));
  return r;
}

function validateScene(scene: unknown): ToolResult {
  const issues: string[] = [];
  const recommendations: string[] = [];
  const entities = (scene as { entities?: unknown[] }).entities ?? [];
  for (const e of entities as unknown[]) {
    const ent = e as { id?: number; name?: string; parent?: unknown; body?: unknown; character?: unknown; animation?: unknown; mesh?: unknown; enemy?: unknown };
    const id = ent.id ?? 0;
    const name = ent.name ?? "unnamed";
    if ((ent.body !== undefined || ent.character !== undefined) && ent.parent !== null && ent.parent !== undefined) {
      issues.push(`Entity '${name}' (id:${id}) is a physics entity with a parent; physics entities must be at root`);
    }
    if (ent.animation !== undefined && ent.mesh === undefined) {
      issues.push(`Entity '${name}' (id:${id}) has animation but no mesh`);
    }
    if (ent.enemy !== undefined) {
      const en = ent.enemy as { attack_range?: number; detect_range?: number; lose_range?: number };
      const attack = en.attack_range ?? 0;
      const detect = en.detect_range ?? 0;
      const lose = en.lose_range ?? 0;
      if (attack >= detect) issues.push(`Entity '${name}' (id:${id}) enemy attack_range >= detect_range`);
      if (detect >= lose) issues.push(`Entity '${name}' (id:${id}) enemy detect_range >= lose_range`);
    }
  }
  const valid = issues.length === 0;
  if (valid) recommendations.push("Scene is valid");
  else recommendations.push("Fix the issues above before exporting");
  return {
    ok: true,
    message: JSON.stringify({ valid, issues, recommendations, entity_count: entities.length }),
  };
}

function checkMissingAssets(projectRoot: string, scene: unknown): ToolResult {
  const missing: string[] = [];
  const entities = (scene as { entities?: unknown[] }).entities ?? [];
  const fs = require("node:fs");
  const path = require("node:path");
  for (const e of entities as unknown[]) {
    const ent = e as { name?: string; mesh?: string; animation?: { skeleton?: string; clip?: string } };
    if (ent.mesh) {
      const mp = path.join(projectRoot, ent.mesh);
      if (!fs.existsSync(mp)) {
        missing.push(`${ent.mesh} (referenced by entity ${ent.name ?? "unknown"})`);
      }
    }
    if (ent.animation) {
      if (ent.animation.skeleton) {
        const sp = path.join(projectRoot, ent.animation.skeleton);
        if (!fs.existsSync(sp)) missing.push(`${ent.animation.skeleton} (animation skeleton for ${ent.name ?? "unknown"})`);
      }
      if (ent.animation.clip) {
        const cp = path.join(projectRoot, ent.animation.clip);
        if (!fs.existsSync(cp)) missing.push(`${ent.animation.clip} (animation clip for ${ent.name ?? "unknown"})`);
      }
    }
  }
  return { ok: true, message: JSON.stringify({ missing, count: missing.length }) };
}
