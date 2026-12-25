#!/usr/bin/env node
// Portable source project export (Phase 7, target A).
//
// Produces a ZIP that can be extracted on another machine and built with
// `npm install && npm run build`. It excludes dependencies, git history,
// build output, editor caches and anything that looks like a credential.
// The archive gets a MANIFEST.json (path, size, sha256 per file) and an
// EXPORT_REPORT.md. After writing, the ZIP is re-read and checked against
// the manifest using only Node built-ins (no external `zip`/`unzip`), so a
// broken export is reported, not shipped, on any platform.
//
// Usage: node scripts/export-source-zip.mjs [outDir]
//   outDir defaults to ./dist-export. Output: winter-engine-source-<version>.zip

import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync, crc32 } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ZIP signatures (little-endian).
const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_END = 0x06054b50;
const ZIP_DATA_DESCRIPTOR = 0x08074b50;

// Directory names skipped wherever they appear.
export const EXCLUDED_DIRS = new Set([
  "node_modules", ".git", ".github", "dist", "dist-export", ".build", "test-output", "target", ".cache", ".vite", ".idea", ".vscode", "__pycache__",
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
  if (relPath === "MANIFEST.json" || relPath === "EXPORT_REPORT.md") return "export artifact";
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

function u16(buf, off, v) { buf.writeUInt16LE(v, off); }
function u32(buf, off, v) { buf.writeUInt32LE(v, off); }

// MS-DOS date/time from now.
function dosNow() {
  const now = new Date();
  const dosDate = (now.getDate() & 31) | ((now.getMonth() + 1 & 15) << 5) | ((now.getFullYear() - 1980) & 127) << 9;
  const dosTime = ((now.getSeconds() / 2 | 0) & 31) | ((now.getMinutes() & 63) << 5) | ((now.getHours() & 31) << 11);
  return [dosTime, dosDate];
}

/** Collect every file under `rootDir` as { name, data } sorted by name, prefixed. */
function gatherFiles(rootDir, prefix) {
  const entries = [];
  const walk = (dir, pfx) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const name = pfx ? pfx + "/" + entry.name : entry.name;
      if (entry.isDirectory()) walk(abs, name);
      else entries.push({ name, data: readFileSync(abs) });
    }
  };
  walk(rootDir, prefix);
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return entries;
}

/** Write a deflate ZIP to `zipPath` from every file under `rootDir`. Pure Node.
 *  Entries are prefixed with `prefix` (defaults to the root folder name) so the
 *  archive contains a single top-level folder. */
export function writeZip(rootDir, zipPath, prefix = basename(rootDir)) {
  const entries = gatherFiles(rootDir, prefix);
  const [dosTime, dosDate] = dosNow();
  const flag = 0x0008 | 0x0800; // data descriptor follows data + UTF-8 names
  const chunks = [];
  const central = []; // { nameBuf, crc, compSize, uncompSize, localOffset }
  let cursor = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const deflated = deflateRawSync(e.data, { level: 6 });
    const crc = crc32(e.data);
    const localOffset = cursor;
    const lh = Buffer.alloc(30 + nameBuf.length);
    u32(lh, 0, ZIP_LOCAL);
    u16(lh, 4, 20); u16(lh, 6, flag); u16(lh, 8, 8); // method: deflate
    u16(lh, 10, dosTime); u16(lh, 12, dosDate);
    u32(lh, 14, crc); u32(lh, 18, deflated.length); u32(lh, 22, e.data.length);
    u16(lh, 26, nameBuf.length); u16(lh, 28, 0);
    nameBuf.copy(lh, 30);
    chunks.push(lh);
    chunks.push(deflated);
    const dd = Buffer.alloc(16);
    u32(dd, 0, ZIP_DATA_DESCRIPTOR);
    u32(dd, 4, crc); u32(dd, 8, deflated.length); u32(dd, 12, e.data.length);
    chunks.push(dd);
    cursor += lh.length + deflated.length + dd.length;
    central.push({ nameBuf, crc, compSize: deflated.length, uncompSize: e.data.length, localOffset });
  }

  const cdOffset = cursor;
  for (const c of central) {
    const cd = Buffer.alloc(46 + c.nameBuf.length);
    u32(cd, 0, ZIP_CENTRAL);
    u16(cd, 4, 20); u16(cd, 6, 20); // made by / needed
    u16(cd, 8, flag); u16(cd, 10, 8);
    u16(cd, 12, dosTime); u16(cd, 14, dosDate);
    u32(cd, 16, c.crc); u32(cd, 20, c.compSize); u32(cd, 24, c.uncompSize);
    u16(cd, 28, c.nameBuf.length); u16(cd, 30, 0); u16(cd, 32, 0);
    u16(cd, 34, 0); u16(cd, 36, 0);
    u32(cd, 38, 0x00010020); // external attrs: regular file
    u32(cd, 42, c.localOffset);
    c.nameBuf.copy(cd, 46);
    chunks.push(cd);
    cursor += cd.length;
  }
  const cdSize = cursor - cdOffset;

  const eocd = Buffer.alloc(22);
  u32(eocd, 0, ZIP_END);
  u16(eocd, 4, 0); u16(eocd, 6, 0);
  u16(eocd, 8, central.length); u16(eocd, 10, central.length);
  u32(eocd, 12, cdSize); u32(eocd, 16, cdOffset);
  u16(eocd, 20, 0);
  chunks.push(eocd);

  const out = Buffer.concat(chunks);
  mkdirSync(dirname(zipPath), { recursive: true });
  writeFileSync(zipPath, out);
  return out;
}

