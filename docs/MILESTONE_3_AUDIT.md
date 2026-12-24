# Milestone 3 Audit: Jolt Physics and Third-Person Character Controller

Scope: Phase 1 of the Milestone 3 brief. Every claim below was checked against the source in this repo or a command run here. Nothing is classified higher than the evidence supports.

Status vocabulary: MISSING, IN_PROGRESS, IMPLEMENTED, TESTED, RUNTIME_VERIFIED, BLOCKED.

Baseline before any change: `npm run build` exit 0; `npm test` = 118 tests, 118 pass, 0 fail (Node 22.24.0, jolt-physics 1.1.2). Browser (`npm run test:render`) was not run in this pass.

## 1. Jolt initialization and WASM lifecycle

| Finding | Evidence | Status |
|---|---|---|
| Jolt is loaded through `await (Jolt as any)()` inside each factory call. There is no shared, centralized initializer. | `src/physics/world3d.ts` `createWorld3D`; `src/physics/jolt-world.ts` `createPhysicsWorld` | IMPLEMENTED, not centralized (violates Phase 2 "centralize Jolt initialization") |
| Each world creates its own `JoltInterface`. Two worlds means two WASM instances. Memory cost per instance was not measured. | Both factories call `Jolt()` once per world | IMPLEMENTED; cost UNVERIFIED |
| `destroy()` calls `jolt.destroy(ji)` with no guard. A second call destroys the interface twice. | `world3d.ts` `destroy()`; no `disposed` flag | IMPLEMENTED, double disposal NOT prevented |
| The contact listener (`ContactListenerJS`) is created and attached but never destroyed. | `world3d.ts` lines 125-134 | IMPLEMENTED, leak of one Jolt object per world |

## 2. Physics world creation and disposal

| Finding | Evidence | Status |
|---|---|---|
| Two layers (`LAYER_STATIC=0`, `LAYER_MOVING=1`). Static-to-moving and moving-to-moving collide. Static-to-static is disabled. | Both files, `EnableCollision` / `DisableCollision` | IMPLEMENTED |
| `world3d.destroy()` removes and destroys every registered body, then destroys the interface. | `world3d.ts` `destroy()` | IMPLEMENTED |
| After `destroy()` the methods are not guarded. Calls on a destroyed world reach freed WASM memory or throw an unclear `TypeError`. | No checks in any method | IMPLEMENTED, use-after-destroy NOT guarded |
| Resource cleanup has no test. Existing tests call `destroy()` at the end of each test but never assert that it cleaned up. | `test/physics3d.test.js`, `test/physics.test.js` | IMPLEMENTED, not TESTED for cleanup |

## 3. `World3D` public interface

`createWorld3D` returns: `jolt`, `system`, `bi` (exposed raw Jolt objects), `addBody`, `removeBody`, `getPose`, `setPose`, `setLinearVelocity`, `raycast`, `step`, `drainEvents`, `destroy`, `bodyCount`, `addCharacter`, `moveCharacter`, `characterState`, `addHeightField`.

Issues:

- `jolt`, `system` and `bi` are public. Any caller can bypass the wrapper. Callers outside the wrapper were not found by search, but the API still allows it.
- `ContactEvent` carries `a` and `b` as raw Jolt body objects, not handles. They can go stale after `removeBody`.
- `step(dt, substeps)` takes the raw `dt`. The engine API has no fixed-timestep accumulator. The third-person example implements its own accumulator (`examples/third-person/index.html` around lines 52-64).

## 4. `jolt-world.ts`

Content: `createPhysicsWorld`, `addBody` (box and sphere only, static or dynamic), `getPosition`, `setLinearVelocity`, `step`, `destroy`, `bodyCount`. It also exports `LAYER_STATIC` and `LAYER_MOVING`, duplicating `world3d.ts`.

Callers, traced across `src`, `test`, `examples`, `scripts`, `bin`, `docs`:

- `test/physics.test.js` is the only caller. Its three tests cover: a falling sphere rests on a floor, static bodies do not move, and velocity moves a body.
- No other source file, example, or script imports it.

