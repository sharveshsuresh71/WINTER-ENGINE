// Applies a reply from a web chat: parses the single JSON block and writes files
// inside the project only. Paths that escape the project root are rejected.
import { resolve, relative, isAbsolute, dirname, sep } from "node:path";
import { realpathSync, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";

import { z } from "../vendor/zod/index.js";

// Reply contract: { "files": [{ "path": string, "content": string }] }
export const ReplySchema = z.object({
  files: z.array(z.object({
    path: z.string().min(1, "path must not be empty"),
    content: z.string(),
  })),
});

export type ReplyFile = z.infer<typeof ReplySchema>["files"][number];

export function parseReply(text: string): ReplyFile[] {
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (!match) throw new Error("No fenced JSON block found in the reply.");
  let raw: unknown;
  try {
    raw = JSON.parse(match[1]);
  } catch (err) {
    throw new Error(`Reply JSON is invalid: ${(err as Error).message}`);
  }
  const parsed = ReplySchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length ? issue.path.join(".") : "reply";
    throw new Error(`Reply does not match the schema at ${where}: ${issue.message}`);
  }
  return parsed.data.files;
}

export function safeTarget(projectDir: string, relPath: string): string {
  if (typeof relPath !== "string" || relPath.length === 0) throw new Error("Empty path rejected.");
  if (isAbsolute(relPath)) throw new Error(`Absolute path rejected: ${relPath}`);
  const root = resolve(projectDir);
  const target = resolve(root, relPath);
  if (!isInside(root, target)) throw new Error(`Path escapes project: ${relPath}`);
  // Lexical check passed. Resolve symlinks on the deepest existing ancestor so a
  // link inside the project cannot redirect a write outside it.
  if (!existsSync(root)) return target; // nothing on disk yet, so no symlink can exist
  const realRoot = realpathSync(root);
  let probe = target;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (!isInside(realRoot, realpathSync(probe))) throw new Error(`Symlink escapes project: ${relPath}`);
  return target;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}

export async function applyFiles(projectDir: string, files: ReplyFile[]): Promise<string[]> {
  const written: string[] = [];
  for (const f of files) {
    const target = safeTarget(projectDir, f.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, f.content, "utf8");
    written.push(f.path);
  }
  return written;
}
