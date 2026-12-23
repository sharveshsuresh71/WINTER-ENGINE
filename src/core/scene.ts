// Scene serialization: a scene is JSON of entities and their components.
// Save and load round-trip exactly, and unknown component types are rejected
// at load time instead of silently dropped.
import type { World, EntityId, ComponentData } from "./ecs.js";

export const KNOWN_COMPONENTS: ReadonlySet<string> = new Set([
  "Name", "Transform", "Mesh", "Material", "Light", "Camera", "RigidBody", "Character", "Player", "Collider",
]);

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

export function loadWorldFromScene(world: World, scene: Scene): Map<EntityId, EntityId> {
  if (scene?.format !== "winter-scene" || scene.version !== 1) {
    throw new Error("Not a Winter scene (version 1).");
  }
  const idMap = new Map<EntityId, EntityId>();
  for (const e of scene.entities) {
    const id = world.createEntity();
    idMap.set(e.id, id);
    for (const [type, data] of Object.entries(e.components)) {
      if (!KNOWN_COMPONENTS.has(type)) throw new Error(`Unknown component "${type}" in scene`);
      world.add(id, type, structuredClone(data));
    }
  }
  return idMap;
}
