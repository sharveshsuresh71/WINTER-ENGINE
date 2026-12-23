// Bundled plugin sources. Every new WINTER ENGINE project gets these by default, copied
// into plugins/ with a record in winter.json. They are source files only: the
// runtime does not load them yet. Each one needs a port or a binding first.
import { cp, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

// This file compiles to dist/cli/, so the package root is two levels up.
const here = dirname(fileURLToPath(import.meta.url));
export const VENDOR = resolve(here, "..", "..", "vendor");

export interface BundledPlugin {
  id: string;
  name: string;
  src: string;
  license: string;
  source: string;
  status: string;
}

// license: from the upstream archive. "see ..." = a license file exists in the source.
export const BUNDLED_PLUGINS: BundledPlugin[] = [
  { id: "godot-ocean-waves", name: "Ocean Waves (FFT ocean)", src: "reference/godot-ocean-waves", license: "see LICENSE", source: "Godot 4 / GDScript + GLSL compute", status: "ported: src/render/ocean.ts (Gerstner model)" },
  { id: "phantom-camera", name: "Phantom Camera", src: "reference/phantom-camera", license: "see LICENSE", source: "Godot 4 / GDScript", status: "ported to src/game/phantom-camera; bound to renderer camera via applyPhantomCamera" },
  { id: "sunshine-clouds-2", name: "SunshineClouds2", src: "reference/sunshine-clouds-2", license: "MIT per Godot Asset Library listing (github.com/Bonkahe/SunshineClouds2); no LICENSE file in the archive, confirm with author", source: "Godot 4 / GDScript + GLSL compute", status: "ported: src/render/clouds.ts (raymarched slab)" },
  { id: "recast-navigation", name: "Recast Navigation", src: "native/recastnavigation", license: "see License.txt", source: "C++", status: "triangle navmesh baker ported (src/game/recast-navigation); not a voxel Recast build" },
];

export interface InstalledPlugin {
  id: string;
  name: string;
  path: string;
  source: string;
  license: string;
  status: string;
}

export async function installBundledPlugins(root: string): Promise<InstalledPlugin[]> {
  const installed: InstalledPlugin[] = [];
  for (const p of BUNDLED_PLUGINS) {
    const from = join(VENDOR, p.src);
    if (!existsSync(from)) throw new Error(`Bundled plugin missing: ${from}`);
    const dest = join(root, "plugins", p.src);
    await rm(dest, { recursive: true, force: true });
    await cp(from, dest, { recursive: true });
    installed.push({ id: p.id, name: p.name, path: `plugins/${p.src}`, source: p.source, license: p.license, status: p.status });
  }
  return installed;
}
