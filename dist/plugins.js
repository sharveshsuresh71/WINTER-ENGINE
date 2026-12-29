// Bundled plugin sources. Every new Winter project gets these by default, copied
// into plugins/ with a record in winter.json. They are source files only: the
// Winter runtime does not load them yet. Each one needs a port or a binding first.
import { cp, writeFile, readFile, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
const here = dirname(fileURLToPath(import.meta.url));
export const VENDOR = resolve(here, "..", "vendor");
// status: what Winter can do with it today.
// license: from the upstream archive. null = no license file in the source, confirm before redistributing.
export const BUNDLED_PLUGINS = [
    { id: "godot-ocean-waves", name: "Ocean Waves (FFT ocean)", src: "reference/godot-ocean-waves", license: "see LICENSE", source: "Godot 4 / GDScript + GLSL compute", status: "ported: src/render/ocean.ts (Gerstner model)" },
    { id: "phantom-camera", name: "Phantom Camera", src: "reference/phantom-camera", license: "see LICENSE", source: "Godot 4 / GDScript", status: "ported to src/game/phantom-camera; bound to renderer camera via applyPhantomCamera" },
    { id: "sunshine-clouds-2", name: "SunshineClouds2", src: "reference/sunshine-clouds-2", license: "MIT per Godot Asset Library listing (github.com/Bonkahe/SunshineClouds2); no LICENSE file in the archive, confirm with author", source: "Godot 4 / GDScript + GLSL compute", status: "ported: src/render/clouds.ts (raymarched slab)" },
    { id: "recast-navigation", name: "Recast Navigation", src: "native/recastnavigation", license: "see License.txt", source: "C++", status: "triangle navmesh baker ported (src/game/recast-navigation); not a voxel Recast build" },
];
export async function installBundledPlugins(root) {
    const installed = [];
    for (const p of BUNDLED_PLUGINS) {
        const from = join(VENDOR, p.src);
        if (!existsSync(from))
            throw new Error(`Bundled plugin missing: ${from}`);
        const dest = join(root, "plugins", p.src);
        await rm(dest, { recursive: true, force: true });
        await cp(from, dest, { recursive: true });
        installed.push({ id: p.id, name: p.name, path: `plugins/${p.src}`, source: p.source, license: p.license, status: p.status });
    }
    return installed;
}
