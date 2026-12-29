import type { World, EntityId, ComponentData } from "./ecs.js";
export declare const KNOWN_COMPONENTS: ReadonlySet<string>;
export interface SceneEntity {
    id: EntityId;
    components: Record<string, ComponentData>;
}
export interface Scene {
    format: "winter-scene";
    version: 1;
    entities: SceneEntity[];
}
export declare function serializeWorld(world: World): Scene;
export declare function loadWorldFromScene(world: World, scene: Scene): Map<EntityId, EntityId>;
