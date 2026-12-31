// Standalone game export: a self-contained folder with the scene, every referenced asset, the
// compiled engine files the player imports (found by following the import graph), the physics
// runtime and a player page. The folder runs from any static web server, without the editor.
// The source project is not changed. Every exported file is listed with its SHA-256 in
// export-manifest.json, and the folder is verified before export returns. refreshExport updates
// an existing export's copies of the project files from those recorded hashes.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const project = require("./project.cjs");
const environment = require("./environment.cjs");

const REQUIRED_ENGINE_FILES = [
  "render/renderer.js",
  "render/camera.js",
  "render/gl.js",
  "render/gltf.js",
  "render/ktx2.js", // KTX2/BasisLZ textures: nothing else in the closure imports it, so without
                    // this entry the module never ships and exported games cannot decode KTX2.
  "render/model.js",
  "render/math.js",
  "physics/world3d.js",
  "game/runtime/play-session.js",
  "core/world-memory-manager.js",
  "core/origin-rebasing.js",
];
// Jolt is a bare import (`jolt-physics`). The player page maps it with an import map to this file,
// and every file in the folder is copied, because the WASM build loads a sibling .wasm file.
const JOLT_DIR = "vendor/jolt";
const JOLT_ENTRY = `${JOLT_DIR}/jolt-physics.js`;
const IMPORT_MAP = { "jolt-physics": `./engine/${JOLT_ENTRY}` };
// icon.png is linked by the player page (<link rel="icon">), so it ships with the page. It is binary and copied as bytes.
const PLAYER_FILES = ["index.html", "player.js", "controls.js", "runtime.js", "terrain.js", "gameplay-state.js", "icon.png"];
const isBinaryPlayerFile = (f) => f.endsWith(".png");
const MANIFEST_FILE = "export-manifest.json";
const BARE_IMPORTS_OK = new Set(Object.keys(IMPORT_MAP));
// The WASM runtimes the player loads at runtime: Ozz for skinned animation (player.js creates it on
// every start), Recast for scenes with baked navmesh entities, and the Basis Universal transcoder
// (JS glue + WASM) that loadKtx2Bytes needs to decode KTX2/BasisLZ textures. None is referenced by
// a scene asset (unlike .ozz skeleton/clip files), so they ship explicitly. npm run desktop:ui
// copies them from assets/wasm into the compiled engine's wasm/ folder; a compiled engine without
// them would produce an export that fails at startup, so their absence stops the export instead.
// Entries are relative to the engine's wasm/ folder, so subfolders (basis/) work as-is.
const ENGINE_WASM = ["ozz.wasm", "recast.wasm", "basis/basis_transcoder.js", "basis/basis_transcoder.wasm"];

// Every project-relative path a scene points at.
function referencedAssets(scene) {
  const refs = new Set();
  for (const e of scene.entities) {
    if (e.mesh) refs.add(e.mesh);
    if (e.texture) refs.add(e.texture);
    if (e.audio) refs.add(e.audio.asset);
    if (e.animation) {
      refs.add(e.animation.skeleton);
      refs.add(e.animation.clip);
    }
  }
  return [...refs].sort();
}

// Manifest keys always use "/", whatever the platform's separator is.
function toKey(p) {
  return p.split(path.sep).join("/");
}

// Writes each exported file exactly once, from the bytes in memory, and remembers those bytes. The
// manifest is then built from the same bytes that were written, not from a second read of the disk.
// Writing a path twice with different bytes is a bug in the exporter, so it throws.
function makeWriter(target) {
  const written = new Map();
  return {
    written,
    write(key, data) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
      const prior = written.get(key);
      if (prior) {
        if (!prior.equals(buf)) throw new Error(`internal: ${key} was written twice with different contents`);
        return key;
      }
      const to = path.join(target, ...key.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, buf);
      written.set(key, buf);
      return key;
    },
    copy(srcRoot, rel) {
      const from = project.resolveInProject(srcRoot, rel);
      if (!fs.lstatSync(from).isFile()) throw new Error(`${rel} is not a file`);
      return this.write(toKey(rel), fs.readFileSync(from));
    },
  };
}

// Module specifiers in a module: static `import ... from "x"`, `export ... from "x"`, side-effect
// `import "x"`, and dynamic `import("x")`. Only statements that start a line count, so a library that
// has the word "import" inside a string literal (gl-matrix does) is not mistaken for an import.
function importSpecifiers(text) {
  const out = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)) out.push(m[1]);
  for (const m of text.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) out.push(m[1]);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]);
  return out;
}

