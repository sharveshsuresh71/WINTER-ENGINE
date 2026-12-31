// Editor command layer for the scene in state.scene. Every edit, from the user or from an AI client,
// goes through here so it gets the same validation, the same undo history and the same result shape.
// Pure JavaScript with no DOM access, so it runs in the editor and in Node tests.
// Each command returns { ok: true, scene } or { ok: false, error }. The input scene is never mutated.
//
// THE SCHEMA IS THE BACKEND'S SCHEMA. A scene entity carries its components as TOP-LEVEL fields
// (e.mesh, e.texture, e.material, e.body, e.character, e.terrain, e.animation, e.constraint), which is
// what desktop-electron/backend/project.cjs validates and what src/game/runtime/play-session.ts and
// desktop-electron/player/player.js read. Earlier versions of this file wrote a `components` map
// instead; nothing in the engine or the backend reads that shape, so every edit made through this
// module was silently ignored by the engine. The validators below mirror project.cjs so what this
// module accepts is what the backend will accept on save.

const clone = (v) => JSON.parse(JSON.stringify(v));
const fail = (error) => ({ ok: false, error });
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x));
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isPositive = (v) => isNum(v) && v > 0;

// World memory manager: tracks entity resources (meshes, textures, animations) so they can be
// disposed when scenes unload or entities are deleted. Imported here so the editor's command layer
// participates in resource lifecycle management. The same WorldMemoryManager singleton is shared
// with the rest of the engine.
import { worldMemory } from "./engine/core/world-memory-manager.js";

// Register a mesh/texture/animation resource for a scene entity when it is assigned.
// If the scene isn't tracked yet, skip registration rather than failing — the memory manager is
// optional bookkeeping, not a hard requirement for command execution.
function registerEntityResource(sceneId, entityId, resourceId, dispose) {
  if (!resourceId) return;
  try {
    worldMemory.registerResource("scene", resourceId, dispose);
  } catch {
    // Scene doesn't exist yet; skip registration.
  }
}

// Dispose all resources owned by an entity when it is deleted.
function disposeEntityResources(sceneId, entity) {
  const resourceIds = [];
  if (entity.mesh) resourceIds.push(`mesh:${entity.mesh}`);
  if (entity.texture) resourceIds.push(`texture:${entity.texture}`);
  if (entity.animation) resourceIds.push(`animation:${entity.animation}`);
  for (const rid of resourceIds) {
    worldMemory.releaseRef(rid);
  }
}

// The entity fields the backend recognises. Anything else is refused rather than written, so this
// module can never create a field the engine will ignore. Mirrors validateScene in project.cjs.
const SCENE_FIELDS = [
  "mesh", "texture", "material", "body", "character", "terrain", "animation", "constraint", "audio", "enemy",
];

// Mirrors project.cjs: DISPLAY_TEXTURE_EXTS.
const DISPLAY_TEXTURE_EXTS = ["png", "jpg", "jpeg", "webp"];

function findIndex(scene, id) {
  return scene.entities.findIndex((e) => e.id === id);
}

/** A project-relative path under assets/ with one of the given extensions. */
function assetPath(v, exts, name) {
  if (typeof v !== "string" || !v.startsWith("assets/") || v.includes("..")) {
    return `${name} must be a project-relative path under assets/`;
  }
  const ext = v.split(".").pop().toLowerCase();
  if (!exts.includes(ext)) return `${name} must end in .${exts.join(", .")}`;
  return null;
}

export function createEntity(scene, { name, parent = null, position = [0, 0, 0] }) {
  if (typeof name !== "string" || !name.trim()) return fail("name must be a non-empty string");
  if (name.trim().length > 128) return fail("name must be at most 128 characters");
  if (!isVec(position, 3)) return fail("position must be three finite numbers");
  if (parent !== null && findIndex(scene, parent) < 0) return fail(`parent ${parent} does not exist`);
  const next = clone(scene);
  const id = next.nextId;
  next.entities.push({ id, name: name.trim(), parent, transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, });
  next.nextId = id + 1;
  return { ok: true, scene: next, id };
}

