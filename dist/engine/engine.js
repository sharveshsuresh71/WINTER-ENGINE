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
import { loadWorldFromScene, serializeWorld, validateScene } from "../core/scene.js";
import { createWorld3D } from "../physics/world3d.js";
import { profiler } from "./profiler.js";
import { createServiceRegistry } from "./services.js";
function positive(name, v) {
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
        throw new RangeError(`${name} must be a finite number > 0, got ${String(v)}`);
    }
}
export async function createEngine(options = {}) {
    const fixedTimestep = options.fixedTimestep ?? 1 / 60;
    const maxFrame = options.maxFrame ?? 0.25;
    positive("fixedTimestep", fixedTimestep);
    positive("maxFrame", maxFrame);
    let physicsWorld = null;
    if (options.physics) {
        const cfg = options.physics === true ? {} : options.physics;
        physicsWorld = await createWorld3D({ gravity: cfg.gravity, fixedTimestep });
    }
    const world = new World();
    const owned = [];
    const serviceSet = createServiceRegistry();
    const fixedHooks = [];
    const renderHooks = [];
    let state = "created";
    let failure = undefined;
    let frameDt = 0;
    let rafId = undefined;
    let lastTime = null;
    const now = () => performance.now() / 1000;
    function fixedStep(dt) {
        profiler.begin("fixed_step");
        world.update(dt);
        for (const hook of [...fixedHooks])
            hook(dt);
        physicsWorld?.step(dt);
        profiler.end("fixed_step");
    }
    function renderStep(alpha) {
        profiler.begin("render_step");
        for (const hook of [...renderHooks])
            hook(alpha, frameDt);
        profiler.end("render_step");
    }
    const loop = new FixedLoop({ step: fixedTimestep, maxFrame, update: fixedStep, render: renderStep, now });
    function assertUsable() {
        if (state === "destroyed")
            throw new Error("engine is destroyed");
        if (state === "error")
            throw new Error("engine failed; destroy it and create a new engine");
    }
    function assertNotDestroyed() {
        if (state === "destroyed")
            throw new Error("engine is destroyed");
    }
    function cancelFrame() {
        if (rafId !== undefined)
            globalThis.cancelAnimationFrame?.(rafId);
        rafId = undefined;
    }
    function fail(error) {
        if (state === "error")
            return;
        state = "error";
        failure = error;
        cancelFrame();
        lastTime = null;
        try {
            options.onError?.(error);
        }
        catch { /* the original error is what the caller needs */ }
    }
    function runFrame(elapsed) {
        profiler.begin("frame");
        frameDt = Math.min(Math.max(elapsed, 0), maxFrame);
        try {
            loop.frame(elapsed);
        }
        catch (error) {
            profiler.end("frame");
            fail(error);
            throw error;
        }
        profiler.end("frame");
    }
    function onAnimationFrame() {
        rafId = undefined;
        if (state !== "running")
            return;
        const t = now();
        const elapsed = lastTime === null ? 0 : t - lastTime;
        lastTime = t;
        runFrame(elapsed); // throws on a hook error, so the next frame is not scheduled
        if (state === "running")
            rafId = globalThis.requestAnimationFrame(onAnimationFrame);
    }
    const engine = {
        get state() { return state; },
        get error() { return failure; },
        get world() { return state === "destroyed" ? null : world; },
        get physics() { return state === "destroyed" ? null : physicsWorld; },
        fixedTimestep,
        services: serviceSet.registry,
        onFixedUpdate(hook) {
            assertNotDestroyed();
            if (typeof hook !== "function")
                throw new TypeError("onFixedUpdate expects a function");
            fixedHooks.push(hook);
            return () => {
                const i = fixedHooks.indexOf(hook);
                if (i >= 0)
                    fixedHooks.splice(i, 1);
            };
        },
        onRender(hook) {
            assertNotDestroyed();
            if (typeof hook !== "function")
                throw new TypeError("onRender expects a function");
            renderHooks.push(hook);
            return () => {
                const i = renderHooks.indexOf(hook);
                if (i >= 0)
                    renderHooks.splice(i, 1);
            };
        },
        own(resource) {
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
            validateScene(scene);
            for (const id of [...world.alive])
                world.destroyEntity(id);
            return loadWorldFromScene(world, scene);
        },
        serializeScene() {
            assertUsable();
            return serializeWorld(world);
        },
        tick(elapsedSeconds) {
            assertUsable();
            if (state === "running")
                throw new Error("tick() is for hosts that drive frames; call stop() first");
            runFrame(elapsedSeconds);
        },
        start() {
            if (state === "running")
                return;
            assertUsable();
            state = "running";
            lastTime = null;
            rafId = globalThis.requestAnimationFrame(onAnimationFrame);
        },
        stop() {
            if (state !== "running")
                return;
            state = "stopped";
            cancelFrame();
            lastTime = null;
        },
        destroy() {
            if (state === "destroyed")
                return;
            cancelFrame();
            state = "destroyed";
            const errors = [];
            for (const resource of owned.slice().reverse()) {
                try {
                    resource.dispose();
                }
                catch (e) {
                    errors.push(e);
                }
            }
            owned.length = 0;
            errors.push(...serviceSet.close());
            if (physicsWorld) {
                try {
                    physicsWorld.destroy();
                }
                catch (e) {
                    errors.push(e);
                }
            }
            try {
                for (const id of [...world.alive])
                    world.destroyEntity(id);
                world.systems.length = 0;
            }
            catch (e) {
                errors.push(e);
            }
            fixedHooks.length = 0;
            renderHooks.length = 0;
            if (errors.length > 0) {
                throw new AggregateError(errors, `engine destroy: ${errors.length} resource(s) failed to dispose`);
            }
        },
    };
    return engine;
}
