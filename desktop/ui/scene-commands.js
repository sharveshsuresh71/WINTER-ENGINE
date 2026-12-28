// Editor command layer for the scene in state.scene. Every edit, from the user or from an AI client,
// goes through here so it gets the same validation, the same undo history and the same result shape.
// Pure JavaScript with no DOM access, so it runs in the editor and in Node tests.
// Each command returns { ok: true, scene } or { ok: false, error }. The input scene is never mutated.

const clone = (v) => JSON.parse(JSON.stringify(v));
const fail = (error) => ({ ok: false, error });
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x));

function findIndex(scene, id) {
  return scene.entities.findIndex((e) => e.id === id);
}

export function createEntity(scene, { name, parent = null, position = [0, 0, 0] }) {
  if (typeof name !== "string" || !name.trim()) return fail("name must be a non-empty string");
  if (!isVec(position, 3)) return fail("position must be three finite numbers");
  if (parent !== null && findIndex(scene, parent) < 0) return fail(`parent ${parent} does not exist`);
  const next = clone(scene);
  const id = next.nextId;
  next.entities.push({ id, name: name.trim(), parent, transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: {} });
  next.nextId = id + 1;
  return { ok: true, scene: next, id };
}

/** Deletes an entity and, to keep the hierarchy valid, its whole subtree. */
export function deleteEntity(scene, id) {
  if (findIndex(scene, id) < 0) return fail(`entity ${id} does not exist`);
  const doomed = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of scene.entities) {
      if (!doomed.has(e.id) && e.parent !== null && doomed.has(e.parent)) { doomed.add(e.id); grew = true; }
    }
  }
  const next = clone(scene);
  next.entities = next.entities.filter((e) => !doomed.has(e.id));
  return { ok: true, scene: next, removed: [...doomed] };
}

export function setTransform(scene, id, { position, rotation, scale }) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (position !== undefined && !isVec(position, 3)) return fail("position must be three finite numbers");
  if (scale !== undefined && !(isVec(scale, 3) && scale.every((x) => x > 0))) return fail("scale must be three positive numbers");
  if (rotation !== undefined && !isVec(rotation, 4)) return fail("rotation must be a quaternion of four numbers");
  const next = clone(scene);
  const t = next.entities[i].transform;
  if (position) t.position = position;
  if (rotation) t.rotation = rotation;
  if (scale) t.scale = scale;
  return { ok: true, scene: next };
}

export function setComponent(scene, id, type, data) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (typeof type !== "string" || !type.trim()) return fail("component type must be a non-empty string");
  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("component data must be an object");
  const next = clone(scene);
  next.entities[i].components[type] = clone(data);
  return { ok: true, scene: next };
}

export function removeComponent(scene, id, type) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (!(type in scene.entities[i].components)) return fail(`entity ${id} has no ${type} component`);
  const next = clone(scene);
  delete next.entities[i].components[type];
  return { ok: true, scene: next };
}

export function setMaterial(scene, id, { color, texture } = {}) {
  if (color !== undefined && !isVec(color, 3)) return fail("color must be three numbers from 0 to 1");
  if (color && !color.every((c) => c >= 0 && c <= 1)) return fail("color channels must be between 0 and 1");
  if (texture !== undefined && (typeof texture !== "string" || texture.includes(".."))) return fail("texture must be a project-relative path");
  return setComponent(scene, id, "Material", { ...(color ? { color } : {}), ...(texture ? { texture } : {}) });
}

export function setPhysics(scene, id, { shape, dynamic, mass = 1 }) {
  if (!["box", "sphere", "capsule"].includes(shape)) return fail("shape must be box, sphere or capsule");
  if (typeof dynamic !== "boolean") return fail("dynamic must be true or false");
  if (!(typeof mass === "number" && mass > 0)) return fail("mass must be a positive number");
  return setComponent(scene, id, "RigidBody", { shape, dynamic, mass });
}

export function setAnimation(scene, id, { clip, loop = true }) {
  if (typeof clip !== "string" || !clip.trim()) return fail("clip must be a non-empty string");
  return setComponent(scene, id, "Animation", { clip, loop: loop === true });
}

/** Hierarchy and selection. Selection is a separate value; the scene is unchanged by selecting. */
export function setSelection(scene, selection, id) {
  if (id === null) return { ok: true, selected: null };
  if (findIndex(scene, id) < 0) return fail(`entity ${id} does not exist`);
  return { ok: true, selected: id };
}

/**
 * Undo and redo for every edit. The same history records edits from the user and from AI clients, so
 * undo reverts the most recent change regardless of who made it. `source` is shown in the log.
 */
export class CommandHistory {
  constructor(initial, limit = 200) {
    this.scene = clone(initial);
    this.past = [];
    this.future = [];
    this.limit = limit;
    this.log = [];
  }

  /** Applies a command result (from one of the functions above). Returns the same result shape. */
  commit(result, source = "user", label = "") {
    if (!result.ok) return result;
    this.past.push({ scene: this.scene, source, label });
    if (this.past.length > this.limit) this.past.shift();
    this.scene = result.scene;
    this.future = [];
    this.log.push({ source, label });
    return { ok: true, scene: this.scene, id: result.id };
  }

  undo() {
    const prev = this.past.pop();
    if (!prev) return { ok: false, error: "nothing to undo" };
    this.future.push({ scene: this.scene, source: prev.source, label: prev.label });
    this.scene = prev.scene;
    return { ok: true, scene: this.scene, undid: prev.label, source: prev.source };
  }

  redo() {
    const next = this.future.pop();
    if (!next) return { ok: false, error: "nothing to redo" };
    this.past.push({ scene: this.scene, source: next.source, label: next.label });
    this.scene = next.scene;
    return { ok: true, scene: this.scene, redid: next.label, source: next.source };
  }

  canUndo() { return this.past.length > 0; }
  canRedo() { return this.future.length > 0; }
}
