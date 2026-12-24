# Engine application (Phase 1)

`createEngine()` in `src/engine/engine.ts` is the application object. It owns one fixed-timestep loop, one ECS world, an optional physics world, and any resources given to `own()`. The third-person example runs through it.

## Quick start

```ts
import { createEngine } from "./engine/engine.js";

const engine = await createEngine({ physics: { gravity: [0, -9.81, 0] } });
const hero = engine.physics!.createCharacterController({ position: [0, 5, 0] });
const scene = engine.own(createThirdPersonScene(canvas, { field, grassCount: 2500 }));

engine.onFixedUpdate(() => hero.move([inputX, inputZ], 5));     // input and movement
engine.onRender((alpha, frameDt) => scene.renderFrame({ position: hero.getPosition(), yaw }, frameDt));

engine.start();          // owns the animation-frame loop
// ... later
engine.destroy();        // stops the loop, disposes scene, controllers and physics
```

## Frame order

Each fixed step (default 1/60 s) runs, in this order:

1. ECS systems (`engine.world.addSystem`), in registration order.
2. Fixed-update hooks (`engine.onFixedUpdate`), in registration order.
3. Physics (`engine.physics.step`), one fixed step.

Render hooks run once per animation frame with `(alpha, frameDt)`. `frameDt` is the wall-clock time, clamped to `maxFrame` (default 0.25 s).

## Lifecycle

| State | Meaning | Allowed |
|---|---|---|
| `created` | Built, not running | `tick`, `start`, `destroy`, hooks, `own`, `loadScene` |
| `running` | `start()` owns the loop | `stop`, `destroy`, hooks. `tick` is refused |
| `stopped` | Loop halted | `start`, `tick`, `destroy` |
| `error` | A hook threw. The loop has stopped | `destroy` only. Other calls throw |
| `destroyed` | Released | nothing. `world` and `physics` return `null` |

- `start()` and `stop()` are idempotent.
- `tick(seconds)` drives frames by hand, for hosts with their own loop. It cannot run while the engine owns the loop.
- A hook that throws moves the engine to `error`, stops the loop, calls `onError` once, and rethrows. The error is kept on `engine.error`.
- `destroy()` is idempotent. It disposes owned resources in reverse order. It attempts every disposal, then throws an `AggregateError` listing any failures.

## Ownership

- `own(resource)` registers any object with `dispose()`. It returns the same object.
- The engine owns the physics world and the ECS world. Controllers created from the physics world are released with it.
- Renderer and scene: `createThirdPersonScene` returns `dispose()`, which frees its GPU meshes and the renderer's program and default texture. The shadow map is borrowed through `setShadowMap`, so its owner disposes it.

## Scenes

`engine.loadScene(scene)` validates a `winter-scene` version 1 object, then replaces all entities with the scene's entities. Validation happens before any change, so a rejected scene leaves the world as it was. `engine.serializeScene()` writes the world back.

Scenes hold ECS components only. They do not create physics bodies or GPU meshes. Binding a component to a physics body or mesh is not implemented yet.

## Limitations (Phase 1)

- WebGL context loss is not handled. No `webglcontextlost` handler exists in the renderer, so a lost context is not recovered.
- Scene and entity lifecycle is create, replace and destroy. There are no component lifecycle callbacks.
- Events are limited to the hooks above. There is no general event bus.
- The engine runs one physics world. Physics bodies are not linked to ECS entities.
- Rendering is not owned by the engine's core. The scene API is the example's `createThirdPersonScene`, and the engine only schedules it.

## Verification

- `test/engine.test.js`: 19 Node tests (ordering, clamping, lifecycle, failure, disposal, scene validation, independence). Physics is the real Jolt solver.
- `test/engine.browser.test.mjs`: the third-person example in headless Chromium, through the engine: running, stop, destroy, no errors. Software WebGL only.
- `test/third-person.browser.test.mjs`: unchanged, still passes through the engine.
