// Project archives: export a project as one ZIP, and reopen an archive as a project.
// A WINTER backup (backup.json inside) is restored with its checksums. Any other ZIP is accepted when
// it holds exactly one project, either at its root or inside one wrapper folder, so an archive made
// by another tool, or unzipped and rezipped by hand, still opens. The project is checked before it is
// put in place, and a folder that is not a project is refused.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");
const backup = require("./backup.cjs");
const { writeZip, readZip } = require("./zip.cjs");

function exportProjectArchive({ projectRoot, dest }) {
  return backup.createBackup({ projectRoot, dest });
}

// Finds the one project inside an archive. Returns the folder prefix ("" for the root or "Name/").
function projectPrefix(names) {
  const roots = names.filter((n) => n === project.PROJECT_FILE || n.endsWith(`/${project.PROJECT_FILE}`));
  if (roots.length === 0) throw new Error("the archive holds no WINTER project (winter.project.json is missing)");
  if (roots.length > 1) throw new Error("the archive holds more than one project; extract it and open one folder");
  const hit = roots[0];
  return hit.slice(0, hit.length - project.PROJECT_FILE.length);
}

function openProjectArchive({ zipPath, dest }) {
  const archive = readZip(fs.readFileSync(zipPath));
  if (archive.has(backup.BACKUP_MANIFEST)) return backup.restoreBackup({ zipPath, dest });

  const names = [...archive.keys()];
  const prefix = projectPrefix(names);
  const target = path.resolve(dest);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error("the destination folder is not empty");

  const members = names.filter((n) => n.startsWith(prefix) && !n.endsWith("/"));
  for (const n of members) {
    const rel = n.slice(prefix.length);
    if (!backup.safeEntryName(rel)) throw new Error(`archive contains an unsafe path: ${n}`);
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(target), ".open-"));
  try {
    for (const n of members) {
      const to = path.join(staging, ...n.slice(prefix.length).split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, archive.get(n));
    }
    const opened = project.openProject(staging);
    const scene = project.loadScene(staging, opened.defaultScene);
    const missing = project.missingAssets(staging, scene);
    if (missing.length) throw new Error(`archived project is missing assets: ${missing.join(", ")}`);
    if (fs.existsSync(target)) fs.rmdirSync(target);
    fs.renameSync(staging, target);
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  return { dest: target, name: project.openProject(target).name };
}

module.exports = { exportProjectArchive, openProjectArchive, projectPrefix };
