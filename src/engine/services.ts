// Named services a host attaches to an engine (for example a generation backend).
//
// Services are plain values. A service that has a dispose() method is disposed by engine.destroy(),
// after the engine's own owned resources, in reverse registration order. Registration is refused once
// the engine is destroyed, and a name can be registered only once.
export interface ServiceRegistry {
  /** Registers a service under a name. Throws if the name is taken or the service is null or undefined. Returns the service. */
  register<T>(name: string, service: T): T;
  /** Returns the service registered under the name. Throws if there is none. */
  get<T>(name: string): T;
  /** True if a service is registered under the name. */
  has(name: string): boolean;
  /** Names of the registered services, in registration order. */
  names(): string[];
}

/** Creates a registry, plus a close function the engine calls from destroy(). */
export function createServiceRegistry(): { registry: ServiceRegistry; close(): unknown[] } {
  const byName = new Map<string, unknown>();
  let closed = false;

  const registry: ServiceRegistry = {
    register<T>(name: string, service: T): T {
      if (closed) throw new Error("services cannot be registered after the engine is destroyed");
      if (typeof name !== "string" || name.trim() === "") throw new TypeError("service name must be a non-empty string");
      if (service === undefined || service === null) throw new TypeError(`service "${name}" must not be null or undefined`);
      if (byName.has(name)) throw new Error(`service "${name}" is already registered`);
      byName.set(name, service);
      return service;
    },
    get<T>(name: string): T {
      if (!byName.has(name)) throw new Error(`no service named "${name}" is registered`);
      return byName.get(name) as T;
    },
    has(name: string): boolean {
      return byName.has(name);
    },
    names(): string[] {
      return [...byName.keys()];
    },
  };

  function close(): unknown[] {
    closed = true;
    const errors: unknown[] = [];
    for (const service of [...byName.values()].reverse()) {
      const disposable = service as { dispose?: unknown };
      if (typeof disposable.dispose === "function") {
        try {
          (disposable as { dispose(): void }).dispose();
        } catch (e) {
          errors.push(e);
        }
      }
    }
    byName.clear();
    return errors;
  }

  return { registry, close };
}
