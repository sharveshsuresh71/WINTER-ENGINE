// Converts a rigged glTF/GLB character into Ozz assets with the repo's gltf2ozz tool:
//   <out>/skeleton.ozz  and  <out>/<clip>.ozz for each animation clip.
// Usage: node scripts/build-character-assets.mjs assets/characters/CesiumMan/CesiumMan.glb assets/characters/CesiumMan
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [glbArg, outArg] = process.argv.slice(2);
if (!glbArg || !outArg) throw new Error("usage: build-character-assets.mjs <input.glb> <outdir>");
const glb = resolve(glbArg), out = resolve(outArg);
const tool = join(root, "tools/bin/gltf2ozz");
if (!existsSync(tool)) throw new Error(`gltf2ozz not found at ${tool}; run scripts/build-ozz.sh`);
mkdirSync(out, { recursive: true });

const config = {
  skeleton: { filename: "skeleton.ozz" },
  // optimize:false keeps every keyframe. Ozz's default keyframe optimizer is lossy (about 1e-2 pose
  // error on CesiumMan); with it off the remaining error is Ozz's runtime quantization (about 3e-4).
  animations: [{ clip: "*", filename: "clip_*.ozz", optimize: false }],
};
execFileSync(tool, [`--file=${glb}`, `--config=${JSON.stringify(config)}`, "--log_level=silent"], { stdio: "inherit" });

// gltf2ozz writes clip files next to the working directory; move them into the output folder.
for (const f of readdirSync(process.cwd())) {
  if (/^clip_.*\.ozz$/.test(f)) renameSync(join(process.cwd(), f), join(out, f));
}
if (!existsSync(join(out, "skeleton.ozz"))) {
  renameSync(join(process.cwd(), "skeleton.ozz"), join(out, "skeleton.ozz"));
}
console.log(`built Ozz assets for ${basename(glb)} in ${out}`);