Features in `jolt-world.ts` that `world3d.ts` lacks: none. `world3d.ts` covers everything `jolt-world.ts` does, through `addBody`, `getPose`, `setLinearVelocity`, and `step`. The only API difference is that `getPosition` is replaced by `getPose(...).position`.

Conclusion: the duplicate is a true duplicate. Its three tests can move to `world3d` without losing coverage. This was confirmed before any change was made.

## 5. Rigid bodies and colliders

| Shape | `world3d.ts` | `jolt-world.ts` |
|---|---|---|
| box | yes | yes |
| sphere | yes | yes |
| capsule | yes (`ShapeDesc`) | no |
| heightfield (static) | yes, `addHeightField` with square-grid validation | no |

Motion types: dynamic, kinematic, static. Friction, restitution, and explicit mass are supported. Status: IMPLEMENTED and TESTED (kinematic and heightfield tests exist).

## 6. Existing capsule character

Implementation: `addCharacter` creates a dynamic capsule with `AllowedDOFs` set to translation X, Y, Z plus rotation Y (yaw only). `moveCharacter` sets the horizontal velocity directly and copies Jolt's vertical velocity.

Defects against the brief:

- Ground detection is `|vy| < 0.05`. It is not a ground query. A character at the apex of a jump, or one sliding slowly, reports `grounded` falsely.
- Jump is allowed when `|vy| < 0.05`. That is the same heuristic, so a jump can start while falling slowly.
- There is no slope limit, step climbing, ground snapping, or wall sliding. These come from Jolt contact resolution alone, and the dynamic body is pushed and pushes other bodies (mass 70 by default).
- The motion is velocity-driven and the body is dynamic. The brief explicitly forbids approximating a controller this way.
- `FEATURE_STATUS.md` already states "No slope or step-up handling yet".

Status: IMPLEMENTED for flat ground. TESTED for landing, walking, and a jump in `test/game.test.js` (flat floor only) and in `test/physics3d.test.js` (heightfield landing). It does not meet Phase 3.

Test coverage that exists: landing on a floor, walking 4 m/s over 1 s (dx in 3.5..4.5), jump peak above 1.2 m, return to ground.

## 7. Second character implementation (not Jolt)

`src/game/runtime/character-motor.ts` is a kinematic capsule motor with a slope limit, a step attempt, and ground snap, written against an abstract `MotorQuery`. It is not connected to Jolt. Its docs say so (`docs/RUNTIME_SYSTEMS_V7.md`, `FEATURE_STATUS.md` line 88). It is a second, competing controller and needs a decision: either retire it or use it as the reference for the Jolt controller's configuration.

Status: TESTED in isolation with fake queries. Not wired to the engine.

## 8. Collision layers and masks

- Object layers: 2. Broadphase layers: 2.
- Pair filter: static↔moving on, moving↔moving on, static↔static off.
- Characters use `LAYER_MOVING`, so they collide with static level geometry and with each other.
- No per-body mask API. Filtering is only by layer. A character cannot be excluded from one class of body (for example, triggers) without a new layer.

Status: IMPLEMENTED, layer count is fixed at 2.

## 9. Raycasting and shape casting

- `raycast` uses the 7-argument `NarrowPhaseQuery.CastRay` with a closest-hit collector. The broadphase and object filters are built from `LAYER_MOVING` as the querying layer, which admits static geometry because the pair filter allows moving-to-static. Tests cover a hit at 9.5 m and a miss upward. Status: TESTED.
- Ray results report `handle` via `byJoltId`. Bodies that were added without registration would return `undefined`. The API allows that return value.
- Shape casting does not exist. Status: MISSING. Phase 3 needs it for step detection and wall sliding.

## 10. Fixed timestep simulation

- `step(dt, substeps)` forwards `dt` to Jolt directly. The physics API has no accumulator and no internal fixed step.
- The third-person example runs a fixed accumulator around `physics.step(FIXED)`. It works for that example only.
- `src/core/loop.ts` exposes a fixed loop for the engine, but physics is not wired to it.

Status: IN_PROGRESS. Exists at the example level, missing from the physics API.

