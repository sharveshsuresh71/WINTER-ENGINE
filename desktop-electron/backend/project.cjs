// WINTER project backend for the Electron desktop app. Plain Node, no Electron imports,
// so it runs under `npm test`. Port of desktop/src-tauri/src/project.rs, assets.rs and editor_docs.rs.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const PROJECT_FILE = "winter.project.json";
const PROJECT_FORMAT_VERSION = 1;
const SCENE_FORMAT_VERSION = 1;
const MAX_DOC_BYTES = 8 * 1024 * 1024;
const MAX_GLB_BYTES = 256 * 1024 * 1024;
const EDITOR_KINDS = ["nodeMaterial", "geometry", "particles", "renderGraph"];
const AUDIO_EXTS = ["wav", "ogg", "mp3"];
const TEXTURE_EXTS = ["png", "jpg", "jpeg", "webp", "ktx2"];

class ProjectError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "ProjectError";
    this.kind = kind; // "io" | "parse" | "unsafePath" | "invalid" | "version"
  }
}
const invalid = (m) => new ProjectError("invalid", m);
const unsafe = (m) => new ProjectError("unsafePath", m);

// Accepts only a relative path made of normal components.
function safeRelative(rel) {
  if (typeof rel !== "string" || rel === "" || rel.includes("\0")) throw unsafe("empty or NUL path");
  if (path.isAbsolute(rel) || rel.startsWith("/") || /^[a-zA-Z]:/.test(rel)) throw unsafe(`absolute path ${rel}`);
  const parts = rel.split(/[\\/]/);
  for (const p of parts) {
    if (p === "" || p === "." || p === "..") {
      // ".." is only unsafe as a whole component; names like "..notes" are fine.
      throw unsafe(`non-normal component in ${rel}`);
    }
  }
  return parts.join("/");
}

// Resolves a project-relative path and rejects any symlink along it.
function resolveInProject(root, rel) {
  const safe = safeRelative(rel);
  let cur = root;
  for (const part of safe.split("/")) {
    cur = path.join(cur, part);
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch {
      continue; // does not exist yet
    }
    if (st.isSymbolicLink()) throw unsafe(`symlink in ${rel}`);
  }
  return cur;
}

