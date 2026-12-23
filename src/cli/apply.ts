// Applies a reply from a web chat: parses the single JSON block and writes files
// inside the project only. Paths that escape the project root are rejected.
import { resolve, relative, isAbsolute, dirname } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

export interface ReplyFile {
  path: string;
  content: string;
}

export function parseReply(text: string): ReplyFile[] {
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (!match) throw new Error("No fenced JSON block found in the reply.");
  let data: { files?: unknown };
  try {
    data = JSON.parse(match[1]);
  } catch (err) {
    throw new Error(`Reply JSON is invalid: ${(err as Error).message}`);
  }
  if (!Array.isArray(data.files)) throw new Error('Reply JSON needs a "files" array.');
  for (const f of data.files as Partial<ReplyFile>[]) {
    if (typeof f.path !== "string" || typeof f.content !== "string") {
      throw new Error("Each file needs string fields path and content.");
    }
  }
  return data.files as ReplyFile[];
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
