// WINTER ENGINE application object.
//
// One engine owns one fixed-timestep loop, one ECS world, an optional physics world, and any
// resource handed to own(). The loop is the only simulation driver. Each fixed step runs, in
// this order:
//   1. ECS systems (World.update)
//   2. fixed-update hooks, in registration order (input, character movement)
//   3. physics (World3D.step), one fixed step
// Render hooks run once per animation frame with the interpolation factor and the frame time.
//
// Nothing here is global. Two engines are independent, and destroy() releases everything the
// engine owns, in reverse order of ownership.
import { FixedLoop } from "../core/loop.js";
import { World } from "../core/ecs.js";
import { KNOWN_COMPONENTS, loadWorldFromScene, serializeWorld, type Scene } from "../core/scene.js";
import { createWorld3D, type World3D } from "../physics/world3d.js";
import { profiler } from "./profiler.js";
import { createServiceRegistry, type ServiceRegistry } from "./services.js";

export type EngineState = "created" | "running" | "stopped" | "error" | "destroyed";

export interface Disposable {
  dispose(): void;
}

export interface EngineOptions {
  /** true for default physics, or { gravity } to configure it. Omit for no physics world. */
  physics?: boolean | { gravity?: [number, number, number] };
  /** Fixed simulation step in seconds. Default 1/60. */
  fixedTimestep?: number;
  /** Longest wall-clock frame accepted, in seconds. Longer frames are clamped. Default 0.25. */
  maxFrame?: number;
  /** Called once when a hook throws. The engine stops before this is called. */
  onError?: (error: unknown) => void;
}

export interface WinterEngine {
  readonly state: EngineState;
  /** The error that moved the engine to the "error" state, if any. */
  readonly error: unknown;
  /** ECS world. null after destroy(). */
  readonly world: World | null;
  /** Physics world, or null when physics is off or after destroy(). */
  readonly physics: World3D | null;
  readonly fixedTimestep: number;
  /** Named services the host attaches, for example a generation backend. Disposed by destroy(). */
  readonly services: ServiceRegistry;
  /** Adds a fixed-update hook. Returns a function that removes it. */
  onFixedUpdate(hook: (dt: number) => void): () => void;
  /** Adds a render hook, called per frame with the interpolation factor and the frame time. */
  onRender(hook: (alpha: number, frameDt: number) => void): () => void;
  /** Registers a resource to be disposed by destroy(). Returns the same resource. */
  own<T extends Disposable>(resource: T): T;
  /** Replaces the entities in the world with the scene's entities. Validates before changing anything. */
  loadScene(scene: Scene): Map<number, number>;
  serializeScene(): Scene;
  /** Advances the engine by `elapsedSeconds` of wall-clock time. For hosts that drive their own frames. Not allowed while running. */
  tick(elapsedSeconds: number): void;
  /** Starts the animation-frame loop. Idempotent while running. */
  start(): void;
  /** Stops the animation-frame loop. Idempotent. */
  stop(): void;
  /** Stops the loop and disposes every owned resource. Idempotent. Throws AggregateError if any disposal failed. */
  destroy(): void;
}

function positive(name: string, v: number): void {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    throw new RangeError(`${name} must be a finite number > 0, got ${String(v)}`);
  }
}