// Register mesh resources when an entity gets a mesh component assigned.
export function setMesh(scene, id, mesh) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  const next = clone(scene);
  const e = next.entities[i];
  const prevMesh = e.mesh;
  e.mesh = mesh;
  // Register the new mesh resource if it changed.
  if (mesh && mesh !== prevMesh) {
    registerEntityResource("scene", `mesh:${mesh}`, mesh, () => {
      // Dispose callback: no GL resources to free here (meshes are parsed data), but the hook
      // exists for future GPU resource tracking.
    });
  }
  return { ok: true, scene: next };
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
  // Dispose resources owned by deleted entities.
  for (const e of doomed) {
    const entity = scene.entities.find((ent) => ent.id === e);
    if (!entity) continue;
    if (entity.mesh) worldMemory.releaseRef(`mesh:${entity.mesh}`);
    if (entity.texture) worldMemory.releaseRef(`texture:${entity.texture}`);
    if (entity.animation) worldMemory.releaseRef(`animation:${entity.animation}`);
  }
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

/**
 * Sets one top-level scene field on an entity. Only the fields the backend recognises are allowed;
 * an unknown field is refused so the editor can never write something the engine would ignore.
 */
export function setComponent(scene, id, type, data) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (typeof type !== "string" || !type.trim()) return fail("component type must be a non-empty string");
  if (!SCENE_FIELDS.includes(type)) {
    return fail(`unknown component "${type}"; the scene schema accepts ${SCENE_FIELDS.join(", ")}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return fail("component data must be an object");
  // Route through the typed command so every field gets its own validation, not a shape check here.
  return applyField(scene, id, type, data);
}

/** Removes a top-level scene field. */
export function removeComponent(scene, id, type) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (!SCENE_FIELDS.includes(type)) return fail(`unknown component "${type}"`);
  if (!(type in scene.entities[i])) return fail(`entity ${id} has no ${type}`);
  const next = clone(scene);
  delete next.entities[i][type];
  return { ok: true, scene: next };
}

function applyField(scene, id, type, data) {
  switch (type) {
    case "mesh": return setMesh(scene, id, data.path ?? data);
    case "texture": return setTexture(scene, id, data.path ?? data);
    case "material": return setMaterial(scene, id, data);
    case "body": return setPhysics(scene, id, data);
    case "character": return setCharacter(scene, id, data);
    case "terrain": return setTerrain(scene, id, data);
    case "animation": return setAnimation(scene, id, data);
    default: {
      const next = clone(scene);
      next.entities[i] = { ...next.entities[i], [type]: clone(data) };
      return { ok: true, scene: next };
    }
  }
}

export function setTexture(scene, id, path) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  const err = assetPath(path, DISPLAY_TEXTURE_EXTS, "texture");
  if (err) return fail(err);
  const next = clone(scene);
  next.entities[i].texture = path;
  return { ok: true, scene: next };
}

/** Mirrors environment.cjs normalizeMaterial: color 0..1, metallic 0..1, roughness 0..1, emissive 0..10. */
export function setMaterial(scene, id, { color, metallic, roughness, emissive } = {}) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  const next = clone(scene);
  const current = next.entities[i].material ?? { color: [1, 1, 1], metallic: 0, roughness: 1, emissive: [0, 0, 0] };
  const merged = {
    color: color ?? current.color,
    metallic: metallic ?? current.metallic,
    roughness: roughness ?? current.roughness,
    emissive: emissive ?? current.emissive,
  };
  if (!isVec(merged.color, 3)) return fail("color must be three numbers");
  if (!merged.color.every((c) => c >= 0 && c <= 1)) return fail("color channels must be between 0 and 1");
  if (!isVec(merged.emissive, 3)) return fail("emissive must be three numbers");
  if (!merged.emissive.every((c) => c >= 0 && c <= 10)) return fail("emissive channels must be between 0 and 10");
  if (!(isNum(merged.metallic) && merged.metallic >= 0 && merged.metallic <= 1)) return fail("metallic must be between 0 and 1");
  if (!(isNum(merged.roughness) && merged.roughness >= 0 && merged.roughness <= 1)) return fail("roughness must be between 0 and 1");
  next.entities[i].material = merged;
  return { ok: true, scene: next };
}

/**
 * Sets the rigid body. The backend wants `motion` (static | dynamic | kinematic), not `dynamic`;
 * a boolean `dynamic` is accepted and mapped so existing callers keep working. Shape determines the
 * required extents: box needs halfExtents, sphere a radius, capsule a radius and halfHeight.
 */
export function setPhysics(scene, id, { shape, dynamic, motion, mass = 1, halfExtents, radius, halfHeight }) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (!["box", "sphere", "capsule"].includes(shape)) return fail("shape must be box, sphere or capsule");
  let mode;
  if (motion !== undefined) {
    if (!["static", "dynamic", "kinematic"].includes(motion)) return fail("motion must be static, dynamic or kinematic");
    mode = motion;
  } else {
    if (typeof dynamic !== "boolean") return fail("dynamic must be true or false");
    mode = dynamic ? "dynamic" : "static";
  }
  if (!(typeof mass === "number" && mass > 0)) return fail("mass must be a positive number");
  const body = { motion: mode, shape, mass };
  if (shape === "box") {
    if (!(isVec(halfExtents, 3) && halfExtents.every((x) => x > 0))) return fail("box needs three positive halfExtents");
    body.halfExtents = halfExtents;
  } else if (shape === "sphere") {
    if (!isPositive(radius)) return fail("sphere needs a positive radius");
    body.radius = radius;
  } else {
    if (!isPositive(radius)) return fail("capsule needs a positive radius");
    if (!isNum(halfHeight) || halfHeight < 0) return fail("capsule needs a halfHeight >= 0");
    body.radius = radius;
    body.halfHeight = halfHeight;
  }
  // Physics entities must sit at the root of the hierarchy (project.cjs validatePhysics).
  const parent = scene.entities[i].parent;
  if (parent !== null && parent !== undefined) {
    const next = clone(scene);
    next.entities[i].body = body;
    next.entities[i].parent = null;
    return { ok: true, scene: next, reparentedFrom: parent };
  }
  const next = clone(scene);
  next.entities[i].body = body;
  return { ok: true, scene: next };
}

/** Sets the character controller (project.cjs validateCharacter: radius, halfHeight, moveSpeed, jumpSpeed). */
export function setCharacter(scene, id, { radius, halfHeight, moveSpeed, jumpSpeed }) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  const current = scene.entities[i].character ?? {};
  const next = {
    radius: radius ?? current.radius,
    halfHeight: halfHeight ?? current.halfHeight,
    moveSpeed: moveSpeed ?? current.moveSpeed,
    jumpSpeed: jumpSpeed ?? current.jumpSpeed,
  };
  if (!isPositive(next.radius)) return fail("character needs a positive radius");
  if (!isNum(next.halfHeight) || next.halfHeight < 0) return fail("character needs a halfHeight >= 0");
  if (!isPositive(next.moveSpeed)) return fail("character moveSpeed must be positive");
  if (!isPositive(next.jumpSpeed)) return fail("character jumpSpeed must be positive");
  const out = clone(scene);
  out.entities[i].character = next;
  return { ok: true, scene: out };
}

/** Sets the terrain (project.cjs validateTerrain). */
export function setTerrain(scene, id, { size, resolution, height, seed }) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  if (!isVec(size, 2)) return fail("terrain size must be two finite numbers");
  if (!size.every((v) => v > 0 && v <= 10000)) return fail("terrain size must be above 0 and at most 10000 metres");
  if (!(Number.isInteger(resolution) && resolution >= 2 && resolution <= 256)) return fail("terrain resolution must be between 2 and 256");
  if (!isNum(height) || height <= 0 || height > 1000) return fail("terrain height must be above 0 and at most 1000 metres");
  const terrain = { size: [...size], resolution, height };
  if (seed !== undefined) {
    if (!isNum(seed)) return fail("terrain seed must be a number");
    terrain.seed = seed;
  }
  const out = clone(scene);
  out.entities[i].terrain = terrain;
  return { ok: true, scene: out };
}

/**
 * Sets the animation. project.cjs validateAnimation requires BOTH a skeleton and a clip, each an
 * assets/*.ozz path, and the entity must have a mesh. An earlier version wrote only `{ clip, loop }`
 * and a `components` entry, so the backend refused it and nothing played it.
 */
export function setAnimation(scene, id, { skeleton, clip }) {
  const i = findIndex(scene, id);
  if (i < 0) return fail(`entity ${id} does not exist`);
  for (const [name, value] of [["skeleton", skeleton], ["clip", clip]]) {
    if (typeof value !== "string" || !value.trim()) return fail(`${name} must be a non-empty string`);
    const err = assetPath(value, ["ozz"], name);
    if (err) return fail(err);
  }
  if (!scene.entities[i].mesh) return fail("an animation needs a mesh on the same entity");
  const next = clone(scene);
  next.entities[i].animation = { skeleton, clip };
  return { ok: true, scene: next };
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