// Node built-ins cannot load in a browser. The editor build drops them too (scripts/build-desktop-ui.mjs).
// Dynamic `import("node:...")` (Jolt does this on its Node-only branch) becomes a rejected promise, so a
// browser that never takes that branch never reaches it, and a verifier does not see a Node import.
function stripNodeImports(text) {
  return text
    .replace(/^import\s+[^;\n]*?from\s+["']node:[^"']+["'];?[ \t]*\r?\n/gm, "")
    .replace(/\bimport\(\s*["']node:[^"']+["']\s*\)/g, 'Promise.reject(new Error("node-only module"))');
}

// Collects every engine file reachable from `entries` through relative imports. Returns the text of
// each file (Node imports removed) and any problems. Nothing is written here.
function engineClosure(engineDir, entries) {
  const files = new Map();
  const problems = [];
  const queue = [...entries];
  while (queue.length) {
    const rel = queue.shift();
    if (files.has(rel)) continue;
    const abs = path.join(engineDir, ...rel.split("/"));
    if (!fs.existsSync(abs)) {
      problems.push(`engine file ${rel} is missing from ${engineDir}. Run npm run desktop:ui first.`);
      continue;
    }
    const text = stripNodeImports(fs.readFileSync(abs, "utf8"));
    files.set(rel, text);
    for (const spec of importSpecifiers(text)) {
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
        if (target.startsWith("../")) problems.push(`${rel} imports ${spec}, which leaves the engine folder`);
        else queue.push(target);
      } else if (!BARE_IMPORTS_OK.has(spec) && !spec.startsWith("node:")) {
        problems.push(`${rel} imports "${spec}", which the export cannot resolve`);
      }
    }
  }
  return { files, problems };
}

function listFiles(dir) {
  const out = [];
  const walk = (d, prefix) => {
    for (const name of fs.readdirSync(d)) {
      const abs = path.join(d, name);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (st.isDirectory()) walk(abs, rel);
      else if (st.isFile()) out.push(rel);
    }
  };
  walk(dir, "");
  return out.sort();
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// Adds the import map to the player page, so the bare jolt-physics import resolves in a browser.
function playerHtml(html) {
  const map = `<script type="importmap">${JSON.stringify({ imports: IMPORT_MAP })}</script>`;
  if (/<script\s+type="importmap"/.test(html)) throw new Error("player page already has an import map");
  return html.replace(/<script\s+type="module"/, `${map}\n  <script type="module"`);
}

// Checks an exported folder: every listed file matches its hash, nothing unlisted is present, the
// scene parses and its assets exist, and every import in the engine and player resolves inside it.
function verifyExport(dir) {
  const problems = [];
  const manifestPath = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) return { ok: false, problems: [`${MANIFEST_FILE} is missing`], files: 0 };
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (e) {
    return { ok: false, problems: [`${MANIFEST_FILE} is not valid JSON: ${e.message}`], files: 0 };
  }
  const listed = new Set(manifest.files.map((f) => f.path));
  for (const f of manifest.files) {
    const abs = path.join(dir, ...f.path.split("/"));
    if (!fs.existsSync(abs)) {
      problems.push(`${f.path} is listed in the manifest but missing`);
      continue;
    }
    const buf = fs.readFileSync(abs);
    const actual = sha256(buf);
    if (actual !== f.sha256) {
      problems.push(`${f.path} does not match its checksum (manifest ${f.sha256.slice(0, 12)}…, file ${actual.slice(0, 12)}…, ${buf.length} bytes, manifest says ${f.bytes ?? "?"})`);
    }
  }
  for (const rel of listFiles(dir)) {
    if (rel !== MANIFEST_FILE && !listed.has(rel)) problems.push(`${rel} is in the folder but not in the manifest`);
  }

  const gamePath = path.join(dir, "game.json");
  let game = null;
  try {
    game = JSON.parse(fs.readFileSync(gamePath, "utf8"));
  } catch {
    problems.push("game.json is missing or not valid JSON");
  }
  if (game && game.defaultScene) {
    try {
      const scene = project.parseScene(fs.readFileSync(path.join(dir, ...game.defaultScene.split("/")), "utf8"));
      for (const rel of project.missingAssets(dir, scene)) problems.push(`scene asset ${rel} is missing`);
    } catch (e) {
      problems.push(`scene ${game.defaultScene} is invalid: ${e.message}`);
    }
  }

  // Import graph: every relative import of every JS file must exist in the folder.
  const indexPath = path.join(dir, "index.html");
  const html = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : "";
  if (!html.includes('type="importmap"') || !html.includes(IMPORT_MAP["jolt-physics"])) {
    problems.push("index.html does not map jolt-physics to the bundled Jolt build");
  }
  for (const rel of listFiles(dir)) {
    if (!rel.endsWith(".js")) continue;
    const text = fs.readFileSync(path.join(dir, ...rel.split("/")), "utf8");
    const base = rel.split("/").slice(0, -1).join("/");
    for (const spec of importSpecifiers(text)) {
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const target = path.posix.normalize(path.posix.join(base, spec));
        if (!fs.existsSync(path.join(dir, ...target.split("/")))) problems.push(`${rel} imports ${spec}, which is not in the export`);
      } else if (!BARE_IMPORTS_OK.has(spec)) {
        problems.push(`${rel} imports "${spec}", which the export cannot resolve`);
      }
    }
  }
  return { ok: problems.length === 0, problems, files: manifest.files.length };
}

