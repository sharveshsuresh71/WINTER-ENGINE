// Applies a reply from a web chat: parses the single JSON block and writes files
// inside the project only. Paths that escape the project root are rejected.
import { resolve, relative, isAbsolute, dirname } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

export function parseReply(text) {
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (!match) throw new Error("No fenced JSON block found in the reply.");
  let data;
  try {
    data = JSON.parse(match[1]);
  } catch (err) {
    throw new Error(`Reply JSON is invalid: ${err.message}`);
  }
  if (!Array.isArray(data.files)) throw new Error('Reply JSON needs a "files" array.');
  for (const f of data.files) {
    if (typeof f.path !== "string" || typeof f.content !== "string") {
      throw new Error("Each file needs string fields path and content.");
    }
  }
  return data.files;
}

export function safeTarget(projectDir, relPath) {
  if (isAbsolute(relPath)) throw new Error(`Absolute path rejected: ${relPath}`);
  const root = resolve(projectDir);
  const target = resolve(root, relPath);
  const rel = relative(root, target);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path escapes project: ${relPath}`);
  }
  return target;
}

export async function applyFiles(projectDir, files) {
  const written = [];
  for (const f of files) {
    const target = safeTarget(projectDir, f.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, f.content, "utf8");
    written.push(f.path);
  }
  return written;
}