function atomicWrite(file, text) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) throw unsafe("refusing to write through a symlink");
  } catch (e) {
    if (e instanceof ProjectError) throw e;
  }
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.tmp`);
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);
const isPositive = (v) => isFiniteNum(v) && v > 0;

// Checks the physics components of one entity (port of validate_physics).
function validatePhysics(e) {
  const bad = (m) => {
    throw invalid(`entity ${e.id}: ${m}`);
  };
  if (e.body && e.character) bad("an entity cannot have both a body and a character");
  if (e.audio) {
    const a = e.audio;
    const ext = String(a.asset || "").split(".").pop().toLowerCase();
    if (!String(a.asset || "").startsWith("assets/") || !AUDIO_EXTS.includes(ext)) {
      bad(`audio asset ${a.asset} must be an assets/ .wav, .ogg or .mp3 file`);
    }
    if (!(isFiniteNum(a.volume) && a.volume >= 0 && a.volume <= 1)) bad("audio volume must be between 0 and 1");
  }
  if (e.enemy) {
    const en = e.enemy;
    const nums = [en.speed, en.detectRange, en.loseRange, en.attackRange, en.attackCooldown, en.damage, en.patrolRadius];
    if (!nums.every(isFiniteNum) || !(en.speed > 0) || !(en.attackCooldown > 0) || en.damage < 0 || en.patrolRadius < 0) {
      bad("enemy speed and cooldown must be positive, damage and patrol radius not negative, all numbers finite");
    }
    if (!(en.attackRange > 0 && en.attackRange < en.detectRange && en.detectRange < en.loseRange)) {
      bad("enemy ranges must satisfy 0 < attackRange < detectRange < loseRange");
    }
    if (e.parent !== null && e.parent !== undefined) bad("enemies must be at the root of the hierarchy");
  }
  if ((e.body || e.character) && e.parent !== null && e.parent !== undefined) {
    bad("physics entities must be at the root of the hierarchy");
  }
  if (e.body) {
    const b = e.body;
    if (!["static", "dynamic", "kinematic"].includes(b.motion)) bad(`unknown motion ${b.motion}`);
    if (b.shape === "box") {
      if (!(Array.isArray(b.halfExtents) && b.halfExtents.length === 3 && b.halfExtents.every(isPositive))) {
        bad("box needs positive halfExtents");
      }
    } else if (b.shape === "sphere") {
      if (!isPositive(b.radius)) bad("sphere needs a positive radius");
    } else if (b.shape === "capsule") {
      if (!(isPositive(b.radius) && isFiniteNum(b.halfHeight) && b.halfHeight >= 0)) {
        bad("capsule needs a positive radius and halfHeight >= 0");
      }
    } else {
      bad(`unknown shape ${b.shape}`);
    }
    if (b.mass !== undefined && b.mass !== null && !isPositive(b.mass)) bad("mass must be positive");
  }
  if (e.character) {
    const c = e.character;
    if (!(isPositive(c.radius) && isFiniteNum(c.halfHeight) && c.halfHeight >= 0)) {
      bad("character needs radius > 0 and halfHeight >= 0");
    }
    if (!(isPositive(c.moveSpeed) && isPositive(c.jumpSpeed))) bad("character moveSpeed and jumpSpeed must be positive");
  }
}

// An entity may show an image. Only display formats are allowed here, and the file must be under assets/.
const DISPLAY_TEXTURE_EXTS = ["png", "jpg", "jpeg", "webp"];
function validateTexture(e) {
  if (e.texture === undefined || e.texture === null) return;
  const t = e.texture;
  const ext = String(t).split(".").pop().toLowerCase();
  if (typeof t !== "string" || !t.startsWith("assets/") || !DISPLAY_TEXTURE_EXTS.includes(ext)) {
    throw invalid(`entity ${e.id} texture must be an assets/ .png, .jpg or .webp file`);
  }
  safeRelative(t);
}

// Port of validate_terrain.
function validateTerrain(e) {
  if (!e.terrain) return;
  const t = e.terrain;
  const bad = (m) => {
    throw invalid(`entity ${e.id} terrain: ${m}`);
  };
  if (!(Array.isArray(t.size) && t.size.length === 2 && t.size.every((v) => isFiniteNum(v) && v > 0 && v <= 10000))) {
    bad("size must be two finite values above 0 and at most 10000 metres");
  }
  if (!(Number.isInteger(t.resolution) && t.resolution >= 2 && t.resolution <= 256)) {
    bad("resolution must be between 2 and 256");
  }
  if (!(isFiniteNum(t.height) && t.height > 0 && t.height <= 1000)) {
    bad("height must be above 0 and at most 1000 metres");
  }
}

// Port of validate_navmesh. A navmesh entity stores baked Recast/Detour navmesh data as base64
// (exported via NavMesh.export()). It is static level geometry used for pathfinding and crowd
// navigation; it has no transform and no body.
function validateNavmesh(e) {
  if (!e.navmesh) return;
  const n = e.navmesh;
  const bad = (m) => {
    throw invalid(`entity ${e.id} navmesh: ${m}`);
  };
  if (typeof n.data !== "string") bad("data must be a base64 string");
  try {
    const bytes = Buffer.from(n.data, "base64");
    if (bytes.length < 1) bad("data decodes to zero bytes");
  } catch {
    bad("data is not valid base64");
  }
  if (n.cellSize !== undefined && (!isFiniteNum(n.cellSize) || n.cellSize <= 0)) {
    bad("cellSize must be a finite number above 0");
  }
  if (n.agentHeight !== undefined && (!isFiniteNum(n.agentHeight) || n.agentHeight <= 0)) {
    bad("agentHeight must be a finite number above 0");
  }
  if (n.agentRadius !== undefined && (!isFiniteNum(n.agentRadius) || n.agentRadius <= 0)) {
    bad("agentRadius must be a finite number above 0");
  }
}

// Port of validate_animation.
function validateAnimation(e) {
  if (!e.animation) return;
  const bad = (m) => {
    throw invalid(`entity ${e.id} animation: ${m}`);
  };
  if (!e.mesh) bad("an animation needs a mesh on the same entity");
  for (const p of [e.animation.skeleton, e.animation.clip]) {
    safeRelative(p);
    if (typeof p !== "string" || !p.startsWith("assets/") || !p.toLowerCase().endsWith(".ozz")) {
      bad("skeleton and clip must be .ozz files under assets/");
    }
  }
}

// Checks a scene'"'"'s internal consistency (port of validate_scene, without terrain checks yet).
// A constraint joins this entity's body to another entity's body. Both must exist with bodies, the target
// must differ from this entity, and the numbers must be finite. Checked when the scene is saved or loaded.
function validateConstraint(e) {
  if (!e.constraint) return;
  const c = e.constraint;
  if (!e.body) throw invalid(`entity ${e.id} has a constraint but no body`);
  if (!Number.isInteger(c.target)) throw invalid(`entity ${e.id} constraint target must be an integer id`);
  if (c.target === e.id) throw invalid(`entity ${e.id} cannot be constrained to itself`);
  const vec = (v, n, name) => {
    if (!Array.isArray(v) || v.length !== n || !v.every(isFiniteNum)) throw invalid(`entity ${e.id} constraint ${name} must be ${n} finite numbers`);
  };
  if (c.kind === "hinge") {
    vec(c.anchor, 3, "anchor");
    vec(c.axis, 3, "axis");
    // The axis must be a real direction: a zero (or near-zero) vector has no rotation axis and makes
    // the hinge degenerate. Mirrors desktop/ui/constraints.js so the backend refuses exactly what the
    // UI refuses, and a malformed constraint can never reach disk through save or load.
    const axisLen = Math.hypot(c.axis[0], c.axis[1], c.axis[2]);
    if (!(axisLen > 1e-9)) throw invalid(`entity ${e.id} hinge axis must not be the zero vector`);
    if (c.limits !== undefined) {
      if (!Array.isArray(c.limits) || c.limits.length !== 2 || !c.limits.every(isFiniteNum) || c.limits[0] > c.limits[1]) {
        throw invalid(`entity ${e.id} hinge limits must be [min, max] with min <= max`);
      }
    }
  } else if (c.kind === "distance") {
    vec(c.anchorA, 3, "anchorA");
    vec(c.anchorB, 3, "anchorB");
    if (c.minDistance !== undefined && (!isFiniteNum(c.minDistance) || c.minDistance < 0)) throw invalid(`entity ${e.id} minDistance must be a finite number >= 0`);
    if (c.maxDistance !== undefined && (!isFiniteNum(c.maxDistance) || c.maxDistance < (c.minDistance ?? 0))) throw invalid(`entity ${e.id} maxDistance must be >= minDistance`);
  } else {
    throw invalid(`entity ${e.id} constraint kind must be hinge or distance`);
  }
}

function validateScene(scene) {
  if (!scene || typeof scene !== "object") throw invalid("scene is not an object");
  if (scene.formatVersion !== SCENE_FORMAT_VERSION) {
    throw new ProjectError("version", `format version ${scene.formatVersion} is not supported (this build reads ${SCENE_FORMAT_VERSION})`);
  }
  if (!Array.isArray(scene.entities)) throw invalid("entities must be a list");
  const ids = new Set();
  for (const e of scene.entities) {
    if (ids.has(e.id)) throw invalid(`duplicate entity id ${e.id}`);
    ids.add(e.id);
    if (!(Number.isInteger(e.id) && e.id >= 0 && e.id < scene.nextId)) {
      throw invalid(`entity id ${e.id} is not below nextId ${scene.nextId}`);
    }
    validatePhysics(e);
    validateConstraint(e);
    validateTerrain(e);
    validateNavmesh(e);
    validateAnimation(e);
    validateTexture(e);
    if (typeof e.name !== "string" || e.name.trim() === "" || e.name.length > 128) {
      throw invalid(`entity ${e.id} has an invalid name`);
    }
    const t = e.transform || {};
    const vals = [...(t.position || []), ...(t.rotation || []), ...(t.scale || [])];
    if (!vals.every(isFiniteNum)) throw invalid(`entity ${e.id} has a non-finite transform value`);
    if (e.mesh) safeRelative(e.mesh);
  }
  const withBody = new Set(scene.entities.filter((e) => e.body).map((e) => e.id));
  for (const e of scene.entities) {
    if (!e.constraint) continue;
    if (!ids.has(e.constraint.target)) throw invalid(`entity ${e.id} constraint targets missing entity ${e.constraint.target}`);
    if (!withBody.has(e.constraint.target)) throw invalid(`entity ${e.id} constraint targets entity ${e.constraint.target}, which has no body`);
  }
  const parents = new Map(scene.entities.map((e) => [e.id, e.parent ?? null]));
  for (const e of scene.entities) {
    if (e.parent !== null && e.parent !== undefined && !parents.has(e.parent)) {
      throw invalid(`entity ${e.id} has missing parent ${e.parent}`);
    }
    let cur = e.parent ?? null;
    let steps = 0;
    while (cur !== null) {
      steps += 1;
      if (steps > parents.size) throw invalid(`parent cycle through entity ${e.id}`);
      cur = parents.get(cur) ?? null;
    }
  }
  return scene;
}

function parseScene(text) {
  let scene;
  try {
    scene = JSON.parse(text);
  } catch (e) {
    throw new ProjectError("parse", e.message);
  }
  return validateScene(scene);
}

function blankScene() {
  return { formatVersion: SCENE_FORMAT_VERSION, name: "Main", nextId: 1, entities: [] };
}

function createProject(root, name) {
  if (typeof name !== "string" || name.trim() === "") throw invalid("project name is empty");
  if (fs.existsSync(path.join(root, PROJECT_FILE))) throw invalid("a project already exists in this folder");
  if (fs.existsSync(root)) {
    if (!fs.statSync(root).isDirectory()) throw invalid("the path exists and is not a folder");
    if (fs.readdirSync(root).length > 0) throw invalid("the folder is not empty; choose an empty or new folder");
  }
  fs.mkdirSync(path.join(root, "scenes"), { recursive: true });
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  const manifest = {
    formatVersion: PROJECT_FORMAT_VERSION,
    name: name.trim(),
    engineVersion: "0.1.0",
    defaultScene: "scenes/main.scene.json",
    scenes: ["scenes/main.scene.json"],
  };
  atomicWrite(path.join(root, PROJECT_FILE), JSON.stringify(manifest, null, 2));
  atomicWrite(path.join(root, manifest.defaultScene), JSON.stringify(blankScene(), null, 2));
  return manifest;
}

function parseManifest(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    throw new ProjectError("parse", e.message);
  }
  if (m.formatVersion !== PROJECT_FORMAT_VERSION) {
    throw new ProjectError("version", `project format ${m.formatVersion} is not supported`);
  }
  if (!m.name || !String(m.name).trim()) throw invalid("project name is empty");
  safeRelative(m.defaultScene);
  return m;
}

// Three.js ("summer") projects have a summer.json instead of winter.project.json. The editor reads
// only name, defaultScene and engineVersion from it, so those are what this returns.
function parseSummerManifest(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    throw new ProjectError("parse", e.message);
  }
  if (!m.name || !String(m.name).trim()) throw invalid("project name is empty");
  safeRelative(m.defaultScene);
  return { name: String(m.name), defaultScene: m.defaultScene, engineVersion: m.engineVersion || "summer" };
}

function openProject(root) {
  const hasWinter = fs.existsSync(path.join(root, PROJECT_FILE));
  const hasSummer = fs.existsSync(path.join(root, "summer.json"));
  if (!hasWinter && !hasSummer) {
    const name = path.basename(path.resolve(root)) || root;
    throw invalid(`"${name}" is not a WINTER project: winter.project.json was not found in that folder. Use New project to create one in an empty folder, or check the path.`);
  }
  if (!hasWinter && hasSummer) {
    return parseSummerManifest(fs.readFileSync(resolveInProject(root, "summer.json"), "utf8"));
  }
  const file = resolveInProject(root, PROJECT_FILE);
  return parseManifest(fs.readFileSync(file, "utf8"));
}

function loadScene(root, rel) {
  return parseScene(fs.readFileSync(resolveInProject(root, rel), "utf8"));
}

function saveScene(root, rel, scene) {
  validateScene(scene);
  atomicWrite(resolveInProject(root, rel), JSON.stringify(scene, null, 2));
  return { ok: true };
}

// Assets. Magic-byte checks mirror the Rust headers for GLB and audio. OZZ is only checked for a
// non-empty file here; the full Ozz header check is not ported yet.
// Port of check_glb_header: magic, version 2, and the declared length must match the file.
function checkGlbHeader(bytes) {
  if (bytes.length < 12) throw invalid("file is shorter than a GLB header");
  if (bytes.toString("ascii", 0, 4) !== "glTF") throw invalid("not a GLB file (bad magic)");
  const version = bytes.readUInt32LE(4);
  if (version !== 2) throw invalid(`GLB version ${version} is not supported (need 2)`);
  const declared = bytes.readUInt32LE(8);
  if (declared !== bytes.length) throw invalid(`GLB header declares ${declared} bytes but the file has ${bytes.length}`);
}

// Port of check_ozz_header: a leading 1, an ozz tag, a NUL, then the archive version.
function checkOzzHeader(bytes) {
  const tagged = (tag) => {
    const t = Buffer.from(tag, "ascii");
    return bytes.length > t.length + 1 && bytes[0] === 1 && bytes.subarray(1, 1 + t.length).equals(t) && bytes[t.length + 1] === 0;
  };
  if (!(tagged("ozz-skeleton") || tagged("ozz-animation"))) {
    throw invalid("file is not an ozz skeleton or animation archive");
  }
}

// Texture headers: PNG signature, JPEG start-of-image marker, WebP RIFF/WEBP container, KTX2 identifier.
function checkTextureHeader(ext, bytes) {
  const starts = (sig) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
  const ok = {
    png: () => starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    jpg: () => starts([0xff, 0xd8, 0xff]),
    jpeg: () => starts([0xff, 0xd8, 0xff]),
    webp: () => bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP",
    ktx2: () => starts([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]),
  }[ext];
  if (!ok || !ok()) throw invalid(`file is not a valid .${ext}`);
}

function checkHeader(ext, bytes) {
  if (ext === "glb") {
    if (bytes.length > MAX_GLB_BYTES) throw invalid("GLB file is larger than the 256 MB limit");
    checkGlbHeader(bytes);
  } else if (ext === "wav") {
    // Port of check_audio_header: RIFF at 0 and WAVE at 8.
    if (!(bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE")) {
      throw invalid("file is not a valid .wav");
    }
  } else if (ext === "ogg") {
    if (!(bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "OggS")) throw invalid("file is not a valid .ogg");
  } else if (ext === "mp3") {
    const id3 = bytes.length >= 3 && bytes.toString("ascii", 0, 3) === "ID3";
    const sync = bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    if (!(id3 || sync)) throw invalid("file is not a valid .mp3");
  } else if (ext === "ozz") {
    checkOzzHeader(bytes);
  } else if (TEXTURE_EXTS.includes(ext)) {
    checkTextureHeader(ext, bytes);
  } else {
    throw invalid(`unsupported asset type .${ext}`);
  }
}

function requireProject(root) {
  if (!fs.existsSync(path.join(root, PROJECT_FILE)) || !fs.statSync(path.join(root, PROJECT_FILE)).isFile()) {
    throw invalid("this folder is not a WINTER project");
  }
}

// Port of sanitize_file_name: keeps letters, digits, '-', '_' and '.' in the stem, replaces the rest
// with '_', and lowercases the extension, which must be glb, ozz, wav, ogg or mp3.
function sanitizeFileName(source) {
  const base = path.basename(source);
  const dot = base.lastIndexOf(".");
  if (dot < 0) throw invalid("file has no extension");
  const ext = base.slice(dot + 1).toLowerCase();
  if (!["glb", "ozz", ...AUDIO_EXTS, ...TEXTURE_EXTS].includes(ext)) {
    throw invalid("only .glb, .ozz, .wav, .ogg, .mp3, .png, .jpg, .jpeg, .webp and .ktx2 files can be imported");
  }
  const clean = [...base.slice(0, dot)].map((c) => (/[A-Za-z0-9\-_.]/.test(c) ? c : "_")).join("");
  if (clean === "" || clean.startsWith(".")) throw invalid("asset name is empty after cleanup");
  return `${clean}.${ext}`;
}

// Asset records. importAsset has always recorded an asset by copying it into assets/; the hash of
// the bytes it copied is recorded next to the rest of the project's own record, in the manifest
// (manifest.assets[rel] = { sha256, bytes, source, version, importedAt }). That is the only place
// the hash lives: the manifest is the project's one record file, so no second store is invented.
function manifestFile(root) {
  if (fs.existsSync(path.join(root, PROJECT_FILE))) return PROJECT_FILE;
  if (fs.existsSync(path.join(root, "summer.json"))) return "summer.json";
  throw invalid("this folder is not a WINTER project");
}

function readManifestObject(root) {
  const file = resolveInProject(root, manifestFile(root));
  let m;
  try {
    m = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new ProjectError("parse", e.message);
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw invalid("project manifest is not an object");
  return { file, m };
}

// The content hash recorded at import time for every asset: { "assets/x.glb": { sha256, ... } }.
function assetRecords(root) {
  const { m } = readManifestObject(root);
  return m.assets && typeof m.assets === "object" && !Array.isArray(m.assets) ? m.assets : {};
}

function writeAssetRecords(root, records) {
  const { file, m } = readManifestObject(root);
  m.assets = records;
  atomicWrite(file, JSON.stringify(m, null, 2));
}

// Records (or re-records, bumping the version) the content hash of one asset.
function recordAsset(root, rel, { sha256: hash, bytes, source }) {
  const records = assetRecords(root);
  const prior = records[rel];
  records[rel] = {
    path: rel,
    sha256: hash,
    bytes,
    source: typeof source === "string" && source ? source : (prior && prior.source) || null,
    version: ((prior && prior.version) || 0) + 1,
    importedAt: new Date().toISOString(),
  };
  writeAssetRecords(root, records);
  return records[rel];
}

// Reads and validates a source file for import: name, type, size and header checks. Returns the
// sanitized project file name and the bytes. Every failure is a ProjectError whose message the UI
// can show; a missing or unreadable path is reported as text, never as a raw filesystem error.
function readSourceAsset(root, source) {
  requireProject(root);
  if (typeof source !== "string" || source.length === 0) throw invalid("no source file was given");
  const fileName = sanitizeFileName(source);
  let meta;
  let bytes;
  try {
    meta = fs.lstatSync(source);
    if (meta.isSymbolicLink()) throw unsafe("source is a symbolic link");
    if (!meta.isFile()) throw invalid("source is not a file");
    if (meta.size > MAX_GLB_BYTES) throw invalid(`file is larger than ${MAX_GLB_BYTES >> 20} MiB`);
    bytes = fs.readFileSync(source);
  } catch (e) {
    if (e instanceof ProjectError) throw e;
    if (e.code === "ENOENT") throw invalid(`source file ${source} does not exist`);
    throw invalid(`source file ${source} cannot be read: ${e.message}`);
  }
  const ext = fileName.slice(fileName.lastIndexOf(".") + 1);
  if (ext === "glb") checkGlbHeader(bytes);
  else if (ext === "ozz") checkOzzHeader(bytes);
  else checkHeader(ext, bytes);
  return { fileName, bytes };
}

function importAsset(root, source) {
  const { fileName, bytes } = readSourceAsset(root, source);
  const assetsDir = resolveInProject(root, "assets");
  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    throw invalid("project has no assets folder");
  }
  const rel = `assets/${fileName}`;
  const dest = resolveInProject(root, rel);
  if (fs.existsSync(dest) || fs.lstatSync(dest, { throwIfNoEntry: false })) {
    throw invalid(`an asset named ${fileName} already exists`);
  }
  // Write to a temp file first, then rename, like the Rust write_new_file.
  const tmp = path.join(path.dirname(dest), `.${fileName}.tmp`);
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, bytes, { flag: "wx" });
  fs.renameSync(tmp, dest);
  // Record the hash of exactly the bytes that were written, so a later scan can tell whether the
  // source file changed. The record is written after the asset file, never before it.
  recordAsset(root, rel, { sha256: sha256(bytes), bytes: bytes.length, source: path.resolve(source) });
  return rel;
}

// Replaces an already-imported asset with fresh bytes from its source file (asset reimport). The
// source is fully validated before anything in the project is touched, and the swap is a rename
// over the old file, so a failed reimport leaves the previously working asset exactly as it was
// and reports a ProjectError instead of a raw filesystem error.
function reimportAsset(root, rel, source) {
  requireProject(root);
  const safe = safeRelative(rel);
  if (!safe.startsWith("assets/")) throw unsafe(`${rel} is outside assets/`);
  const { fileName, bytes } = readSourceAsset(root, source);
  if (fileName !== path.basename(safe)) {
    throw invalid(`source file ${fileName} does not match asset ${safe}`);
  }
  const assetsDir = resolveInProject(root, "assets");
  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    throw invalid("project has no assets folder");
  }
  const dest = resolveInProject(root, safe);
  const tmp = path.join(path.dirname(dest), `.${fileName}.reimport.tmp`);
  fs.rmSync(tmp, { force: true });
  try {
    fs.writeFileSync(tmp, bytes, { flag: "wx" });
    fs.renameSync(tmp, dest); // replaces the working asset in one step
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw invalid(`could not replace ${safe}: ${e.message}`);
  }
  return recordAsset(root, safe, { sha256: sha256(bytes), bytes: bytes.length, source: path.resolve(source) });
}

// Port of list_assets: top level of assets/ only, symlinks skipped, models, OZZ and audio only.
function listAssets(root) {
  requireProject(root);
  const dir = resolveInProject(root, "assets");
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const st = fs.lstatSync(path.join(dir, name));
    if (!st.isFile()) continue;
    const lower = name.toLowerCase();
    if (lower.endsWith(".glb") || lower.endsWith(".ozz") || [...AUDIO_EXTS, ...TEXTURE_EXTS].some((e) => lower.endsWith(`.${e}`))) {
      out.push(`assets/${name}`);
    }
  }
  return out.sort();
}

// Port of read_asset: only files under assets/, and no larger than the import limit.
function readAsset(root, rel) {
  if (!rel.startsWith("assets/")) throw unsafe(`${rel} is outside assets/`);
  const file = resolveInProject(root, rel);
  const st = fs.lstatSync(file);
  if (!st.isFile()) throw invalid(`${rel} is not a file`);
  if (st.size > MAX_GLB_BYTES) throw invalid(`${rel} is too large`);
  return fs.readFileSync(file);
}

function missingAssets(root, scene) {
  const refs = [];
  for (const e of scene.entities) {
    if (e.mesh) refs.push(e.mesh);
    if (e.texture) refs.push(e.texture);
    if (e.audio) refs.push(e.audio.asset);
    if (e.animation) refs.push(e.animation.skeleton, e.animation.clip);
  }
  return [...new Set(refs)].filter((r) => !fs.existsSync(path.join(root, r)));
}

// Port of sanitize_doc_name: 1 to 64 characters of letters, digits, '-', '_' and spaces.
// Spaces become '-' and the name is lowercased, so "Rock shape" is saved as "rock-shape".
function sanitizeDocName(name) {
  const t = String(name ?? "").trim();
  if (t === "" || Buffer.byteLength(t) > 64) throw invalid("document name must be 1 to 64 characters");
  if (!/^[A-Za-z0-9\-_ ]+$/.test(t)) {
    throw invalid("document name may only use letters, digits, spaces, '-' and '_'");
  }
  return t.replace(/ /g, "-").toLowerCase();
}

// Editor documents live under editors/<kind>/<name>.json, the same layout as the Rust build.
function checkKind(kind) {
  if (!EDITOR_KINDS.includes(kind)) throw invalid(`unknown editor kind ${kind}`);
}

function saveDoc(root, kind, name, json) {
  checkKind(kind);
  const stem = sanitizeDocName(name);
  const text = typeof json === "string" ? json : JSON.stringify(json);
  if (Buffer.byteLength(text) > MAX_DOC_BYTES) throw invalid("editor document is too large");
  try {
    JSON.parse(text);
  } catch (e) {
    throw new ProjectError("parse", e.message);
  }
  const rel = `editors/${kind}/${stem}.json`;
  atomicWrite(resolveInProject(root, rel), text);
  return rel;
}

function loadDoc(root, kind, name) {
  checkKind(kind);
  const stem = sanitizeDocName(name);
  return fs.readFileSync(resolveInProject(root, `editors/${kind}/${stem}.json`), "utf8");
}

// Port of list: sorted names without the .json extension; hidden files and non-files are skipped.
function listDocs(root, kind) {
  checkKind(kind);
  const dir = resolveInProject(root, `editors/${kind}`);
  if (!fs.existsSync(dir)) return [];
  const names = [];
  for (const file of fs.readdirSync(dir)) {
    if (!fs.lstatSync(path.join(dir, file)).isFile()) continue;
    if (file.endsWith(".json") && !file.startsWith(".")) names.push(file.slice(0, -5));
  }
  return names.sort();
}

module.exports = {
  ProjectError,
  PROJECT_FILE,
  safeRelative,
  resolveInProject,
  validateScene,
  parseScene,
  createProject,
  openProject,
  loadScene,
  saveScene,
  importAsset,
  reimportAsset,
  assetRecords,
  recordAsset,
  listAssets,
  readAsset,
  missingAssets,
  saveDoc,
  loadDoc,
  listDocs,
};

// Copies a whole project folder to a new place (Save As and Duplicate). Symbolic links and temp files
// are left out, and the destination must be new or empty and must not be inside the source.
function copyProjectTo(root, dest) {
  requireProject(root);
  const src = path.resolve(root);
  const target = path.resolve(dest);
  if (target === src || target.startsWith(src + path.sep)) throw invalid("the copy cannot be placed inside the project");
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) throw invalid("the destination exists and is not a folder");
    if (fs.readdirSync(target).length > 0) throw invalid("the destination folder is not empty");
  }
  fs.mkdirSync(target, { recursive: true });
  let files = 0;
  const copy = (from, to) => {
    for (const name of fs.readdirSync(from)) {
      if (name.endsWith(".tmp")) continue;
      const a = path.join(from, name);
      const b = path.join(to, name);
      const st = fs.lstatSync(a);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        fs.mkdirSync(b, { recursive: true });
        copy(a, b);
      } else if (st.isFile()) {
        fs.copyFileSync(a, b);
        files += 1;
      }
    }
  };
  copy(src, target);
  return { path: target, files };
}

// Changes the display name in the project manifest. Folder name and scene files are not touched.
function renameProject(root, name) {
  const clean = String(name ?? "").trim();
  if (clean === "" || clean.length > 120) throw invalid("project name must be 1 to 120 characters");
  const manifestName = fs.existsSync(path.join(root, PROJECT_FILE)) ? PROJECT_FILE : "summer.json";
  const file = resolveInProject(root, manifestName);
  const m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.name = clean;
  atomicWrite(file, JSON.stringify(m, null, 2));
  return { name: clean };
}

module.exports.copyProjectTo = copyProjectTo;
module.exports.renameProject = renameProject;
