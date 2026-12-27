// Browser-side gameplay state (checkpoints, respawn, inventory, quests, flags) matching
// desktop-electron/backend/gameplay-state.cjs. Persists to localStorage (or any Storage-like
// object) with format-version validation and safe recovery on missing or corrupted data.

export const FORMAT_VERSION = 1;
const QUEST_STATUS = ["active", "complete"];
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function checkId(id, what) {
  if (typeof id !== "string" || !ID.test(id)) {
    throw new Error(`${what} id must be 1 to 64 lower-case letters, digits, - or _`);
  }
  return id;
}

export function emptyState() {
  return {
    formatVersion: FORMAT_VERSION,
    checkpoint: null,
    inventory: {},
    quests: {},
    flags: {},
  };
}

export function validate(state) {
  if (!state || typeof state !== "object" || state.formatVersion !== FORMAT_VERSION) {
    throw new Error("unsupported gameplay state");
  }
  if (state.checkpoint !== null) {
    if (!state.checkpoint || typeof state.checkpoint !== "object") {
      throw new Error("checkpoint must be an object or null");
    }
    checkId(state.checkpoint.id, "checkpoint");
    const p = state.checkpoint.position;
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) {
      throw new Error("checkpoint position must be three numbers");
    }
  }
  if (!state.inventory || typeof state.inventory !== "object") throw new Error("inventory must be an object");
  for (const [id, n] of Object.entries(state.inventory)) {
    checkId(id, "item");
    if (!Number.isInteger(n) || n <= 0) throw new Error(`item ${id} must have a positive whole count`);
  }
  if (!state.quests || typeof state.quests !== "object") throw new Error("quests must be an object");
  for (const [id, q] of Object.entries(state.quests)) {
    checkId(id, "quest");
    if (!q || !QUEST_STATUS.includes(q.status)) throw new Error(`quest ${id} has an unknown status`);
    if (!Number.isInteger(q.progress) || q.progress < 0) {
      throw new Error(`quest ${id} progress must be a whole number, zero or more`);
    }
  }
  if (!state.flags || typeof state.flags !== "object") throw new Error("flags must be an object");
  for (const [id, v] of Object.entries(state.flags)) {
    checkId(id, "flag");
    if (typeof v !== "boolean") throw new Error(`flag ${id} must be true or false`);
  }
  return state;
}

export function setCheckpoint(state, id, position) {
  const next = structuredClone(state);
  next.checkpoint = { id: checkId(id, "checkpoint"), position: [...position] };
  return validate(next);
}

export function respawnPoint(state, fallback = [0, 0, 0]) {
  return state.checkpoint ? [...state.checkpoint.position] : [...fallback];
}

export function addItem(state, id, count = 1) {
  if (!Number.isInteger(count) || count <= 0) throw new Error("count must be a positive whole number");
  const next = structuredClone(state);
  checkId(id, "item");
  next.inventory[id] = (next.inventory[id] ?? 0) + count;
  return validate(next);
}

export function removeItem(state, id, count = 1) {
  if (!Number.isInteger(count) || count <= 0) throw new Error("count must be a positive whole number");
  const have = state.inventory[id] ?? 0;
  if (have < count) throw new Error(`not enough ${id}: have ${have}, need ${count}`);
  const next = structuredClone(state);
  if (have === count) delete next.inventory[id];
  else next.inventory[id] = have - count;
  return validate(next);
}

export function saveToStorage(storage, key, state) {
  const validated = validate(structuredClone(state));
  storage.setItem(key, JSON.stringify(validated));
  return validated;
}

export function loadFromStorage(storage, key) {
  const raw = storage.getItem(key);
  if (raw === null || raw === undefined) {
    return { state: emptyState(), status: "missing" };
  }
  try {
    const parsed = JSON.parse(raw);
    return { state: validate(parsed), status: "ok" };
  } catch (err) {
    return { state: emptyState(), status: "corrupted", error: err instanceof Error ? err.message : String(err) };
  }
}
