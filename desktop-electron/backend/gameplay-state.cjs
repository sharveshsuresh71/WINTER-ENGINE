// Gameplay state: checkpoints, respawn, inventory, quests and flags, saved per slot in the project.
// Every change returns a new state and is checked, so a bad value is refused with the reason. Save
// files carry a format version and are validated on load; a damaged file is reported, not used.
"use strict";
const fs = require("fs");
const path = require("path");
const project = require("./project.cjs");
const { sha256 } = require("./backup.cjs");

const FORMAT_VERSION = 1;
const SAVE_DIR = "saves";
const QUEST_STATUS = ["active", "complete"];
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function checkId(id, what) {
  if (typeof id !== "string" || !ID.test(id)) throw new Error(`${what} id must be 1 to 64 lower-case letters, digits, - or _`);
  return id;
}

function emptyState() {
  return {
    formatVersion: FORMAT_VERSION,
    checkpoint: null,       // { id, position } where the player respawns
    inventory: {},          // item id -> count (positive integer)
    quests: {},             // quest id -> { status, progress } (progress is a non-negative integer)
    flags: {},              // flag id -> boolean
  };
}

function validate(state) {
  if (!state || typeof state !== "object" || state.formatVersion !== FORMAT_VERSION) throw new Error("unsupported gameplay state");
  if (state.checkpoint !== null) {
    checkId(state.checkpoint.id, "checkpoint");
    const p = state.checkpoint.position;
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw new Error("checkpoint position must be three numbers");
  }
  for (const [id, n] of Object.entries(state.inventory)) {
    checkId(id, "item");
    if (!Number.isInteger(n) || n <= 0) throw new Error(`item ${id} must have a positive whole count`);
  }
  for (const [id, q] of Object.entries(state.quests)) {
    checkId(id, "quest");
    if (!QUEST_STATUS.includes(q.status)) throw new Error(`quest ${id} has an unknown status`);
    if (!Number.isInteger(q.progress) || q.progress < 0) throw new Error(`quest ${id} progress must be a whole number, zero or more`);
  }
  for (const [id, v] of Object.entries(state.flags)) {
    checkId(id, "flag");
    if (typeof v !== "boolean") throw new Error(`flag ${id} must be true or false`);
  }
  return state;
}

function setCheckpoint(state, id, position) {
  const next = structuredClone(state);
  next.checkpoint = { id: checkId(id, "checkpoint"), position: [...position] };
  return validate(next);
}

// Where the player returns after a fall. Without a checkpoint, the scene's start position is used.
function respawnPoint(state, fallback = [0, 0, 0]) {
  return state.checkpoint ? [...state.checkpoint.position] : [...fallback];
}

function addItem(state, id, count = 1) {
  if (!Number.isInteger(count) || count <= 0) throw new Error("count must be a positive whole number");
  const next = structuredClone(state);
  checkId(id, "item");
  next.inventory[id] = (next.inventory[id] ?? 0) + count;
  return validate(next);
}

function removeItem(state, id, count = 1) {
  if (!Number.isInteger(count) || count <= 0) throw new Error("count must be a positive whole number");
  const have = state.inventory[id] ?? 0;
  if (have < count) throw new Error(`not enough ${id}: have ${have}, need ${count}`);
  const next = structuredClone(state);
  if (have === count) delete next.inventory[id];
  else next.inventory[id] = have - count;
  return validate(next);
}

function startQuest(state, id) {
  checkId(id, "quest");
  if (state.quests[id]) throw new Error(`quest ${id} has already started`);
  const next = structuredClone(state);
  next.quests[id] = { status: "active", progress: 0 };
  return validate(next);
}

function advanceQuest(state, id, by = 1) {
  checkId(id, "quest");
  const q = state.quests[id];
  if (!q) throw new Error(`quest ${id} has not started`);
  if (q.status !== "active") throw new Error(`quest ${id} is already complete`);
  if (!Number.isInteger(by) || by <= 0) throw new Error("progress must be a positive whole number");
  const next = structuredClone(state);
  next.quests[id].progress = q.progress + by;
  return validate(next);
}

function completeQuest(state, id) {
  checkId(id, "quest");
  const q = state.quests[id];
  if (!q) throw new Error(`quest ${id} has not started`);
  if (q.status === "complete") throw new Error(`quest ${id} is already complete`);
  const next = structuredClone(state);
  next.quests[id].status = "complete";
  return validate(next);
}

function setFlag(state, id, value) {
  checkId(id, "flag");
  if (typeof value !== "boolean") throw new Error("a flag is true or false");
  const next = structuredClone(state);
  next.flags[id] = value;
  return validate(next);
}

// Save slots: <project>/saves/<slot>.save.json. The slot name is checked, so it cannot leave the folder.
function slotFile(root, slot) {
  checkId(slot, "save slot");
  return path.join(root, SAVE_DIR, `${slot}.save.json`);
}

function writeSave(root, slot, state) {
  validate(state);
  const file = slotFile(root, slot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify({ formatVersion: FORMAT_VERSION, savedAt: new Date().toISOString(), state });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
  return { slot, bytes: body.length, checksum: sha256(Buffer.from(body)).slice(0, 16) };
}

function readSave(root, slot) {
  const file = slotFile(root, slot);
  if (!fs.existsSync(file)) throw new Error(`no save in slot ${slot}`);
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`save ${slot} is damaged: ${e.message}`);
  }
  if (doc.formatVersion !== FORMAT_VERSION) throw new Error(`save ${slot} has an unsupported format version`);
  return validate(doc.state);
}

function listSaves(root) {
  const dir = path.join(root, SAVE_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => n.endsWith(".save.json")).map((n) => n.slice(0, -".save.json".length)).sort();
}

module.exports = {
  FORMAT_VERSION, emptyState, validate, setCheckpoint, respawnPoint, addItem, removeItem,
  startQuest, advanceQuest, completeQuest, setFlag, writeSave, readSave, listSaves, slotFile,
};
