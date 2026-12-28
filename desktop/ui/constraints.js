// Constraint authoring logic for the editor inspector. Pure JavaScript with no DOM access, so it
// runs in the editor and in Node tests (test/editor-constraints.test.js).
//
// Scene schema, exactly what desktop-electron/backend/project.cjs validateConstraint accepts:
//   entity.constraint = { kind: "hinge",    target: <entity id>, anchor: [x,y,z], axis: [x,y,z], limits?: [min,max] }
//   entity.constraint = { kind: "distance", target: <entity id>, anchorA: [x,y,z], anchorB: [x,y,z], minDistance?, maxDistance? }
// `target` is the integer id of another entity that has a body. Anchors and axes are world space;
// physics entities must be at the root of the hierarchy, so an entity's transform position is its
// world position. Hinge limits are radians in the scene file; the inspector shows degrees and
// converts here so the file format never changes.

export const KINDS = ["hinge", "distance"];
export const DEG = Math.PI / 180;
const RAD_PRECISION = 6;

const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));
const round = (v, p) => Number(v.toFixed(p));

/** Every entity in the scene that has a rigid body. */
export function bodyEntities(scene) {
  return scene.entities.filter((e) => e.body).map((e) => ({ id: e.id, name: e.name }));
}

/** Entities the given entity may be constrained to: any other entity with a body. */
export function constraintTargets(scene, entity) {
  return bodyEntities(scene).filter((t) => t.id !== entity.id);
}

/** True when at least one other body exists to join. */
export function canConstrain(scene, entity) {
  return constraintTargets(scene, entity).length > 0;
}

/**
 * A new constraint of `kind` on `entity`, with defaults that work: the anchor sits at the entity's
 * body centre, a hinge turns about Y, and a distance constraint joins the two body centres at the
 * distance they already have (Jolt keeps the creation distance when both limits are omitted).
 * `target` is the first other body entity, or null when the scene has none — the caller must pick
 * a target before the constraint can be applied.
 */
export function defaultConstraint(scene, entity, kind, target) {
  if (!KINDS.includes(kind)) return { ok: false, error: `constraint kind must be ${KINDS.join(" or ")}` };
  if (!entity.body) return { ok: false, error: "a constraint needs a body on the same entity" };
  const targets = constraintTargets(scene, entity);
  const t = target !== undefined && target !== null ? targets.find((x) => x.id === target) : targets[0];
  if (!t) return { ok: false, error: "add a second body first: a constraint joins two bodies" };
  const targetEntity = scene.entities.find((e) => e.id === t.id);
  const mine = entity.transform.position;
  const theirs = targetEntity.transform.position;
  if (kind === "hinge") {
    return { ok: true, constraint: { kind, target: t.id, anchor: [...mine], axis: [0, 1, 0] } };
  }
  return {
    ok: true,
    constraint: { kind, target: t.id, anchorA: [...mine], anchorB: [...theirs] },
  };
}

/**
 * Validates the constraint on one entity against the whole scene, mirroring the backend rules so
 * the inspector can refuse bad input before it reaches save. Returns { ok } or { ok: false, error }.
 */
