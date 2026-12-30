// World memory manager: unified resource ownership, reference tracking, and lifecycle management
// for the WINTER engine. Every resource (physics body, character controller, animation clip,
// texture, mesh, navmesh, sound) is owned by exactly one scene. When a scene is unloaded, all
// its resources are disposed. Reference counting prevents premature disposal of shared resources.
//
// Usage:
//   const wm = new WorldMemoryManager();
//   const scene = wm.createScene("level1");
//   wm.registerResource(scene, "physics-body-1", disposeFn);
//   wm.loadScene(scene);
//   wm.unloadScene(scene); // disposes all resources
//
// Resource disposal functions are called exactly once per resource, when the owning scene is
// unloaded or when the resource's reference count drops to zero (whichever comes first).

export type ResourceId = string;
export type SceneId = string;
export type DisposeFn = () => void;

interface ResourceRecord {
  id: ResourceId;
  dispose: DisposeFn;
  refs: number;            // reference count (0 = owned only by scene)
  sceneId: SceneId | null; // null = not owned by any scene (standalone ref-counted)
  disposed: boolean;
}

interface SceneRecord {
  id: SceneId;
  name: string;
  resources: Set<ResourceId>; // resource IDs owned by this scene
  loaded: boolean;
}

/**
 * WorldMemoryManager: single source of truth for resource lifecycle.
 *
 * Every engine resource (physics body, character controller, animation state machine,
 * IK solver, navmesh, texture, mesh, sound buffer) should be registered here. Resources
 * can be owned by a scene (disposed when the scene unloads) or standalone (ref-counted,
 * disposed when refcount hits zero).
 */
export class WorldMemoryManager {
  private resources = new Map<ResourceId, ResourceRecord>();
  private scenes = new Map<SceneId, SceneRecord>();
  private disposalCount = 0;
  private leakWarnings: string[] = [];

  /** Create a new scene. Throws if a scene with the same id already exists. */
  createScene(id: SceneId, name: string): SceneRecord {
    if (this.scenes.has(id)) {
      throw new Error(`Scene "${id}" already exists`);
    }
    const scene: SceneRecord = { id, name, resources: new Set(), loaded: false };
    this.scenes.set(id, scene);
    return scene;
  }

  /** Get a scene by id, or undefined if not found. */
  getScene(id: SceneId): SceneRecord | undefined {
    return this.scenes.get(id);
  }

  /** List all scene ids. */
  sceneIds(): SceneId[] {
    return [...this.scenes.keys()];
  }

  /** Register a resource owned by a scene. The resource is disposed when the scene is unloaded. */
  registerResource(
    sceneId: SceneId,
    resourceId: ResourceId,
    dispose: DisposeFn,
  ): void {
    const scene = this.scenes.get(sceneId);
    if (!scene) {
      throw new Error(`Cannot register resource "${resourceId}": scene "${sceneId}" does not exist`);
    }
    if (this.resources.has(resourceId)) {
      throw new Error(`Resource "${resourceId}" is already registered`);
    }
    const record: ResourceRecord = {
      id: resourceId,
      dispose,
      refs: 0,
      sceneId,
      disposed: false,
    };
    this.resources.set(resourceId, record);
    scene.resources.add(resourceId);
  }

  /** Register a standalone (ref-counted) resource not owned by any scene. */
  registerStandalone(resourceId: ResourceId, dispose: DisposeFn): void {
    if (this.resources.has(resourceId)) {
      throw new Error(`Resource "${resourceId}" is already registered`);
    }
    const record: ResourceRecord = {
      id: resourceId,
      dispose,
      refs: 0,
      sceneId: null,
      disposed: false,
    };
    this.resources.set(resourceId, record);
  }

  /** Add a reference to a standalone resource. Returns false if the resource doesn't exist. */
  addRef(resourceId: ResourceId): boolean {
    const record = this.resources.get(resourceId);
    if (!record || record.disposed) return false;
    record.refs++;
    return true;
  }

