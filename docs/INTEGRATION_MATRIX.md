# Character controller API

The character controller is a Jolt `CharacterVirtual` owned by the physics world in `src/physics/world3d.ts`. Game code uses only the TypeScript API below. No Jolt object, WASM pointer or embind wrapper is returned to callers.

## Create a world and a controller

```ts
import { createWorld3D } from "./physics/world3d.js";

const world = await createWorld3D();                 // gravity [0, -9.81, 0], fixed step 1/60 s
world.addBody({ shape: "box", halfExtents: [50, 0.5, 50], position: [0, -0.5, 0], dynamic: false });

const hero = world.createCharacterController({
  position: [0, 2, 0],
  radius: 0.3,
  halfHeight: 0.6,        // capsule centre is at feet + halfHeight + radius
  maxSlopeDegrees: 45,
  stepHeight: 0.3,
  snapDistance: 0.3,
  jumpSpeed: 5,
});
```

## Per-frame use

Movement is velocity-driven. `move()` sets the horizontal velocity and it persists until changed, so call it every frame you want to keep moving, and call it with speed 0 to stop.

```ts
// Advance by real frame time. step() runs whole fixed steps and returns how many ran.
world.step(frameSeconds);

// Input handling, once per frame, before or after step().
hero.move([inputX, inputZ], running ? 7 : 3);
if (jumpPressed) hero.jump();                        // returns false when not grounded

const [x, y, z] = hero.getPosition();                // capsule centre
const grounded = hero.isGrounded();
```

## API

| Method | Behavior |
|---|---|
| `move([x, z], speed)` | Sets horizontal velocity to `speed` m/s along `[x, z]` (normalized). Vertical velocity is kept. `speed` must be finite and >= 0. A zero direction stops horizontal motion. |
| `jump(): boolean` | Sets vertical velocity to `jumpSpeed` if grounded. Returns true when a jump started. |
| `setVelocity([x, y, z])` | Sets the full linear velocity. |
| `getVelocity(): Vec3` | Current linear velocity. |
| `setGravity([x, y, z])` | Per-controller gravity, m/s^2. Defaults to the world gravity. |
| `setGroundSnap(distance)` | How far the controller sticks to the floor when going down, metres (>= 0). |
| `isGrounded(): boolean` | True when Jolt reports `OnGround` after the last step. |
| `getPosition(): Vec3` | Capsule centre. |
| `setPosition([x, y, z])` | Teleports the controller. Use for spawns and respawns, not for movement. |
| `getRotation(): Quat` | Orientation as `[x, y, z, w]`. |
| `setRotation([x, y, z, w])` | Sets orientation. The quaternion must be unit length. |
| `setEnabled(bool)` / `isEnabled()` | A disabled controller is not simulated but its state can still be read. |
| `isDisposed()` | True after `dispose()` or world destruction. |
| `dispose()` | Removes the controller from the world. Idempotent. |
| `handle` | Numeric id, for the legacy wrappers only. |

## Validation

Invalid input throws `RangeError` (or `TypeError` for a non-boolean `setEnabled`) that names the field.

- Creation: `radius > 0`, `halfHeight >= 0`, `mass > 0`, `maxSlopeDegrees` in (0, 90), `stepHeight >= 0`, `snapDistance >= 0`, `jumpSpeed > 0`, finite `position` and `gravity`, and a unit `rotation`.
- Runtime: finite vectors of the right length, `speed >= 0`, `setGroundSnap >= 0`.
- Quaternions are rejected when their length differs from 1 by more than 1e-4. They are not normalized silently.

## Lifecycle and disposal

- A controller belongs to the world that created it. Destroying the world disposes all its controllers.
- After `dispose()`, every method except `isDisposed()` and `dispose()` throws `Error("... is disposed")`. A disposed controller cannot be reused.
- `dispose()` may be called repeatedly. The second call does nothing.
- Legacy handle wrappers (`moveCharacter`, `characterState`) reject a disposed handle with `not a character`.
- Handles are not reused after disposal.

## Physics update order

Each fixed step runs, in this order:

1. For each enabled controller, add gravity to airborne velocity, or clear downward velocity on the ground.
2. `ExtendedUpdate` on each enabled controller: collision, wall sliding, step climbing and ground snap.
3. `JoltInterface.Step` for rigid bodies.

Measured in this build: `CharacterVirtual` does not integrate the gravity argument itself, so step 1 is required. The controller does not push rigid bodies, so they act as obstacles.

## Collision

| Layer | Who it is for | Collides with |
|---|---|---|
| `LAYER_STATIC` (0) | level geometry, heightfields, kinematic bodies | moving, character |
| `LAYER_MOVING` (1) | dynamic rigid bodies | static, moving, character, ghost |
| `LAYER_CHARACTER` (2) | controllers (not bodies) | static, moving, character |
| `LAYER_GHOST` (3) | set with `passThroughCharacters: true` | moving only |

Use `passThroughCharacters` for bodies that rigid objects should hit but characters should walk through, such as a trigger floor.

## Diagnostics

- `world.bodyCount()` counts rigid bodies plus controllers.
- `world.memoryStats()` returns `{ wasmHeapBytes, bodies, controllers }`. The heap only grows in page-sized steps, so it detects large or steady leaks but not every byte.
- `world.drainEvents()` returns rigid-body contact events as `{ type: "contactAdded", a, b }`. `a` and `b` are body handles, or `undefined` for a body this world does not own. Controller contacts produce no events.

## Legacy compatibility

These remain for the third-person demo and existing tests. They use the same controller implementation.

| Legacy | Equivalent |
|---|---|
| `addCharacter(opts)` returns a handle | `createCharacterController(opts).handle` |
| `moveCharacter(handle, { direction, speed, jump })` | `move(direction, speed)` then `jump()` if `jump` is set |
| `characterState(handle)` | `getPosition()`, `getVelocity()`, `isGrounded()`; `feetY = y - halfHeight - radius` |

## Removed from the world object

`world.jolt`, `world.system` and `world.bi` were raw Jolt handles. They were removed from the public world object in this pass. No repository code used them.

## Limitations

- No controller-to-body contact events.
- No pushing of rigid bodies. A rigid body blocks a controller.
- No moving-platform carry. Kinematic bodies sit on the static layer.
- Slope and step values are tested on test geometry, not on imported meshes.
- Animation integration is not part of this API.
