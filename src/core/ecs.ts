// Entity/component world. Entities are integer ids; components are plain
// JSON-serializable objects keyed by component type name.
export type EntityId = number;
export type ComponentData = Record<string, unknown>;
export type SystemUpdate = (world: World, dt: number) => void;

export interface System {
  name: string;
  update: SystemUpdate;
}

export class World {
  nextId = 1;
  components = new Map<string, Map<EntityId, ComponentData>>();
  systems: System[] = [];
  alive = new Set<EntityId>();

  createEntity(name = ""): EntityId {
    const id = this.nextId++;
    this.alive.add(id);
    this.add(id, "Name", { name });
    return id;
  }

  destroyEntity(id: EntityId): void {
    if (!this.alive.delete(id)) return;
    for (const store of this.components.values()) store.delete(id);
  }

  add<T extends ComponentData>(id: EntityId, type: string, data: T = {} as T): T {
    if (!this.alive.has(id)) throw new Error(`Entity ${id} does not exist`);
    let store = this.components.get(type);
    if (!store) {
      store = new Map();
      this.components.set(type, store);
    }
    store.set(id, data);
    return data;
  }

  get<T extends ComponentData = ComponentData>(id: EntityId, type: string): T | undefined {
    return this.components.get(type)?.get(id) as T | undefined;
  }

  has(id: EntityId, type: string): boolean {
    return this.components.get(type)?.has(id) ?? false;
  }

  remove(id: EntityId, type: string): void {
    this.components.get(type)?.delete(id);
  }

  query(...types: string[]): EntityId[] {
    if (types.length === 0) return [];
    const [first, ...rest] = types;
    const store = this.components.get(first);
    if (!store) return [];
    const out: EntityId[] = [];
    for (const id of store.keys()) {
      if (rest.every(t => this.components.get(t)?.has(id))) out.push(id);
    }
    return out;
  }

  addSystem(name: string, update: SystemUpdate): void {
    this.systems.push({ name, update });
  }

  update(dt: number): void {
    for (const s of this.systems) {
      try {
        s.update(this, dt);
      } catch (err) {
        throw new Error(`System "${s.name}" failed: ${(err as Error).message}`);
      }
    }
  }
}