// Builds the game into dest. Throws with a list of problems if the project cannot be exported.
function exportGame({ projectRoot, dest, engineDir, playerDir }) {
  const manifest = project.openProject(projectRoot);
  const scenePath = manifest.defaultScene;
  const scene = project.loadScene(projectRoot, scenePath);
  const missing = project.missingAssets(projectRoot, scene);
  if (missing.length) throw new Error(`cannot export, these assets are missing: ${missing.join(", ")}`);
  for (const f of PLAYER_FILES) {
    if (!fs.existsSync(path.join(playerDir, f))) throw new Error(`player file ${f} is missing from ${playerDir}`);
  }
  const joltDir = path.join(engineDir, ...JOLT_DIR.split("/"));
  if (!fs.existsSync(path.join(joltDir, "jolt-physics.js"))) {
    throw new Error(`engine file ${JOLT_ENTRY} is missing from ${engineDir}. Run npm run desktop:ui first.`);
  }
  const wasmDir = path.join(engineDir, "wasm");
  const missingWasm = ENGINE_WASM.filter((name) => !fs.existsSync(path.join(wasmDir, name)));
  if (missingWasm.length) {
    throw new Error(`engine wasm ${missingWasm.join(", ")} missing from ${engineDir}. Run npm run desktop:ui first.`);
  }

  // Everything is checked before the destination is touched, so a failed export leaves nothing behind.
  // The engine files the player imports are followed too, so a new import in the player cannot be left out.
  const playerEngine = importSpecifiers(fs.readFileSync(path.join(playerDir, "player.js"), "utf8"))
    .filter((spec) => spec.startsWith("./engine/"))
    .map((spec) => spec.slice("./engine/".length));
  const closure = engineClosure(engineDir, [...REQUIRED_ENGINE_FILES, ...playerEngine, JOLT_ENTRY]);
  if (closure.problems.length) throw new Error(closure.problems.join("\n"));
  // The player page is prepared now, so a page that cannot be used stops the export before any write.
  const pagePlayer = {};
  for (const f of PLAYER_FILES) {
    const raw = fs.readFileSync(path.join(playerDir, f));
    if (isBinaryPlayerFile(f)) { pagePlayer[f] = raw; continue; }
    const text = raw.toString("utf8");
    pagePlayer[f] = f === "index.html" ? playerHtml(text) : text;
  }
  const target = path.resolve(dest);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error("the export folder is not empty");
  fs.mkdirSync(target, { recursive: true });
  const out = makeWriter(target);

  out.copy(projectRoot, scenePath);
  for (const rel of referencedAssets(scene)) out.copy(projectRoot, rel);
  for (const [rel, text] of closure.files) out.write(`engine/${rel}`, text);
  // Jolt's JavaScript files are written with Node-only imports removed; the WASM files are copied as they are.
  // The entry file is already written by the closure above, with the same bytes, so the writer skips it.
  for (const name of fs.readdirSync(joltDir)) {
    const from = path.join(joltDir, name);
    if (!fs.lstatSync(from).isFile()) continue;
    const key = `engine/${JOLT_DIR}/${name}`;
    const bytes = name.endsWith(".js") ? stripNodeImports(fs.readFileSync(from, "utf8")) : fs.readFileSync(from);
    out.write(key, bytes);
  }
  // The WASM runtimes the player fetches from engine/assets/wasm/ at startup (see ENGINE_WASM).
  for (const name of ENGINE_WASM) out.write(`engine/assets/wasm/${name}`, fs.readFileSync(path.join(wasmDir, name)));
  for (const f of PLAYER_FILES) out.write(f, pagePlayer[f]);
  // The scene's visual settings are checked here, so a bad value stops the export rather than the player.
  const env = environment.normalizeEnvironment(scene.environment ?? {});
  const meta = { name: manifest.name, formatVersion: 2, defaultScene: scenePath, environment: env, exportedAt: new Date().toISOString() };
  out.write("game.json", JSON.stringify(meta, null, 2));

  const sorted = [...out.written.keys()].sort();
  const manifestEntries = sorted.map((p) => {
    const buf = out.written.get(p);
    return { path: p, bytes: buf.length, sha256: sha256(buf) };
  });
  fs.writeFileSync(path.join(target, MANIFEST_FILE), JSON.stringify({ formatVersion: 1, files: manifestEntries }, null, 2));

  const check = verifyExport(target);
  if (!check.ok) {
    fs.rmSync(target, { recursive: true, force: true });
    throw new Error(`export failed verification:\n${check.problems.join("\n")}`);
  }
  return { dest: target, files: [...sorted, MANIFEST_FILE].sort(), assets: referencedAssets(scene).length, verified: check.files };
}

