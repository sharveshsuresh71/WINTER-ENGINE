// Applies a reply from a web chat: parses the single JSON block and writes files
// inside the project only. Paths that escape the project root are rejected.
// Same containment rules as src/cli/apply.ts: lexical check, then symlinks resolved on the
// deepest existing ancestor, so a link inside the project cannot redirect a write outside it.
import { resolve, relative, isAbsolute, dirname, sep } from "node:path";
import { realpathSync, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
export function parseReply(text) {
    const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (!match)
        throw new Error("No fenced JSON block found in the reply.");
    let data;
    try {
        data = JSON.parse(match[1]);
    }
    catch (err) {
        throw new Error(`Reply JSON is invalid: ${err.message}`);
    }
    if (!Array.isArray(data.files))
        throw new Error('Reply JSON needs a "files" array.');
    for (const f of data.files) {
        if (typeof f.path !== "string" || typeof f.content !== "string") {
            throw new Error("Each file needs string fields path and content.");
        }
    }
    return data.files;
}
function isInside(root, candidate) {
    const rel = relative(root, candidate);
    return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}
export function safeTarget(projectDir, relPath) {
    if (typeof relPath !== "string" || relPath.length === 0)
        throw new Error("Empty path rejected.");
    if (isAbsolute(relPath))
        throw new Error(`Absolute path rejected: ${relPath}`);
    const root = resolve(projectDir);
    const target = resolve(root, relPath);
    if (!isInside(root, target))
        throw new Error(`Path escapes project: ${relPath}`);
    if (!existsSync(root))
        return target; // nothing on disk yet, so no symlink can exist
    const realRoot = realpathSync(root);
    let probe = target;
    while (!existsSync(probe)) {
        const parent = dirname(probe);
        if (parent === probe)
            break;
        probe = parent;
    }
    if (!isInside(realRoot, realpathSync(probe)))
        throw new Error(`Symlink escapes project: ${relPath}`);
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