## 11. Gameplay and renderer integration

- `examples/third-person/index.html` is the only real consumer. It imports `dist/physics/world3d.js` and uses `createWorld3D`, `addHeightField`, `addCharacter`, `moveCharacter`, and `characterState`. It moves the hero, steps physics at a fixed rate, and passes the state to the renderer.
- `FEATURE_STATUS.md` records that the example was verified in headless Chromium in an earlier release. That was not re-run in this pass.
- `test/game.test.js` drives the character API through the same functions.

Status: IMPLEMENTED. RUNTIME_VERIFIED is claimed only by the earlier release notes, not by this pass.

## 12. Caller trace (all public API)

| API | Callers |
|---|---|
| `createPhysicsWorld` (jolt-world) | `test/physics.test.js` only |
| `createWorld3D` | `examples/third-person/index.html`, `test/physics3d.test.js`, `test/game.test.js` |
| `addCharacter`, `moveCharacter`, `characterState` | the third-person example, `test/game.test.js`, `test/physics3d.test.js` |
| `raycast` | `test/physics3d.test.js` only |
| `drainEvents` | `test/physics3d.test.js` only |
| `addHeightField` | the third-person example, `test/physics3d.test.js` |
| `CharacterMotor` (runtime) | `test/*` only; not connected to Jolt |

## 13. Phase 1 classification summary

| Area | Status |
|---|---|
| Jolt init | IMPLEMENTED (not centralized) |
| World create/destroy | IMPLEMENTED; double disposal not guarded; cleanup not TESTED |
| `World3D` interface | IMPLEMENTED; leaks Jolt objects via `jolt`, `system`, `bi`, and events |
| `jolt-world.ts` | IMPLEMENTED, duplicate, sole caller is its test |
| Rigid bodies and colliders | TESTED (box, sphere, capsule, heightfield) |
| Existing capsule character | IMPLEMENTED for flat ground only; grounded is a heuristic; violates Phase 3 |
| Second controller (`character-motor.ts`) | TESTED in isolation; not connected |
| Collision layers | IMPLEMENTED, two fixed layers, no masks |
| Raycast | TESTED |
| Shape cast | MISSING |
| Fixed timestep (physics API) | IN_PROGRESS (example only) |
| Gameplay and renderer integration | IMPLEMENTED; RUNTIME_VERIFIED only by earlier release notes |
| CharacterVirtual | MISSING in engine; API present in jolt-physics 1.1.2 (`CharacterVirtual`, `CharacterVirtualSettings` with `mMaxSlopeAngle`, `mMass`, `mMaxStrength`, `mShape`, `mCharacterPadding`, `mPenetrationRecoverySpeed`, `mPredictiveContactDistance`) |
| Animation (Ozz) integration | MISSING for the controller (Phase 5) |
| Browser demo with GLTF character | BLOCKED for this pass; see the next section |

## 14. Blocked or not yet done

- The browser demo (Phase 6) needs the Milestone 2 animated GLTF character and a headless Chromium run. Browser tests were not run in this pass.
- Phases 3 to 8 are not implemented in this pass. This document is the Phase 1 deliverable only, and Phase 2 is the only other change made here.

## 15. Phase 2 changes made in this pass

- Removed `src/physics/jolt-world.ts` and its `dist/` outputs. Only its test used it, and nothing in it was missing from `world3d.ts`.
- Moved the three `jolt-world` tests to `createWorld3D` in `test/physics.test.js`. The assertions are unchanged; the box half-extents and positions match the originals.
- `world3d.destroy()` is now idempotent and frees the contact listener once. `step` and `addBody` throw "physics world is destroyed" after disposal.
- Added two tests in `test/physics3d.test.js`: idempotent destroy with use-after-destroy error, and body and character cleanup (`bodyCount()` goes from 3 to 0).
- Test result after these changes: `npm run build` exit 0; `npm test` 120 tests, 120 pass, 0 fail.

Not done in this pass: centralizing Jolt initialization into one shared loader (the factories still call `Jolt()` per world), removing the raw `jolt`, `system`, and `bi` exports, and fixing the contact event handles that expose Jolt objects. Those are left for the next pass because callers outside the test files were not found, but changing them still needs a deliberate API decision.

