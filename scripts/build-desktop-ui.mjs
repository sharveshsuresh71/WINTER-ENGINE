// Builds the engine TypeScript and copies its render modules into desktop/ui/engine, so the
// editor runs the same renderer code that the engine tests cover.
import { execSync } from "node:child_process";
import { cpSync, rmSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
execSync("npm run build", { cwd: root, stdio: "inherit" });
const out = join(root, "desktop", "ui", "engine");
rmSync(out, { recursive: true, force: true });
// Only the modules the renderer imports: render/ and the vendored gl-matrix. CLI-only vendor code
// (zod) is left out on purpose.
for (const [dir, dest] of [["render", "render"], [join("vendor", "gl-matrix"), join("vendor", "gl-matrix")]]) {
  const src = join(root, "dist", dir);
  if (!existsSync(src)) throw new Error(`missing build output: ${src}`);
  cpSync(src, join(out, dest), { recursive: true });
}
console.log(`engine copied to ${out}`);

// Physics: the engine's 3D world wrapper plus Jolt's single-file WASM build (wasm-compat embeds the
// module). The wrapper imports the bare specifier "jolt-physics"; rewrite it to the local file.
const physOut = join(out, "physics");
mkdirSync(physOut, { recursive: true });
const wrapper = readFileSync(join(root, "dist", "physics", "world3d.js"), "utf8");
if (!wrapper.includes('from "jolt-physics"')) throw new Error("world3d.js import changed; update build script");
writeFileSync(join(physOut, "world3d.js"), wrapper.replace('from "jolt-physics"', 'from "./jolt-physics.js"'));
cpSync(join(root, "node_modules", "jolt-physics", "dist", "jolt-physics.wasm-compat.js"), join(physOut, "jolt-physics.js"));
console.log("physics copied");

// Editor undo/redo: the engine's CommandHistory (no imports, so it copies as-is).
const gameRuntime = join(out, "game", "runtime");
mkdirSync(gameRuntime, { recursive: true });
cpSync(join(root, "dist", "game", "runtime", "editor.js"), join(gameRuntime, "editor.js"));
// Audio playback: the engine's AudioEngine (Web Audio). It has no imports.
cpSync(join(root, "dist", "game", "runtime", "audio.js"), join(gameRuntime, "audio.js"));
// Play mode: the engine's PlaySession. Its only import is type-level, so the file copies as-is.
cpSync(join(root, "dist", "game", "runtime", "play-session.js"), join(gameRuntime, "play-session.js"));
// Profiler: play-session.js and enemy-3d.js import "../../engine/profiler.js" (relative to game/runtime
// and game/gameplay), so the file must sit at desktop/ui/engine/engine/profiler.js.
mkdirSync(join(out, "engine"), { recursive: true });
cpSync(join(root, "dist", "engine", "profiler.js"), join(out, "engine", "profiler.js"));
console.log("editor history copied");

// Ozz skinning for Play mode: the ozz runtime, animator, joint matching, playback and the Play
// character adapter. Joint matching imports runtime/animation.js, so that module is copied too.
cpSync(join(root, "dist", "game", "ozz"), join(gameRuntime, "..", "ozz"), { recursive: true });
cpSync(join(root, "dist", "game", "runtime", "animation.js"), join(gameRuntime, "animation.js"));
// The ozz WebAssembly module (built by scripts/build-ozz.sh), loaded by the editor at Play start.
const wasmOut = join(out, "wasm");
mkdirSync(wasmOut, { recursive: true });
cpSync(join(root, "assets", "wasm", "ozz.wasm"), join(wasmOut, "ozz.wasm"));
console.log("ozz runtime and wasm copied");
// Enemy AI for Play mode: the 3D enemy, its state machine and steering, combat (health, cone test)
// and the navmesh graph with A*. Only these files are copied; they import nothing outside them.
for (const [src, dest] of [
  ["game/gameplay/enemy-3d.js", "game/gameplay/enemy-3d.js"],
  ["game/gameplay/enemy-ai.js", "game/gameplay/enemy-ai.js"],
  ["game/gameplay/combat.js", "game/gameplay/combat.js"],
  ["game/gameplay/audio-cues.js", "game/gameplay/audio-cues.js"],
  ["game/ai/steering.js", "game/ai/steering.js"],
  ["game/recast-navigation/index.js", "game/recast-navigation/index.js"],
]) {
  mkdirSync(dirname(join(out, dest)), { recursive: true });
  cpSync(join(root, "dist", src), join(out, dest));
}
console.log("enemy AI, combat and navigation copied");