/** Return the names of every entry in a ZIP. Pure Node. */
export function zipFileNames(zipPath) {
  const buf = readFileSync(zipPath);
  const eocd = findEocd(buf);
  const cdOffset = eocd.readUInt32LE(16);
  const cdSize = eocd.readUInt32LE(12);
  const numEntries = eocd.readUInt16LE(8);
  const cd = buf.subarray(cdOffset, cdOffset + cdSize);
  const names = [];
  let p = 0;
  for (let i = 0; i < numEntries; i++) {
    if (cd.readUInt32LE(p) !== ZIP_CENTRAL) throw new Error("bad central directory signature");
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    names.push(cd.subarray(p + 46, p + 46 + nameLen).toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/** Verify a ZIP against a manifest doc (path, size, sha256 per file). Pure Node. */
export function verifyZip(zipPath, manifestDoc) {
  const buf = readFileSync(zipPath);
  const eocd = findEocd(buf);
  const cdOffset = eocd.readUInt32LE(16);
  const cdSize = eocd.readUInt32LE(12);
  const numEntries = eocd.readUInt16LE(8);
  const cd = buf.subarray(cdOffset, cdOffset + cdSize);
  const entries = new Map();
  let p = 0;
  for (let i = 0; i < numEntries; i++) {
    if (cd.readUInt32LE(p) !== ZIP_CENTRAL) throw new Error("bad central directory signature");
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const localOffset = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    entries.set(name, { localOffset, crc: cd.readUInt32LE(p + 16), compSize: cd.readUInt32LE(p + 20), uncompSize: cd.readUInt32LE(p + 24) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  // Entries live under a single top-level folder (e.g. winter-engine-source-0.4.0/).
  // Manifest paths are relative to the export root, so strip that folder when matching.
  const names = [...entries.keys()];
  const topFolder = names.length ? names[0].split("/")[0] : "";
  const prefixed = names.every((n) => n.startsWith(topFolder + "/"));
  const entryFor = (path) => (prefixed ? entries.get(topFolder + "/" + path) : entries.get(path));
  for (const f of manifestDoc.files) {
    const e = entryFor(f.path);
    if (!e) throw new Error(`ZIP is missing ${f.path}`);
    const lhOff = e.localOffset;
    if (buf.readUInt32LE(lhOff) !== ZIP_LOCAL) throw new Error(`bad local header for ${f.path}`);
    const nameLen = buf.readUInt16LE(lhOff + 26);
    const extraLen = buf.readUInt16LE(lhOff + 28);
    const dataStart = lhOff + 30 + nameLen + extraLen;
    const inflated = inflateRawSync(buf.subarray(dataStart, dataStart + e.compSize));
    const hash = createHash("sha256").update(inflated).digest("hex");
    if (hash !== f.sha256) throw new Error(`checksum mismatch: ${f.path}`);
    if (inflated.length !== f.size) throw new Error(`size mismatch: ${f.path}`);
  }
  return true;
}

function findEocd(buf) {
  const start = Math.max(0, buf.length - 65573);
  for (let i = buf.length - 22; i >= start; i--) {
    if (buf.readUInt32LE(i) === ZIP_END) return buf.subarray(i, i + 22);
  }
  throw new Error("ZIP end-of-central-directory not found");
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
  writeZip(stageRoot, zipPath);
  verifyZip(zipPath, manifestDoc);
  rmSync(stage, { recursive: true, force: true });
  return { zipPath, manifest: manifestDoc, skipped };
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