## 16. Phase 3: CharacterVirtual controller

This section supersedes the statuses in sections 6, 7 and 13 for the character rows. Those sections describe the state before this pass.

### 16.1 Architecture decision

- `src/physics/world3d.ts` is the single physics authority. It owns the Jolt interface, rigid bodies, character controllers and the fixed-timestep loop.
- Character movement is `CharacterVirtual`, driven by `world3d.ts`. The old dynamic-capsule character is removed. Its velocity heuristic for ground detection is gone.
- The legacy wrappers `addCharacter`, `moveCharacter` and `characterState` stay as thin functions over the same controller. The third-person demo and `test/game.test.js` use them unchanged.
- `src/game/runtime/character-motor.ts` is NOT used by any gameplay path and is NOT connected to Jolt. `test/runtime-systems.test.js` imports it, and the rules forbid deleting existing tests, so the file is kept as-is. It is non-authoritative and should be removed in a later pass, with its test rewritten against the controller. This is an open decision for the owner.

### 16.2 Jolt APIs used (verified against the installed jolt-physics 1.1.2 typings and runtime)

- `CharacterVirtualSettings`: `mShape`, `mMaxSlopeAngle` (radians), `mMass`, `mUp`.
- `new CharacterVirtual(settings, RVec3 position, Quat rotation, PhysicsSystem)`.
- `CharacterVirtual.ExtendedUpdate(dt, gravity, ExtendedUpdateSettings, BroadPhaseLayerFilter, ObjectLayerFilter, BodyFilter, ShapeFilter, TempAllocator)`.
- `ExtendedUpdateSettings`: `mWalkStairsStepUp`, `mStickToFloorStepDown`, `mWalkStairsMinStepForward`, `mWalkStairsStepForwardTest`, `mWalkStairsCosAngleForwardContact`, `mWalkStairsStepDownExtra`.
- `CharacterVirtual.GetGroundState()` compared with `EGroundState_OnGround`.
- `GetLinearVelocity`, `SetLinearVelocity`, `GetPosition`, `SetPosition`, `GetRotation`, `SetRotation`.
- `CharacterVsCharacterCollisionSimple` with `SetCharacterVsCharacterCollision`, `Add`, `Remove`.
- `JoltInterface.GetTempAllocator()`.

Not used: `CharacterContactListener` callbacks. Their parameters are raw numeric pointers in this build, so their use needs a separate, verified design.

### 16.3 Measured facts that shaped the implementation

1. `CharacterVirtual::Update` and `ExtendedUpdate` do NOT integrate the gravity argument into the velocity in this build. A character with no velocity stayed at its spawn height (checked over 5 and 30 frames). The controller therefore adds `gravity * dt` to the velocity of airborne characters before each `ExtendedUpdate`. Grounded characters have negative vertical velocity clamped to zero.
2. Calling `jolt.destroy` on a value returned by `CharacterVirtual.GetPosition()` corrupts WASM memory. A character walking into a wall then crashed with "memory access out of bounds". Getter results are no longer destroyed. This is a deliberate choice, and the result is covered by the wall test.
3. Rigid bodies are not pushed by a CharacterVirtual unless the application installs a body-velocity contact callback. Without one, a dynamic box is an obstacle. Tested.

### 16.4 Physics update integration

Each fixed step, in this order:
1. For each enabled controller: set the airborne gravity increment, then `ExtendedUpdate(FIXED, gravity, ...)`.
2. `JoltInterface.Step(FIXED, substeps)`.

`step(dt)` adds `dt` to an accumulator and runs whole fixed steps. The fixed step is `fixedTimestep`, default 1/60 s. At most 120 steps run per call (2 s). Any extra time is dropped, which prevents a spiral after a long frame. `step` returns the number of steps run. There is one simulation loop, and the third-person demo's own accumulator is no longer required for correctness.

### 16.5 Public API (`World3D.createCharacterController`)

