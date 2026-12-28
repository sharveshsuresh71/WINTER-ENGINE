// Scene serialization: a scene is JSON of entities and their components.
// Save and load round-trip exactly, and unknown component types are rejected
// at load time instead of silently dropped.
import type { World, EntityId, ComponentData } from "./ecs.js";

export const KNOWN_COMPONENTS: ReadonlySet<string> = new Set([
  "Name", "Transform", "Mesh", "Material", "Light", "Camera", "RigidBody", "Character", "Player", "Collider",
]);

/**
 * A component's schema. `entityFields` lists the fields that hold another entity's id, as dot
 * paths. A path ending in "[]" is an array of ids. The loader remaps these on load; it cannot
 * guess them from the data.
 */
export interface ComponentSchema {
  entityFields?: string[];
}

const registry = new Map<string, ComponentSchema>();

/** Registers a custom component type so scenes containing it can be saved and loaded. */
export function registerComponent(name: string, schema: ComponentSchema = {}): void {
  if (!name || typeof name !== "string") throw new TypeError("component name must be a non-empty string");
  if (KNOWN_COMPONENTS.has(name)) throw new Error(`"${name}" is a built-in component`);
  registry.set(name, { entityFields: [...(schema.entityFields ?? [])] });
}

export function unregisterComponent(name: string): void {
  registry.delete(name);
}

function isKnown(type: string): boolean {
  return KNOWN_COMPONENTS.has(type) || registry.has(type);
}

/** Calls fn(parent, key, id) for every entity-id slot the schema names in `data`. */
function forEachRefSlot(data: ComponentData, paths: string[], fn: (holder: any, key: string | number, id: unknown) => void) {
  for (const path of paths) {
    const isArray = path.endsWith("[]");
    const parts = (isArray ? path.slice(0, -2) : path).split(".");
    let holder: any = data;
    for (let i = 0; i < parts.length - 1 && holder; i++) holder = holder[parts[i]];
    if (!holder || typeof holder !== "object") continue;
    const key = parts[parts.length - 1];
    if (isArray) {
      const arr = holder[key];
      if (Array.isArray(arr)) arr.forEach((id, idx) => fn(arr, idx, id));
    } else if (key in holder) {
      fn(holder, key, holder[key]);
    }
  }
}

export interface SceneEntity {
  id: EntityId;
  components: Record<string, ComponentData>;
}

export interface Scene {
  format: "winter-scene";
  version: 1;
  entities: SceneEntity[];
}

export function serializeWorld(world: World): Scene {
  const entities: SceneEntity[] = [];
  for (const id of [...world.alive].sort((a, b) => a - b)) {
    const comps: Record<string, ComponentData> = {};
    for (const [type, store] of world.components) {
      if (store.has(id)) comps[type] = structuredClone(store.get(id)!);
    }
    entities.push({ id, components: comps });
  }
  return { format: "winter-scene", version: 1, entities };
}

/**
 * Checks a scene completely before anything is created. Throws on the first problem and
 * changes nothing, so a caller can validate, then clear its world, then load.
 */
export function validateScene(scene: unknown): asserts scene is Scene {
  const s = scene as Partial<Scene> | null | undefined;
  if (!s || s.format !== "winter-scene" || s.version !== 1) {
    throw new Error("Not a Winter scene (version 1).");
  }
  if (!Array.isArray(s.entities)) throw new Error("Scene entities must be an array.");
  const seen = new Set<EntityId>();
  for (const e of s.entities) {
    if (!e || typeof e.id !== "number" || !Number.isInteger(e.id)) {
      throw new Error("Scene entity has no integer id.");
    }
    if (seen.has(e.id)) throw new Error(`Scene entity id ${e.id} appears more than once.`);
    seen.add(e.id);
    if (!e.components || typeof e.components !== "object" || Array.isArray(e.components)) {
      throw new Error(`Scene entity ${e.id} has no components object.`);
    }
    for (const [type, data] of Object.entries(e.components)) {
      if (!isKnown(type)) throw new Error(`Unknown component "${type}" in scene`);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error(`Component "${type}" on entity ${e.id} is not an object.`);
      }
    }
  }
  // Every entity reference must name an entity in this scene. A dangling reference is an error
  // here, so the load fails before anything is created instead of leaving a stale id behind.
  for (const e of s.entities) {
    for (const [type, data] of Object.entries(e.components)) {
      const paths = registry.get(type)?.entityFields ?? [];
      if (paths.length === 0) continue;
      forEachRefSlot(structuredClone(data) as ComponentData, paths, (_h, key, id) => {
        if (id === undefined || id === null) return;
        if (typeof id !== "number" || !seen.has(id)) {
          throw new Error(`Entity ${e.id} component "${type}" references missing entity ${String(id)}.`);
        }
      });
    }
  }
}

/**
 * Loads a validated scene into the world. Validation runs first, so a malformed scene throws
 * before the world is touched. The world must already be empty of the entities it replaces.
 */
export function loadWorldFromScene(world: World, scene: Scene): Map<EntityId, EntityId> {
  validateScene(scene);
  const idMap = new Map<EntityId, EntityId>();
  const created: EntityId[] = [];
  try {
    for (const e of scene.entities) {
      const id = world.createEntity();
      created.push(id);
      idMap.set(e.id, id);
      for (const [type, data] of Object.entries(e.components)) {
        world.add(id, type, structuredClone(data));
      }
    }
    // Remap entity references to the new ids. Done after every entity exists, so forward
    // references resolve too.
    for (const e of scene.entities) {
      const newId = idMap.get(e.id)!;
      for (const type of Object.keys(e.components)) {
        const paths = registry.get(type)?.entityFields ?? [];
        if (paths.length === 0) continue;
        const stored = world.get(newId, type) as ComponentData;
        forEachRefSlot(stored, paths, (holder, key, id) => {
          if (typeof id === "number") holder[key] = idMap.get(id);
        });
      }
    }
  } catch (err) {
    // Roll back: remove every entity this call created, so a failed load leaves no partial world.
    for (const id of created) world.destroyEntity(id);
    throw err;
  }
  return idMap;
}
