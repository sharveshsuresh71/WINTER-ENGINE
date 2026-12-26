// Copies the Babylon.js 9.40.0 UMD bundles used by the WINTER desktop editors into desktop/ui/vendor/babylon.
// Run after `npm install`. The editors load these as browser globals (window.BABYLON, ...), so they must be UMD builds.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const out = join(root, "desktop/ui/vendor/babylon");
const files = [
  ["babylonjs/babylon.js", "babylon.js"],
  ["babylonjs-gui/babylon.gui.js", "babylon.gui.js"],
  ["babylonjs-materials/babylonjs.materials.js", "babylonjs.materials.js"],
  ["babylonjs-serializers/babylonjs.serializers.js", "babylonjs.serializers.js"],
  ["babylonjs-node-editor/babylon.nodeEditor.js", "babylon.nodeEditor.js"],
  ["babylonjs-gui-editor/babylon.guiEditor.js", "babylon.guiEditor.js"],
  ["babylonjs-node-geometry-editor/babylon.nodeGeometryEditor.js", "babylon.nodeGeometryEditor.js"],
  ["babylonjs-node-render-graph-editor/babylon.nodeRenderGraphEditor.js", "babylon.nodeRenderGraphEditor.js"],
  ["@babylonjs/node-particle-editor/dist/babylon.nodeParticleEditor.js", "babylon.nodeParticleEditor.js"],
];
mkdirSync(out, { recursive: true });
let missing = 0;
for (const [src, dst] of files) {
  const from = join(nm, src);
  if (!existsSync(from)) { console.error(`missing: ${src} (run npm install)`); missing++; continue; }
  copyFileSync(from, join(out, dst));
  console.log(`copied ${dst}`);
}
if (missing) process.exit(1);