`move(direction: [x, z], speed)`, `jump(): boolean`, `setVelocity`, `getVelocity`, `setGravity`, `setGroundSnap`, `isGrounded`, `getPosition`, `setPosition`, `getRotation`, `setRotation`, `setEnabled`, `isEnabled`, `isDisposed`, `dispose`.

Options: `position`, `rotation`, `radius`, `halfHeight`, `mass`, `maxSlopeDegrees` (default 45), `stepHeight` (default 0.3), `snapDistance` (default 0.3), `jumpSpeed` (default 5), `gravity`.

Invalid values throw `RangeError` with the field name. Calls on a disposed controller, or on a destroyed world, throw. The controller returns only plain arrays and numbers. It does not expose Jolt objects.

### 16.6 Collision layers

Four object layers: `LAYER_STATIC` 0, `LAYER_MOVING` 1, `LAYER_CHARACTER` 2, `LAYER_GHOST` 3. Existing values 0 and 1 are unchanged. Characters query with their own layer. `passThroughCharacters: true` on a body puts it on the ghost layer, so characters pass through it while rigid bodies still collide with it. The full pair matrix is set explicitly.

### 16.7 Behavior changes to know about

- `bodyCount()` counts rigid bodies plus controllers. Before, a character was a rigid body, so the count is unchanged for existing callers.
- `raycast` no longer hits characters. Controllers are not bodies. Before, the dynamic-capsule character was a body and could be hit.
- Contact events (`drainEvents`) cover rigid-body contacts only. Controller-to-body contacts emit no events.
- Kinematic bodies stay on the static layer, as before. A moving platform does not carry a controller.

### 16.8 Tests and results

- `test/character-controller.test.js`: 26 tests, all passing. These are headless physics simulations: the real Jolt solver runs as WASM in Node. They cover grounded state and capsule configuration; position and rotation round-trip; gravity; per-controller gravity; jumping and ground detection; walking and running speed; walls; wall sliding; a 30 degree slope within the limit; a 60 degree slope above it; a step lower than `stepHeight`; a step taller than it; ghost bodies; rigid-body obstacle; multiple controllers; `bodyCount`; disposal (idempotent, world destroy); disabled controllers; invalid configuration; invalid runtime arguments; invalid `fixedTimestep`; fixed-timestep counting; long-frame cap; determinism across frame splits; and identical worlds giving identical state.
- Existing tests: `physics.test.js`, `physics3d.test.js`, `game.test.js` and the rest of the suite, unchanged assertions. They pass.
- `npm run build`: exit 0 (typecheck included).
- `npm test`: 146 tests, 146 pass, 0 fail (120 before this pass plus 26 new).
- `npm run test:render` (headless Chromium, run in this pass): 7 tests, 7 pass, including "third-person demo: character stands on terrain, camera follows, input moves hero". This verifies the existing demo through the legacy wrappers. It does not verify the new controller API in a browser.

### 16.9 Known limitations

- No controller-to-body contact events. Use a contact callback in a later pass, after verifying its pointer-typed parameters.
- No body pushing. Characters are blocked by rigid bodies.
- No moving-platform carry. Kinematic bodies are on the static layer.
- Controller shapes are not released explicitly. Each capsule shape is retained by its controller and by Jolt's reference count. This matches the existing shape-creation pattern and was not measured for leaks.
- Getter results are not freed. Jolt returns references here, and freeing them crashes. Per-frame allocation from getters was not measured.
- Two controllers that overlap at spawn separate only through Jolt's character-vs-character response. Tested only for a closing approach.
- Slope and step numbers are tuned on test geometry only. Real terrain and GLTF meshes are not tested.
- Animation (Phase 5) and the full third-person physics demo (Phase 6) are not started. Per the brief, they wait until this controller is independently tested, which it now is in headless simulation.

### 16.10 Next phase

Phase 5: connect the controller state (idle, walk, run, jump, fall, land) to the Ozz animation path, using a deterministic state machine. Start with a test that drives the state machine from controller state, without the browser, then run the browser demo. Phases 6 to 8 follow.

## 17. Phase 4: public character controller API

### 17.1 Audit of the implementation

