// Acceptance run for the Electron backend. It drives the whole workflow on a real project folder and
// records each step with its result, so the evidence is a file, not a claim. It covers what Node can
// check: project, assets, visual settings, terrain, gameplay saves, scripts, export and verification,
// backup and restore, and crash recovery. It does NOT launch the app or a browser; those steps are
// listed as not run in the report.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");
const exporter = require("./export-game.cjs");
const archive = require("./archive.cjs");
const backup = require("./backup.cjs");
const recovery = require("./recovery.cjs");
const environment = require("./environment.cjs");
const assets = require("./asset-workflow.cjs");
const terrain = require("./terrain.cjs");
const gameplay = require("./gameplay-state.cjs");
const sandbox = require("./script-sandbox.cjs");
const { writeZip } = require("./zip.cjs");

const NOT_RUN = [
  "Launching the packaged desktop app and driving it by hand",
  "Loading the exported game in Chromium (needs Chrome and a built engine)",
  "Windows installer build and launch (needs a Windows machine)",
];

function glbBytes() {
  const b = Buffer.alloc(12);
  b.write("glTF", 0, "ascii");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(12, 8);
  return b;
}

// Runs every step in order. A failed step is recorded and the run continues with the steps that do not depend on it.
function runAcceptance({ workDir, engineDir, playerDir }) {
  const steps = [];
  const step = (name, fn) => {
    try {
      const detail = fn();
      steps.push({ name, ok: true, detail: detail === undefined ? "" : String(detail) });
    } catch (err) {
      steps.push({ name, ok: false, detail: err && err.message ? err.message : String(err) });
    }
  };
  const root = path.join(workDir, "AcceptanceGame");
  const scenePath = "scenes/main.scene.json";
  let scene;

  step("create project", () => {
    project.createProject(root, "Acceptance Game");
    return `project at ${root}`;
  });
  step("import assets", () => {
    const src = path.join(workDir, "src");
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, "hero.glb"), glbBytes());
    project.importAsset(root, path.join(src, "hero.glb"));
    return assets.listAssetDetails(root).map((a) => `${a.path} (${a.kind})`).join(", ");
  });
  step("create scene with a player, a body and a terrain", () => {
    const t = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    scene = {
      formatVersion: 1, name: "Main", nextId: 2,
      entities: [{ id: 1, name: "Hero", parent: null, transform: t, mesh: "assets/hero.glb", character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 5 } }],
    };
    scene = terrain.addTerrain(scene, "Ground", { size: [40, 40], resolution: 32, height: 3, seed: 11 });
    project.saveScene(root, scenePath, scene);
    return `${scene.entities.length} entities`;
  });
  step("place a mesh asset into the scene", () => {
    scene = assets.placeAsset(project.loadScene(root, scenePath), "assets/hero.glb", [3, 0, 2]);
    project.saveScene(root, scenePath, scene);
    return `${scene.entities.length} entities after placing`;
  });
  step("set lighting and a material", () => {
    scene = environment.setEnvironment(project.loadScene(root, scenePath), { light: { intensity: 1.5 }, postProcess: { tonemap: "aces" } });
    scene = environment.setMaterial(scene, 1, { metallic: 0.2 });
    project.saveScene(root, scenePath, scene);
    return "environment and material saved";
  });
  step("edit the terrain and check it is the same after reload", () => {
    const before = project.loadScene(root, scenePath);
    const tid = before.entities.find((e) => e.terrain).id;
    const edited = terrain.addEdit(before, tid, { type: "raise", x: 20, z: 20, radius: 6, amount: 2 });
    project.saveScene(root, scenePath, edited);
    const reloaded = project.loadScene(root, scenePath);
    const a = terrain.buildTerrain(reloaded.entities.find((e) => e.id === tid).terrain);
    const b = terrain.buildTerrain(edited.entities.find((e) => e.id === tid).terrain);
    if (!a.heights.every((v, i) => v === b.heights[i])) throw new Error("terrain differs after reload");
    return `${a.resolution}x${a.resolution} grid, edit persisted`;
  });
  step("save and load gameplay state", () => {
    let s = gameplay.setCheckpoint(gameplay.emptyState(), "start", [0, 1, 0]);
    s = gameplay.addItem(s, "key", 1);
    gameplay.writeSave(root, "slot1", s);
    const back = gameplay.readSave(root, "slot1");
    if (JSON.stringify(back) !== JSON.stringify(s)) throw new Error("save differs after load");
    return "slot1 round-trips";
  });
  step("run a sandboxed script on the gameplay state", () => {
    const out = sandbox.runScript({ source: "function update(state, log) { state.flags.started = true; log('ok'); return state; }", state: gameplay.emptyState() });
    if (out.state.flags.started !== true) throw new Error("script did not change the state");
    return "script returned a valid state";
  });
  step("export the game and verify it", () => {
    if (!engineDir || !playerDir) throw new Error("not run: no engine build was given (run npm run desktop:ui)");
    const out = path.join(workDir, "build");
    const res = exporter.exportGame({ projectRoot: root, dest: out, engineDir, playerDir });
    const check = exporter.verifyExport(out);
    if (!check.ok) throw new Error(check.problems.join("; "));
    return `${res.files.length} files, all checksums match`;
  });
  step("backup, then restore into a new folder", () => {
    const zip = path.join(workDir, "acceptance.zip");
    backup.createBackup({ projectRoot: root, dest: zip });
    const restored = path.join(workDir, "Restored");
    const res = backup.restoreBackup({ zipPath: zip, dest: restored });
    if (project.openProject(restored).name !== "Acceptance Game") throw new Error("restored name differs");
    return `${res.files} files restored`;
  });
  step("export a project archive and reopen it", () => {
    const zip = path.join(workDir, "archive.zip");
    archive.exportProjectArchive({ projectRoot: root, dest: zip });
    const dest = path.join(workDir, "Reopened");
    archive.openProjectArchive({ zipPath: zip, dest });
    return `reopened as ${project.openProject(dest).name}`;
  });
  step("crash recovery offers unsaved work after an unclean exit", () => {
    const dead = require("node:child_process").spawnSync(process.execPath, ["-e", ""]).pid;
    recovery.beginSession(root, { pid: dead });
    const again = recovery.beginSession(root, { pid: process.pid });
    if (!again.unclean) throw new Error("the crash was not detected");
    const changed = { ...scene, name: "Unsaved edit" };
    recovery.writeSnapshot(root, scenePath, JSON.stringify(changed));
    const found = recovery.checkRecovery(root, scenePath);
    if (!found) throw new Error("the unsaved work was not offered");
    recovery.clearSnapshot(root, scenePath);
    recovery.endSession(root);
    return "unsaved work offered, then cleared";
  });

  const automated = steps.filter((s) => !s.detail.startsWith("not run:"));
  const failed = steps.filter((s) => !s.ok && !s.detail.startsWith("not run:"));
  return {
    generatedAt: new Date().toISOString(),
    automatedSteps: automated.length,
    automatedPassed: failed.length === 0,
    steps,
    notRun: NOT_RUN,
    complete: false,
  };
}

module.exports = { runAcceptance, NOT_RUN };
