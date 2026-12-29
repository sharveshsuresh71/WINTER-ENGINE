/** Creates a registry, plus a close function the engine calls from destroy(). */
export function createServiceRegistry() {
    const byName = new Map();
    let closed = false;
    const registry = {
        register(name, service) {
            if (closed)
                throw new Error("services cannot be registered after the engine is destroyed");
            if (typeof name !== "string" || name.trim() === "")
                throw new TypeError("service name must be a non-empty string");
            if (service === undefined || service === null)
                throw new TypeError(`service "${name}" must not be null or undefined`);
            if (byName.has(name))
                throw new Error(`service "${name}" is already registered`);
            byName.set(name, service);
            return service;
        },
        get(name) {
            if (!byName.has(name))
                throw new Error(`no service named "${name}" is registered`);
            return byName.get(name);
        },
        has(name) {
            return byName.has(name);
        },
        names() {
            return [...byName.keys()];
        },
    };
    function close() {
        closed = true;
        const errors = [];
        for (const service of [...byName.values()].reverse()) {
            const disposable = service;
            if (typeof disposable.dispose === "function") {
                try {
                    disposable.dispose();
                }
                catch (e) {
                    errors.push(e);
                }
            }
        }
        byName.clear();
        return errors;
    }
    return { registry, close };
}