Public controller methods: `move`, `jump`, `setVelocity`, `getVelocity`, `setGravity`, `setGroundSnap`, `isGrounded`, `getPosition`, `setPosition`, `getRotation`, `setRotation`, `setEnabled`, `isEnabled`, `isDisposed`, `dispose`, plus the `handle` field.

Legacy wrappers: `addCharacter`, `moveCharacter`, `characterState`. They delegate to the same controller record.

Internal Jolt ownership:
- Per controller: `CharacterVirtual`, `ExtendedUpdateSettings`, and a gravity `Vec3`. All are freed in `dispose()`.
- Per world: the filters, the character-vs-character set, the contact listener and the Jolt interface. All are freed in `destroy()`.
- Returned values: `GetPosition`, `GetLinearVelocity` and `GetRotation` return references in this build. Destroying them corrupts WASM memory (found in Phase 3). They are read, not freed.

Physics update order: described in `docs/CHARACTER_CONTROLLER.md`.

### 17.2 Changes in this pass

- Removed `world.jolt`, `world.system` and `world.bi` from the public world object. No repository code used them (checked by search).
- Contact events now carry body handles. Before, they carried native pointers from the contact callback. A pointer-to-handle map is kept inside `world3d.ts`. The pointer's property name comes from the embind wrapper, so `pointerOf` throws if the binding shape changes, instead of mapping wrongly.
- Freed temporaries in controller creation: the capsule shape result, the upright vector, the position and rotation vectors passed to the constructor.
- `setRotation` now rejects non-unit quaternions, as creation does.
- Added `world.memoryStats()` for leak checks.

### 17.3 Verification

Node (`npm test`): 162 tests, 162 pass, 0 fail.
- `test/character-api.test.js` (16 tests): no raw Jolt fields on the world or controller; plain values only; contact events carry handles; creation and runtime validation; quaternion rejection; disposed controllers cannot be reused; repeated disposal; legacy handles reject disposed controllers; handles not reused; WASM heap does not grow over 2000 create/dispose cycles after warmup; independent state for multiple controllers; `setVelocity` isolation; determinism across frame splits; legacy wrappers agree with the public API; world destroy disposes controllers.
- `test/character-controller.test.js` (26 tests): Phase 3 physics tests, unchanged.
- Existing tests, unchanged assertions.

Browser (`npm run test:render`): 8 tests, 8 pass, 0 fail.
- `test/character-api.browser.test.mjs` (new) runs `test/fixtures/character-api/index.html` in headless Chromium. The fixture imports only `createWorld3D` and calls the controller methods directly. Measured values from one run:
  - fixed timestep 1/60 s; not grounded before the first step; grounded after settling
  - capsule centre at rest: 0.9000 m
  - walk: 3 m/s requested, 2.99999 m/s measured over 1.0 simulated s, driven by a real requestAnimationFrame loop
  - jump: accepted on the ground, airborne during the jump, rise 1.316 m (about 1.27 m expected), grounded after landing at 0.9000 m
  - wall at x = 5.75: the controller stopped at x = 5.43
  - disposal: one live controller before, disposed after, repeat disposal safe, use after disposal throws, zero live controllers after
  - no page or console errors
- The existing third-person demo test still passes (legacy path).

Production build: `npm run build` exit 0.

### 17.4 Limitations

- The leak check uses WASM heap size, which grows in pages. It is not a byte-level leak proof. Embind wrapper allocations are not counted in that figure.
- The pointer-to-handle mapping depends on the jolt-physics 1.1.2 embind wrapper shape. `pointerOf` fails loudly if it changes. A new Jolt version needs this checked.
- The browser run uses headless Chromium with SwiftShader. It makes no GPU or hardware performance claim.
- No controller contact events, no body pushing, no moving-platform carry (unchanged from Phase 3).
- `character-motor.ts` remains unused and non-authoritative (open decision from Phase 3).
- Animation integration is not started, as the brief requires.

### 17.5 Next phase

Phase 5: connect the controller state (idle, walk, run, jump, fall, land) to the Ozz animation path with a deterministic state machine. Start with a headless state-machine test that reads controller state, then a browser check.
