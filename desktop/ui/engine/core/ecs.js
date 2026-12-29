export class World {
    constructor() {
        this.nextId = 1;
        this.components = new Map();
        this.systems = [];
        this.alive = new Set();
    }
    createEntity(name = "") {
        const id = this.nextId++;
        this.alive.add(id);
        this.add(id, "Name", { name });
        return id;
    }
    destroyEntity(id) {
        if (!this.alive.delete(id))
            return;
        for (const store of this.components.values())
            store.delete(id);
    }
    add(id, type, data = {}) {
        if (!this.alive.has(id))
            throw new Error(`Entity ${id} does not exist`);
        let store = this.components.get(type);
        if (!store) {
            store = new Map();
            this.components.set(type, store);
        }
        store.set(id, data);
        return data;
    }
    get(id, type) {
        return this.components.get(type)?.get(id);
    }
    has(id, type) {
        return this.components.get(type)?.has(id) ?? false;
    }
    remove(id, type) {
        this.components.get(type)?.delete(id);
    }
    query(...types) {
        if (types.length === 0)
            return [];
        const [first, ...rest] = types;
        const store = this.components.get(first);
        if (!store)
            return [];
        const out = [];
        for (const id of store.keys()) {
            if (rest.every(t => this.components.get(t)?.has(id)))
                out.push(id);
        }
        return out;
    }
    addSystem(name, update) {
        this.systems.push({ name, update });
    }
    update(dt) {
        for (const s of this.systems) {
            try {
                s.update(this, dt);
            }
            catch (err) {
                throw new Error(`System "${s.name}" failed: ${err.message}`);
            }
        }
    }
}
