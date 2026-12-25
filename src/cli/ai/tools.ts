// Structured engine tools for the assistant: strict validation, containment, approval,
// atomic multi-file writes, and rollback on failure. The assistant never runs shell commands.
import { readFile, writeFile, rename, rm, mkdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "../../vendor/zod/index.js";
import { safeTarget } from "../apply.js";

export const ReadFileInput = z.object({ path: z.string().min(1) }).strict();
export const WriteFilesInput = z.object({
  files: z.array(z.object({ path: z.string().min(1), content: z.string() }).strict()).min(1).max(50),
}).strict();

export type Approver = (summary: { paths: string[]; overwrites: string[] }) => Promise<boolean> | boolean;

export interface ToolResult { ok: boolean; message: string; changed?: string[] }

export async function readProjectFile(project: string, input: unknown): Promise<ToolResult> {
  const { path } = ReadFileInput.parse(input);
  const target = safeTarget(project, path);
  if (!existsSync(target)) return { ok: false, message: `not found: ${path}` };
  return { ok: true, message: await readFile(target, "utf8") };
}

/**
 * Writes several files as one change. Duplicate paths are rejected. Existing files are
 * overwritten only with approval. Every write goes to a temp file then renames; if any
 * step fails, all earlier changes are restored from backups.
 */
export async function writeProjectFiles(project: string, input: unknown, approve: Approver): Promise<ToolResult> {
  const { files } = WriteFilesInput.parse(input);
  const seen = new Set<string>();
  const plan: { path: string; target: string; content: string }[] = files.map((f) => {
    const target = safeTarget(project, f.path);
    if (seen.has(target)) throw new Error(`duplicate path in change: ${f.path}`);
    seen.add(target);
    return { path: f.path, target, content: f.content };
  });
  const overwrites = plan.filter((p) => existsSync(p.target)).map((p) => p.path);
  const paths = plan.map((p) => p.path);
  const allowed = await approve({ paths, overwrites });
  if (!allowed) return { ok: false, message: "change was not approved" };

  const backups = new Map<string, string | null>();
  for (const p of plan) backups.set(p.target, existsSync(p.target) ? await readFile(p.target, "utf8") : null);
  const done: string[] = [];
  try {
    for (const p of plan) {
      await mkdir(dirname(p.target), { recursive: true });
      const tmp = join(dirname(p.target), `.winter-${randomUUID()}.tmp`);
      await writeFile(tmp, p.content, "utf8");
      await rename(tmp, p.target);
      done.push(p.target);
    }
    return { ok: true, message: `wrote ${plan.length} file(s)`, changed: paths };
  } catch (err) {
    for (const target of done.reverse()) {
      const prior = backups.get(target);
      if (prior === null || prior === undefined) await unlink(target).catch(() => {});
      else await writeFile(target, prior, "utf8").catch(() => {});
    }
    return { ok: false, message: `rolled back after error: ${(err as Error).message}` };
  }
}
