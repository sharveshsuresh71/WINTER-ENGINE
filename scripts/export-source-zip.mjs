#!/usr/bin/env node
// Portable source project export (Phase 7, target A).
//
// Produces a ZIP that can be extracted on another machine and built with
// `npm install && npm run build`. It excludes dependencies, git history,
// build output, editor caches and anything that looks like a credential.
// The archive gets a MANIFEST.json (path, size, sha256 per file) and an
// EXPORT_REPORT.md. After writing, the ZIP is re-read with `unzip -t` and
// checked against the manifest, so a broken export is reported, not shipped.
//
// Usage: node scripts/export-source-zip.mjs [outDir]
//   outDir defaults to ./dist-export. Output: winter-engine-source-<version>.zip

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Directory names skipped wherever they appear.
export const EXCLUDED_DIRS = new Set([
  "node_modules", ".git", ".github", "dist", "test-output", "target", ".cache", ".vite", ".idea", ".vscode", "__pycache__",
]);

// Relative paths (forward slashes) skipped as directory prefixes.
export const EXCLUDED_PREFIXES = ["desktop/src-tauri/target/", "desktop/ui/engine/", "dist-export/"];

// File-name patterns that are never exported, even if they sit in an allowed folder.
const SECRET_PATTERNS = [/^\.env(\..*)?$/i, /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i, /secret/i, /credential/i, /\.log$/i, /\.tmp$/i, /~$/];

// Files that must exist in the export. Missing ones fail the export.
export const REQUIRED_FILES = ["package.json", "tsconfig.json", "bin/winter.js", "src/engine/engine.ts", "README.md", "LICENSE"];

export function isExcluded(relPath) {
  const parts = relPath.split("/");
  if (parts.some((p) => EXCLUDED_DIRS.has(p))) return "excluded directory";
  if (EXCLUDED_PREFIXES.some((p) => relPath.startsWith(p))) return "excluded build output";
  const name = parts[parts.length - 1];
  if (SECRET_PATTERNS.some((re) => re.test(name))) return "credential or temporary file";
  return null;
}

// Walks the tree and returns { files: [{ rel, abs, size }], skipped: { reason: count } }.
export function collectFiles(root = ROOT) {
  const files = [];
  const skipped = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).split(sep).join("/");
      const reason = isExcluded(rel);
      if (reason) {
        skipped[reason] = (skipped[reason] || 0) + 1;
        continue;
      }
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        files.push({ rel, abs, size: statSync(abs).size });
      }
    }
  };
  walk(root);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, skipped };
}

export function sha256File(abs) {
  return createHash("sha256").update(readFileSync(abs)).digest("hex");
}

// Returns the list of required files that are missing from the collected set.
export function findMissingRequired(files) {
  const have = new Set(files.map((f) => f.rel));
  return REQUIRED_FILES.filter((r) => !have.has(r));
}

export function readVersion(root = ROOT) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return pkg.version || "0.0.0";
}

// Stages the files into a temp folder, adds the manifest and report, then zips the folder.
export function buildExport({ root = ROOT, outDir = join(root, "dist-export") } = {}) {
  const { files, skipped } = collectFiles(root);
  const missing = findMissingRequired(files);
  if (missing.length) {
    throw new Error(`export aborted, required files missing: ${missing.join(", ")}`);
  }

  const version = readVersion(root);
  const zipName = `winter-engine-source-${version}.zip`;
  const stage = mkdtempSync(join(tmpdir(), "winter-export-"));
  const stageRoot = join(stage, `winter-engine-source-${version}`);
  mkdirSync(stageRoot, { recursive: true });

  const manifest = [];
  let uncompressed = 0;
  for (const f of files) {
    const dest = join(stageRoot, f.rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(f.abs, dest);
    const hash = sha256File(f.abs);
    manifest.push({ path: f.rel, size: f.size, sha256: hash });
    uncompressed += f.size;
  }

  const manifestDoc = {
    name: "winter-engine-source",
    version,
    fileCount: manifest.length,
    uncompressedBytes: uncompressed,
    files: manifest,
  };
  writeFileSync(join(stageRoot, "MANIFEST.json"), JSON.stringify(manifestDoc, null, 2) + "\n");

  const skippedLines = Object.entries(skipped).map(([k, v]) => `- ${k}: ${v}`).join("\n") || "- none";
  writeFileSync(
    join(stageRoot, "EXPORT_REPORT.md"),
    [
      `# WINTER ENGINE source export ${version}`,
      "",
      `- Files: ${manifest.length}`,
      `- Uncompressed size: ${uncompressed} bytes`,
      `- Required files present: ${REQUIRED_FILES.join(", ")}`,
      "",
      "## Excluded from this export",
      skippedLines,
      "",
      "## Setup",
      "1. Install Node.js 18 or newer.",
      "2. `npm install`",
      "3. `npm run build`",
      "4. `npm test` (optional)",
      "",
      "Verify files with MANIFEST.json (sha256 per file).",
      "",
    ].join("\n"),
  );

  mkdirSync(outDir, { recursive: true });
  const zipPath = join(outDir, zipName);
  rmSync(zipPath, { force: true });
  try {
    execFileSync("zip", ["-q", "-r", "-X", zipPath, `winter-engine-source-${version}`], { cwd: stage, stdio: "pipe" });
  } catch (err) {
    throw new Error(`zip failed (is the 'zip' command installed?): ${err.message}`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  verifyZip(zipPath, manifestDoc);
  return { zipPath, manifest: manifestDoc, skipped };
}

// Checks the archive: integrity via `unzip -t`, then entry list and checksums against the manifest.
export function verifyZip(zipPath, manifestDoc) {
  try {
    execFileSync("unzip", ["-tq", zipPath], { stdio: "pipe" });
  } catch (err) {
    throw new Error(`ZIP integrity check failed: ${err.stderr?.toString() || err.message}`);
  }
  const verifyDir = mkdtempSync(join(tmpdir(), "winter-verify-"));
  try {
    execFileSync("unzip", ["-q", zipPath, "-d", verifyDir], { stdio: "pipe" });
    const prefix = `${verifyDir}/winter-engine-source-${manifestDoc.version}`;
    for (const f of manifestDoc.files) {
      const abs = join(prefix, f.path);
      if (!existsSync(abs)) throw new Error(`ZIP is missing ${f.path}`);
      if (sha256File(abs) !== f.sha256) throw new Error(`checksum mismatch: ${f.path}`);
    }
  } finally {
    rmSync(verifyDir, { recursive: true, force: true });
  }
  return true;
}

if (import.meta.url === `file://${process.argv[1]}` || basename(process.argv[1] || "") === "export-source-zip.mjs") {
  try {
    const outDir = resolve(process.argv[2] || join(ROOT, "dist-export"));
    const { zipPath, manifest, skipped } = buildExport({ outDir });
    const skippedTotal = Object.values(skipped).reduce((a, b) => a + b, 0);
    console.log(`Exported ${manifest.fileCount} files (${manifest.uncompressedBytes} bytes, ${skippedTotal} excluded)`);
    console.log(`Verified: ${zipPath}`);
  } catch (err) {
    console.error(`export failed: ${err.message}`);
    process.exit(1);
  }
}
