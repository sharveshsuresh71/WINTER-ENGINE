#!/usr/bin/env node
/**
 * Verify a Windows game export's structural integrity.
 * Usage: node scripts/verify-windows-export.mjs <export-directory> [--require-exe]
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const root = path.resolve(process.argv[2] || "");
const requireExe = process.argv.includes("--require-exe");
const failures = [];
const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
}
if (!process.argv[2]) {
  console.error("usage: node scripts/verify-windows-export.mjs <export-directory> [--require-exe]");
  process.exit(2);
}
check("export directory exists", fs.existsSync(root) && fs.statSync(root).isDirectory(), root);
const manifestPath = path.join(root, "GAME_MANIFEST.json");
check("manifest exists", fs.existsSync(manifestPath));
let manifest;
if (fs.existsSync(manifestPath)) {
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); }
  catch (e) { failures.push(`manifest JSON invalid: ${e.message}`); }
}
check("manifest has file list", Array.isArray(manifest?.files) && manifest.files.length > 0);
if (Array.isArray(manifest?.files)) {
  for (const entry of manifest.files) {
    const file = path.resolve(root, entry.path);
    const inside = file.startsWith(root + path.sep);
    if (!inside || !fs.existsSync(file)) {
      check(`file ${entry.path}`, false, "missing or path escapes export");
      continue;
    }
    const bytes = fs.readFileSync(file);
    const hash = crypto.createHash("sha256").update(bytes).digest("hex");
    check(`hash ${entry.path}`, hash === entry.sha256 && bytes.length === entry.bytes,
      hash === entry.sha256 ? "" : "size or SHA-256 mismatch");
  }
}
check("HTML entry point exists", fs.existsSync(path.join(root, "index.html")));
const executables = [];
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full);
    else if (item.name.toLowerCase().endsWith(".exe")) executables.push(full);
  }
}
if (fs.existsSync(root)) walk(root);
check("Windows executable present", !requireExe || executables.length > 0,
  requireExe ? `${executables.length} .exe file(s)` : "not required for static web exports");
const report = { schemaVersion: 1, platform: "windows", exportDirectory: root, passed: failures.length === 0, checks, executables };
fs.writeFileSync(path.join(root, "WINDOWS_ACCEPTANCE_REPORT.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`${checks.filter(c => c.ok).length}/${checks.length} checks passed`);
if (failures.length) { console.error(failures.join("\n")); process.exit(1); }
