#!/usr/bin/env node
// Builds a small real game from the engine build: a floor, a player character that falls onto it and a
// dynamic box. Exports it with the same exporter the app uses and verifies the folder.
// usage: node scripts/build-smoke-game.cjs <engineDir> <outDir>
//   engineDir: the built editor engine folder (desktop/ui/engine, prepared by `npm run desktop:ui`)
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const root = path.resolve(__dirname, "..");
const project = require(path.join(root, "desktop-electron/backend/project.cjs"));
const exporter = require(path.join(root, "desktop-electron/backend/export-game.cjs"));

const [, , engineArg, outArg] = process.argv;
if (!engineArg || !outArg) {
  console.error("usage: node scripts/build-smoke-game.cjs <engineDir> <outDir>");
  process.exit(2);
}
const engineDir = path.resolve(engineArg);
const out = path.resolve(outArg);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "winter-smoke-"));
const projectRoot = path.join(work, "SmokeGame");
project.createProject(projectRoot, "Smoke Game");
project.importAsset(projectRoot, path.join(root, "test/fixtures/two-tris.glb"));

const identity = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
const at = (y) => ({ position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
const scene = {
  formatVersion: 1,
  name: "Main",
  nextId: 4,
  environment: {
    light: { intensity: 1.2 },
    shadows: { enabled: true, quality: "medium" },
    postProcess: { bloom: 0.3, exposure: 1.1, tonemap: "aces" },
  },
  entities: [
    { id: 1, name: "Floor", parent: null, transform: { ...identity, scale: [10, 1, 10] }, mesh: "assets/two-tris.glb",
      body: { motion: "static", shape: "box", halfExtents: [5, 0.5, 5] } },
    { id: 2, name: "Player", parent: null, transform: at(4), mesh: "assets/two-tris.glb",
      character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 5 } },
    { id: 3, name: "Crate", parent: null, transform: { position: [1.5, 6, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, mesh: "assets/two-tris.glb",
      body: { motion: "dynamic", shape: "box", halfExtents: [0.5, 0.5, 0.5], mass: 2 } },
  ],
};
project.saveScene(projectRoot, "scenes/main.scene.json", scene);

fs.rmSync(out, { recursive: true, force: true });
const result = exporter.exportGame({
  projectRoot,
  dest: out,
  engineDir,
  playerDir: path.join(root, "desktop-electron/player"),
});
const check = exporter.verifyExport(out);
if (!check.ok) {
  console.error(check.problems.join("\n"));
  process.exit(1);
}
console.log(`exported ${result.files.length} files to ${out}; verified ${check.files} listed files`);
