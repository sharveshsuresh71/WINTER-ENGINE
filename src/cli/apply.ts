// Applies a reply from a web chat: parses the single JSON block and writes files
// inside the project only. Paths that escape the project root are rejected.
import { resolve, relative, isAbsolute, dirname } from "node:path";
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
  if (isAbsolute(relPath)) throw new Error(`Absolute path rejected: ${relPath}`);
  const root = resolve(projectDir);
  const target = resolve(root, relPath);
  const rel = relative(root, target);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path escapes project: ${relPath}`);
  }
  return target;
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