// Refreshes an already-exported game's copies of the files that came out of the project (assets
// and scenes). The export's own manifest already records the sha256 of every file it wrote, so a
// refresh compares those hashes with the project's current bytes and copies only what differs.
// Nothing is written when nothing changed, and a source file that is gone from the project is
// reported without deleting the copy the exported game is running from.
function refreshExport({ projectRoot, dest }) {
  project.openProject(projectRoot); // a clear "not a WINTER project" instead of per-file ENOENTs
  const target = path.resolve(dest);
  const manifestPath = path.join(target, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) throw new Error(`${dest} is not an exported game: ${MANIFEST_FILE} was not found`);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (e) {
    throw new Error(`${MANIFEST_FILE} is not valid JSON: ${e.message}`);
  }
  if (!manifest || !Array.isArray(manifest.files)) throw new Error(`${MANIFEST_FILE} has no file list`);

  const copied = [];
  const missing = [];
  for (const entry of manifest.files) {
    // Only assets and scenes come from the project; engine and player files come from their own
    // sources and are left alone by a refresh.
    if (!/^(assets|scenes)\//.test(entry.path)) continue;
    const from = path.join(projectRoot, ...entry.path.split("/"));
    let buf;
    try {
      buf = fs.readFileSync(from);
    } catch {
      missing.push(entry.path);
      continue;
    }
    const hash = sha256(buf);
    if (hash === entry.sha256 && buf.length === (entry.bytes ?? buf.length)) continue; // unchanged
    const to = path.join(target, ...entry.path.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, buf);
    entry.sha256 = hash;
    entry.bytes = buf.length;
    copied.push(entry.path);
  }

  if (copied.length === 0) return { dest: target, changed: false, copied: [], missing, verified: true, problems: [] };

  manifest.files.sort((a, b) => a.path.localeCompare(b.path));
  fs.writeFileSync(manifestPath, JSON.stringify({ formatVersion: manifest.formatVersion ?? 1, files: manifest.files }, null, 2));
  const check = verifyExport(target);
  // The refresh never deletes an export: a problem is reported so the caller can decide.
  return { dest: target, changed: true, copied: copied.sort(), missing, verified: check.ok, problems: check.problems };
}

// Lists every local file a page imports (./engine/... paths), so tests can confirm nothing is missing.
function importsOf(file) {
  const text = fs.readFileSync(file, "utf8");
  const out = [];
  for (const m of text.matchAll(/from\s+["'](\.\/[^"']+)["']/g)) out.push(m[1]);
  return out;
}

module.exports = {
  exportGame,
  refreshExport,
  verifyExport,
  referencedAssets,
  importsOf,
  engineClosure,
  REQUIRED_ENGINE_FILES,
  IMPORT_MAP,
  MANIFEST_FILE,
};