export async function createEngine(options: EngineOptions = {}): Promise<WinterEngine> {
  const fixedTimestep = options.fixedTimestep ?? 1 / 60;
  const maxFrame = options.maxFrame ?? 0.25;
  positive("fixedTimestep", fixedTimestep);
  positive("maxFrame", maxFrame);

  let physicsWorld: World3D | null = null;
  if (options.physics) {
    const cfg = options.physics === true ? {} : options.physics;
    physicsWorld = await createWorld3D({ gravity: cfg.gravity, fixedTimestep });
  }

  const world = new World();
  const owned: Disposable[] = [];
  const serviceSet = createServiceRegistry();
  const fixedHooks: Array<(dt: number) => void> = [];
  const renderHooks: Array<(alpha: number, frameDt: number) => void> = [];

  let state: EngineState = "created";
  let failure: unknown = undefined;
  let frameDt = 0;
  let rafId: unknown = undefined;
  let lastTime: number | null = null;
  const now = () => performance.now() / 1000;

  function fixedStep(dt: number): void {
    profiler.begin("fixed_step");
    world.update(dt);
    for (const hook of [...fixedHooks]) hook(dt);
    physicsWorld?.step(dt);
    profiler.end("fixed_step");
  }
  function renderStep(alpha: number): void {
    profiler.begin("render_step");
    for (const hook of [...renderHooks]) hook(alpha, frameDt);
    profiler.end("render_step");
  }
  const loop = new FixedLoop({ step: fixedTimestep, maxFrame, update: fixedStep, render: renderStep, now });

  function assertUsable(): void {
    if (state === "destroyed") throw new Error("engine is destroyed");
    if (state === "error") throw new Error("engine failed; destroy it and create a new engine");
  }
  function assertNotDestroyed(): void {
    if (state === "destroyed") throw new Error("engine is destroyed");
  }

  function cancelFrame(): void {
    if (rafId !== undefined) (globalThis as any).cancelAnimationFrame?.(rafId);
    rafId = undefined;
  }

  function fail(error: unknown): void {
    if (state === "error") return;
    state = "error";
    failure = error;
    cancelFrame();
    lastTime = null;
    try { options.onError?.(error); } catch { /* the original error is what the caller needs */ }
  }

  function runFrame(elapsed: number): void {
    profiler.begin("frame");
    frameDt = Math.min(Math.max(elapsed, 0), maxFrame);
    try {
      loop.frame(elapsed);
    } catch (error) {
      profiler.end("frame");
      fail(error);
      throw error;
    }
    profiler.end("frame");
  }

  function onAnimationFrame(): void {
    rafId = undefined;
    if (state !== "running") return;
    const t = now();
    const elapsed = lastTime === null ? 0 : t - lastTime;
    lastTime = t;
    runFrame(elapsed);            // throws on a hook error, so the next frame is not scheduled
    if (state === "running") rafId = (globalThis as any).requestAnimationFrame(onAnimationFrame);
  }

  const engine: WinterEngine = {
    get state() { return state; },
    get error() { return failure; },
    get world() { return state === "destroyed" ? null : world; },
    get physics() { return state === "destroyed" ? null : physicsWorld; },
    fixedTimestep,
    services: serviceSet.registry,

    onFixedUpdate(hook) {
      assertNotDestroyed();
      if (typeof hook !== "function") throw new TypeError("onFixedUpdate expects a function");
      fixedHooks.push(hook);
      return () => {
        const i = fixedHooks.indexOf(hook);
        if (i >= 0) fixedHooks.splice(i, 1);
      };
    },

    onRender(hook) {
      assertNotDestroyed();
      if (typeof hook !== "function") throw new TypeError("onRender expects a function");
      renderHooks.push(hook);
      return () => {
        const i = renderHooks.indexOf(hook);
        if (i >= 0) renderHooks.splice(i, 1);
      };
    },

    own<T extends Disposable>(resource: T): T {
      assertNotDestroyed();
      if (!resource || typeof resource.dispose !== "function") {
        throw new TypeError("own() expects an object with a dispose() method");
      }
      owned.push(resource);
      return resource;
    },

    loadScene(scene) {
      assertUsable();
      if (scene?.format !== "winter-scene" || scene.version !== 1) {
        throw new Error("Not a Winter scene (version 1).");
      }
      for (const e of scene.entities) {
        for (const type of Object.keys(e.components)) {
          if (!KNOWN_COMPONENTS.has(type)) throw new Error(`Unknown component "${type}" in scene`);
        }
      }
      for (const id of [...world.alive]) world.destroyEntity(id);
      return loadWorldFromScene(world, scene);
    },

    serializeScene() {
      assertUsable();
      return serializeWorld(world);
    },

    tick(elapsedSeconds) {
      assertUsable();
      if (state === "running") throw new Error("tick() is for hosts that drive frames; call stop() first");
      runFrame(elapsedSeconds);
    },

    start() {
      if (state === "running") return;
      assertUsable();
      state = "running";
      lastTime = null;
      rafId = (globalThis as any).requestAnimationFrame(onAnimationFrame);
    },

    stop() {
      if (state !== "running") return;
      state = "stopped";
      cancelFrame();
      lastTime = null;
    },

    destroy() {
      if (state === "destroyed") return;
      cancelFrame();
      state = "destroyed";
      const errors: unknown[] = [];
      for (const resource of owned.slice().reverse()) {
        try { resource.dispose(); } catch (e) { errors.push(e); }
      }
      owned.length = 0;
      errors.push(...serviceSet.close());
      if (physicsWorld) {
        try { physicsWorld.destroy(); } catch (e) { errors.push(e); }
      }
      try {
        for (const id of [...world.alive]) world.destroyEntity(id);
        world.systems.length = 0;
      } catch (e) { errors.push(e); }
      fixedHooks.length = 0;
      renderHooks.length = 0;
      if (errors.length > 0) {
        throw new AggregateError(errors, `engine destroy: ${errors.length} resource(s) failed to dispose`);
      }
    },
  };
  return engine;
}
