// Builds what the Windows desktop editor needs in desktop/ui: the compiled engine (dist/) and the
// Babylon editor bundles. dist/ is gitignored, so a fresh clone only carries the previously
// committed subset of it: a single marker file cannot tell "fully built" from "stale and partial".
// That gap made clean checkouts fail with "engine file render/ktx2.js is missing from
// desktop/ui/engine" — the check below rebuilds whenever any engine entry the editor/export
// requires is missing, or any src/*.ts is newer than the last build. The required list is read
// from the exporter itself so the two can never drift apart.
// profiler.js is copied from dist/ with its node-only import removed, because browsers cannot load it.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, cpSync, copyFileSync, statSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const ui = join(root, "desktop/ui");

const require = createRequire(import.meta.url);
const { REQUIRED_ENGINE_FILES } = require(join(root, "desktop-electron", "backend", "export-game.cjs"));
const REQUIRED_DIST_ENTRIES = ["engine/profiler.js", ...REQUIRED_ENGINE_FILES];

function distNeedsBuild() {
  for (const entry of REQUIRED_DIST_ENTRIES) {
    if (!existsSync(join(dist, entry))) return true;
  }
  const buildTime = statSync(join(dist, "engine/profiler.js")).mtimeMs;
  const stack = [join(root, "src")];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.name.endsWith(".ts") && statSync(p).mtimeMs > buildTime) return true;
    }
  }
  return false;
}

if (distNeedsBuild()) {
  const build = spawnSync("npm", ["run", "build:winter"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const sync = spawnSync(process.execPath, [join(root, "scripts/sync-editor-vendor.mjs")], { stdio: "inherit" });
if (sync.status !== 0) process.exit(sync.status ?? 1);

mkdirSync(join(ui, "engine"), { recursive: true });
// The editor imports ./engine/render, ./engine/physics, ./engine/game, ./engine/vendor and ./engine/wasm,
// which are the same folders as dist/. Copy the whole compiled engine so every import resolves.
cpSync(dist, join(ui, "engine"), { recursive: true, force: true });
const profiler = readFileSync(join(dist, "engine/profiler.js"), "utf8")
  .replace(/^import \{ performance \} from "node:perf_hooks";\r?\n/m, "");
writeFileSync(join(ui, "engine/profiler.js"), profiler);
// The Jolt WASM build (bare import "jolt-physics") is copied next to the engine. The standalone
// game export maps the import to this folder, so it needs every file of the package's dist/.
const joltDist = join(root, "node_modules/jolt-physics/dist");
if (!existsSync(join(joltDist, "jolt-physics.js"))) {
  console.error("jolt-physics is not installed. From the main folder run: npm ci");
  process.exit(1);
}
cpSync(joltDist, join(ui, "engine/vendor/jolt"), { recursive: true, force: true });
// The Ozz and Recast runtimes (app.js loads ./engine/wasm/ozz.wasm; Play loads the navmesh WASM
// from ./engine/wasm/recast.wasm, and the game export ships both under engine/assets/wasm) plus the
// Basis Universal transcoder folder (render/ktx2.ts loads ../wasm/basis/basis_transcoder.js|.wasm to
// decode KTX2/BasisLZ textures). They are built/vendored into assets/wasm, not dist/, so copy them
// explicitly. Without them the editor's Play mode fails to create the animation runtime, scenes with
// baked navmesh entities cannot start, and KTX2 textures cannot be decoded.
for (const name of ["ozz.wasm", "recast.wasm"]) {
  const from = join(root, "assets/wasm", name);
  if (!existsSync(from)) {
    console.error(`assets/wasm/${name} is missing. It is required by the editor's runtime (${name === "ozz.wasm" ? "Ozz animation" : "Recast navigation"}).`);
    process.exit(1);
  }
  mkdirSync(join(ui, "engine/wasm"), { recursive: true });
  copyFileSync(from, join(ui, "engine/wasm", name));
}
for (const name of ["basis_transcoder.js", "basis_transcoder.wasm", "LICENSE-basis.txt"]) {
  const from = join(root, "assets/wasm/basis", name);
  if (!existsSync(from)) {
    console.error(`assets/wasm/basis/${name} is missing. It is required to decode KTX2 BasisLZ textures (Basis Universal transcoder).`);
    process.exit(1);
  }
  mkdirSync(join(ui, "engine/wasm/basis"), { recursive: true });
  copyFileSync(from, join(ui, "engine/wasm/basis", name));
}
console.log("desktop/ui is ready: compiled engine copied from dist/");
