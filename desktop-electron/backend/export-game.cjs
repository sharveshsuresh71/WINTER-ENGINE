// Standalone game export: a self-contained folder with the scene, every referenced asset, the
// compiled render code and a player page. The folder runs from any static web server, without the
// editor. Only the parts that are needed are copied; the source project is not changed.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");

const REQUIRED_ENGINE_FILES = [
  "render/renderer.js",
  "render/camera.js",
  "render/gl.js",
  "render/gltf.js",
  "render/model.js",
  "render/math.js",
];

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

function copyFile(srcRoot, rel, destRoot) {
  const from = project.resolveInProject(srcRoot, rel);
  if (!fs.lstatSync(from).isFile()) throw new Error(`${rel} is not a file`);
  const to = path.join(destRoot, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  return rel.split(path.sep).join("/");
}

function copyTree(srcDir, destDir, rels) {
  const copied = [];
  const walk = (dir, prefix) => {
    for (const name of fs.readdirSync(dir)) {
      const abs = path.join(dir, name);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (st.isDirectory()) walk(abs, rel);
      else if (st.isFile() && name.endsWith(".js")) {
        const to = path.join(destDir, rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(abs, to);
        copied.push(rel);
      }
    }
  };
  for (const r of rels) walk(path.join(srcDir, r), r);
  return copied;
}

// Builds the game into dest. Throws with a list of problems if the project cannot be exported.
function exportGame({ projectRoot, dest, engineDir, playerDir }) {
  const manifest = project.openProject(projectRoot);
  const scenePath = manifest.defaultScene;
  const scene = project.loadScene(projectRoot, scenePath);
  const missing = project.missingAssets(projectRoot, scene);
  if (missing.length) throw new Error(`cannot export, these assets are missing: ${missing.join(", ")}`);
  for (const f of REQUIRED_ENGINE_FILES) {
    if (!fs.existsSync(path.join(engineDir, f))) throw new Error(`engine file ${f} is missing from ${engineDir}. Run npm run desktop:ui first.`);
  }
  for (const f of ["index.html", "player.js"]) {
    if (!fs.existsSync(path.join(playerDir, f))) throw new Error(`player file ${f} is missing from ${playerDir}`);
  }

  const target = path.resolve(dest);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error("the export folder is not empty");
  fs.mkdirSync(target, { recursive: true });

  const files = [];
  files.push(copyFile(projectRoot, scenePath, target));
  for (const rel of referencedAssets(scene)) files.push(copyFile(projectRoot, rel, target));
  files.push(...copyTree(engineDir, path.join(target, "engine"), ["render", "vendor"]).map((r) => `engine/${r}`));
  for (const f of ["index.html", "player.js"]) {
    fs.copyFileSync(path.join(playerDir, f), path.join(target, f));
    files.push(f);
  }
  const meta = { name: manifest.name, formatVersion: 1, defaultScene: scenePath, exportedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(target, "game.json"), JSON.stringify(meta, null, 2));
  files.push("game.json");
  return { dest: target, files: files.sort(), assets: referencedAssets(scene).length };
}

// Lists every local file a page imports (./engine/... paths), so tests can confirm nothing is missing.
function importsOf(file) {
  const text = fs.readFileSync(file, "utf8");
  const out = [];
  for (const m of text.matchAll(/from\s+["'](\.\/[^"']+)["']/g)) out.push(m[1]);
  return out;
}

module.exports = { exportGame, referencedAssets, importsOf, REQUIRED_ENGINE_FILES };
