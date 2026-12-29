export type EntityId = number;
export type ComponentData = Record<string, unknown>;
export type SystemUpdate = (world: World, dt: number) => void;
export interface System {
    name: string;
    update: SystemUpdate;
}
export declare class World {
    nextId: number;
    components: Map<string, Map<number, ComponentData>>;
    systems: System[];
    alive: Set<number>;
    createEntity(name?: string): EntityId;
    destroyEntity(id: EntityId): void;
    add<T extends ComponentData>(id: EntityId, type: string, data?: T): T;
    get<T extends ComponentData = ComponentData>(id: EntityId, type: string): T | undefined;
    has(id: EntityId, type: string): boolean;
    remove(id: EntityId, type: string): void;
    query(...types: string[]): EntityId[];
    addSystem(name: string, update: SystemUpdate): void;
    update(dt: number): void;
}