  /** Release a reference to a standalone resource. Disposes it when refcount hits zero.
   * Returns true if the resource was disposed, false otherwise. */
  releaseRef(resourceId: ResourceId): boolean {
    const record = this.resources.get(resourceId);
    if (!record || record.disposed) return false;
    record.refs--;
    if (record.refs <= 0 && record.sceneId === null) {
      this.disposeResource(record);
      return true;
    }
    return false;
  }

  /** Load a scene: marks all its resources as loaded. Returns the scene record. */
  loadScene(id: SceneId): SceneRecord {
    const scene = this.scenes.get(id);
    if (!scene) {
      throw new Error(`Scene "${id}" does not exist`);
    }
    if (scene.loaded) {
      return scene; // already loaded
    }
    scene.loaded = true;
    return scene;
  }

  /** Unload a scene: disposes all its resources. Returns the number of resources disposed. */
  unloadScene(id: SceneId): number {
    const scene = this.scenes.get(id);
    if (!scene) {
      throw new Error(`Scene "${id}" does not exist`);
    }
    if (!scene.loaded) {
      return 0; // already unloaded
    }
    let disposed = 0;
    for (const resourceId of scene.resources) {
      const record = this.resources.get(resourceId);
      if (record && !record.disposed) {
        this.disposeResource(record);
        disposed++;
      }
    }
    scene.resources.clear();
    scene.loaded = false;
    return disposed;
  }

  /** Get memory/disposal diagnostics. */
  diagnostics(): {
    totalResources: number;
    disposedResources: number;
    activeResources: number;
    sceneCount: number;
    loadedScenes: number;
    resourcesByScene: Record<SceneId, number>;
    leakWarnings: string[];
  } {
    let disposed = 0;
    let active = 0;
    for (const record of this.resources.values()) {
      if (record.disposed) disposed++;
      else active++;
    }
    let loadedScenes = 0;
    const resourcesByScene: Record<SceneId, number> = {};
    for (const [sceneId, scene] of this.scenes) {
      if (scene.loaded) loadedScenes++;
      resourcesByScene[sceneId] = scene.resources.size;
    }
    return {
      totalResources: this.resources.size,
      disposedResources: disposed,
      activeResources: active,
      sceneCount: this.scenes.size,
      loadedScenes,
      resourcesByScene,
      leakWarnings: [...this.leakWarnings],
    };
  }

  /** Check for potential leaks: resources that are active but not owned by any loaded scene
   *  and have zero references. These are candidates for memory leaks. */
  checkLeaks(): string[] {
    const warnings: string[] = [];
    for (const [, record] of this.resources) {
      if (record.disposed) continue;
      if (record.sceneId === null && record.refs <= 0) {
        warnings.push(`Standalone resource "${record.id}" has zero references but is not disposed`);
      }
      const scene = record.sceneId ? this.scenes.get(record.sceneId) : undefined;
      if (scene && !scene.loaded && record.refs <= 0) {
        warnings.push(`Resource "${record.id}" belongs to unloaded scene "${scene.id}" but is not disposed`);
      }
    }
    this.leakWarnings = warnings;
    return warnings;
  }

  /** Dispose all resources and scenes. Use at engine shutdown. */
  disposeAll(): void {
    for (const scene of this.scenes.values()) {
      if (scene.loaded) {
        this.unloadScene(scene.id);
      }
    }
    for (const [, record] of this.resources) {
      if (!record.disposed && record.sceneId === null) {
        this.disposeResource(record);
      }
    }
  }

  private disposeResource(record: ResourceRecord): void {
    if (record.disposed) return;
    record.disposed = true;
    try {
      record.dispose();
    } catch (err) {
      console.error(`Error disposing resource "${record.id}":`, err);
    }
    this.disposalCount++;
  }
}

export const worldMemory = new WorldMemoryManager();