export function validateConstraint(scene, entity) {
  const c = entity.constraint;
  if (!c || typeof c !== "object") return { ok: true };
  if (!entity.body) return { ok: false, error: "a constraint needs a body on the same entity" };
  if (!KINDS.includes(c.kind)) return { ok: false, error: "constraint kind must be hinge or distance" };
  if (!Number.isInteger(c.target)) return { ok: false, error: "constraint target must be an entity id" };
  if (c.target === entity.id) return { ok: false, error: "an entity cannot be constrained to itself" };
  const target = scene.entities.find((e) => e.id === c.target);
  if (!target) return { ok: false, error: `constraint target ${c.target} does not exist` };
  if (!target.body) return { ok: false, error: `constraint target "${target.name}" has no body` };
  if (c.kind === "hinge") {
    if (!isVec3(c.anchor)) return { ok: false, error: "hinge anchor must be three finite numbers" };
    if (!isVec3(c.axis)) return { ok: false, error: "hinge axis must be three finite numbers" };
    const len = Math.hypot(c.axis[0], c.axis[1], c.axis[2]);
    if (!(len > 1e-9)) return { ok: false, error: "hinge axis must not be the zero vector" };
    if (c.limits !== undefined) {
      if (!Array.isArray(c.limits) || c.limits.length !== 2 || !c.limits.every((x) => typeof x === "number" && Number.isFinite(x))) {
        return { ok: false, error: "hinge limits must be [min, max] numbers" };
      }
      if (c.limits[0] > c.limits[1]) return { ok: false, error: "hinge limits must have min <= max" };
    }
  } else {
    if (!isVec3(c.anchorA)) return { ok: false, error: "distance anchorA must be three finite numbers" };
    if (!isVec3(c.anchorB)) return { ok: false, error: "distance anchorB must be three finite numbers" };
    if (c.minDistance !== undefined && !(typeof c.minDistance === "number" && Number.isFinite(c.minDistance) && c.minDistance >= 0)) {
      return { ok: false, error: "minDistance must be a finite number >= 0" };
    }
    if (c.maxDistance !== undefined && !(typeof c.maxDistance === "number" && Number.isFinite(c.maxDistance) && c.maxDistance >= (c.minDistance ?? 0))) {
      return { ok: false, error: "maxDistance must be >= minDistance" };
    }
  }
  return { ok: true };
}

/** Whole-scene check used before save: every entity's constraint must be valid on its own. */
export function validateSceneConstraints(scene) {
  for (const e of scene.entities) {
    const r = validateConstraint(scene, e);
    if (!r.ok) return { ok: false, error: `entity ${e.id}: ${r.error}` };
  }
  return { ok: true };
}

/**
 * Removes constraints that can no longer be valid: those whose target was deleted, and those left
 * on an entity whose body was removed (the backend refuses both). Mutates the scene and returns the
 * list of entity ids whose constraint was cleared, so the caller can log it.
 */
export function pruneConstraints(scene, removedIds = null) {
  const pruned = [];
  const gone = removedIds instanceof Set ? removedIds : new Set(removedIds || []);
  for (const e of scene.entities) {
    if (!e.constraint) continue;
    const targetGone = gone.has(e.constraint.target);
    const bodyGone = !e.body;
    if (targetGone || bodyGone) {
      e.constraint = null;
      pruned.push(e.id);
    }
  }
  return pruned;
}

/**
 * Degrees (inspector) to the radians the scene file stores. Both fields empty means "no limits"
 * (undefined, the field is omitted from the scene). Filling in one side only is an error: Jolt
 * limits are a pair, and half a limit is almost always a mistake.
 */
export function degreesToRadians(min, max) {
  const hasMin = min !== null && min !== "" && min !== undefined;
  const hasMax = max !== null && max !== "" && max !== undefined;
  if (!hasMin && !hasMax) return undefined;
  if (hasMin !== hasMax) throw new Error("enter both hinge limits, or leave both empty for no limits");
  const lo = round(Number(min) * DEG, RAD_PRECISION);
  const hi = round(Number(max) * DEG, RAD_PRECISION);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new Error("hinge limits must be finite numbers");
  if (lo > hi) throw new Error("hinge limits must have min <= max");
  return [lo, hi];
}

/** Radians from the scene file to degrees for the inspector. Missing limits give empty strings. */
export function radiansToDegrees(limits) {
  if (!Array.isArray(limits) || limits.length !== 2) return { min: "", max: "" };
  return { min: String(round(limits[0] / DEG, 1)), max: String(round(limits[1] / DEG, 1)) };
}

/** A flat list of every constraint in the scene, for the physics diagnostics panel. */
export function listConstraints(scene) {
  const nameOf = (id) => scene.entities.find((e) => e.id === id)?.name ?? `#${id}`;
  return scene.entities
    .filter((e) => e.constraint)
    .map((e) => ({
      entityId: e.id,
      entityName: e.name,
      kind: e.constraint.kind,
      target: e.constraint.target,
      targetName: nameOf(e.constraint.target),
    }));
}