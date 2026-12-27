#!/usr/bin/env node
// Exports one example page as a standalone static game folder that runs from any static server.
// usage: node scripts/export-game.mjs <example-name> <out-dir>
// The folder holds index.html (paths rewritten to be relative to the folder), dist/ (the compiled
// engine), every directory the page references (assets, import-mapped packages), and GAME_MANIFEST.json
// with the SHA-256 of every exported file. Missing references fail the export.
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [, , name = "ual-character", outArg] = process.argv;
if (!outArg) { console.error("usage: node scripts/export-game.mjs <example-name> <out-dir>"); process.exit(2); }
const srcDir = join(root, "examples", name);
const indexPath = join(srcDir, "index.html");
if (!existsSync(indexPath)) { console.error(`no example page at examples/${name}/index.html`); process.exit(2); }
const out = resolve(outArg);

let html = readFileSync(indexPath, "utf8");
const refs = new Set([...html.matchAll(/\.\.\/\.\.\/([A-Za-z0-9_.\-\/]+)/g)].map(m => m[1]));
if (!refs.size) { console.error("the page references no project files; nothing to export"); process.exit(1); }

// Every reference must exist before anything is written.
const missing = [...refs].filter(r => !existsSync(join(root, r)));
if (missing.length) { console.error(`missing files referenced by the page:\n  ${missing.join("\n  ")}`); process.exit(1); }

// Directories to copy: dist/ as a whole, and the directory of every other reference (it holds wasm, textures, etc.).
const dirs = new Set();
for (const r of refs) {
  if (r === "dist" || r.startsWith("dist/")) dirs.add("dist");
  else dirs.add(statSync(join(root, r)).isDirectory() ? r : dirname(r));
}

mkdirSync(out, { recursive: true });
for (const d of dirs) {
  const from = join(root, d), to = join(out, d);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
}
// The page itself: paths become relative to the exported folder.
html = html.replace(/\.\.\/\.\.\//g, "./");
writeFileSync(join(out, "index.html"), html);

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) files.push(...walk(p)); else files.push(p);
  }
  return files;
}
const files = walk(out).filter(f => !f.endsWith("GAME_MANIFEST.json")).sort();
const manifest = {
  example: name,
  generatedBy: "scripts/export-game.mjs",
  files: files.map(f => {
    const buf = readFileSync(f);
    return { path: relative(out, f).split(sep).join("/"), bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") };
  }),
};
writeFileSync(join(out, "GAME_MANIFEST.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`exported examples/${name} to ${out}: ${manifest.files.length} files`);
