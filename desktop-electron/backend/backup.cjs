// Project backup and restore. A backup is one ZIP holding the project folder, plus backup.json with
// the SHA-256 of every file. Restore checks the checksums and the project itself before it puts
// anything in place: it extracts to a temporary folder, verifies it, and only then renames it.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const project = require("./project.cjs");
const { writeZip, readZip } = require("./zip.cjs");

const BACKUP_MANIFEST = "backup.json";
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".cache", ".build", "target", "backups", ".winter-recovery"]);
const SKIP_NAMES = new Set([".env", "credentials.json", "secrets.json"]);
const SKIP_EXTENSIONS = new Set([".key", ".pem", ".p12"]);

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// Project files as relative POSIX paths, sorted. Symbolic links and secrets are left out.
function collectProjectFiles(root) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const name of fs.readdirSync(dir)) {
      const abs = path.join(dir, name);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(abs, rel);
      } else if (st.isFile()) {
        if (SKIP_NAMES.has(name) || SKIP_EXTENSIONS.has(path.extname(name).toLowerCase())) continue;
        out.push(rel);
      }
    }
  };
  walk(root, "");
  return out.sort();
}

// A ZIP name is safe when it is relative, has no empty, "." or ".." parts and no backslashes or drive letters.
function safeEntryName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 512) return false;
  if (name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name) || name.includes("\0")) return false;
  return name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function createBackup({ projectRoot, dest }) {
  const manifest = project.openProject(projectRoot);
  const target = path.resolve(dest);
  if (fs.existsSync(target)) throw new Error("the backup file already exists; choose a new name");
  const files = collectProjectFiles(projectRoot);
  if (!files.includes(project.PROJECT_FILE)) throw new Error("not a WINTER project: winter.project.json is missing");
  const entries = files.map((rel) => {
    const data = fs.readFileSync(path.join(projectRoot, ...rel.split("/")));
    return { name: rel, data, meta: { path: rel, bytes: data.length, sha256: sha256(data) } };
  });
  const info = {
    kind: "winter-backup",
    formatVersion: 1,
    name: manifest.name,
    createdAt: new Date().toISOString(),
    files: entries.map((e) => e.meta),
  };
  const archive = writeZip([
    ...entries.map((e) => ({ name: e.name, data: e.data })),
    { name: BACKUP_MANIFEST, data: Buffer.from(JSON.stringify(info, null, 2)) },
  ]);
  // Written to a temporary name and renamed, so an interrupted backup never leaves a partial file.
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.partial-${process.pid}`;
  fs.writeFileSync(tmp, archive);
  fs.renameSync(tmp, target);
  return { dest: target, files: files.length, bytes: archive.length };
}

function restoreBackup({ zipPath, dest }) {
  const target = path.resolve(dest);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error("the restore folder is not empty");
  const archive = readZip(fs.readFileSync(zipPath));
  const manifestBuf = archive.get(BACKUP_MANIFEST);
  if (!manifestBuf) throw new Error("not a WINTER backup: backup.json is missing");
  let info;
  try {
    info = JSON.parse(manifestBuf.toString("utf8"));
  } catch (e) {
    throw new Error(`backup.json is not valid JSON: ${e.message}`);
  }
  if (info.kind !== "winter-backup" || info.formatVersion !== 1) throw new Error("unsupported backup format");

  // Every listed file must be present with the recorded checksum, and nothing else may be in the archive.
  const listed = new Set();
  for (const f of info.files) {
    if (!safeEntryName(f.path)) throw new Error(`backup contains an unsafe path: ${f.path}`);
    const data = archive.get(f.path);
    if (!data) throw new Error(`backup is missing ${f.path}`);
    if (sha256(data) !== f.sha256) throw new Error(`${f.path} does not match its checksum`);
    listed.add(f.path);
  }
  for (const name of archive.keys()) {
    if (name !== BACKUP_MANIFEST && !listed.has(name)) throw new Error(`backup contains ${name}, which is not in its manifest`);
  }

  // Extract to a sibling folder, verify the project there, then move it into place.
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(target), ".restore-"));
  try {
    for (const f of info.files) {
      const to = path.join(staging, ...f.path.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, archive.get(f.path));
    }
    const opened = project.openProject(staging);
    const scene = project.loadScene(staging, opened.defaultScene);
    const missing = project.missingAssets(staging, scene);
    if (missing.length) throw new Error(`restored project is missing assets: ${missing.join(", ")}`);
    if (fs.existsSync(target)) fs.rmdirSync(target);
    fs.renameSync(staging, target);
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  return { dest: target, files: info.files.length, name: info.name };
}

module.exports = { createBackup, restoreBackup, collectProjectFiles, safeEntryName, sha256, BACKUP_MANIFEST };
