# Phase 3 integration matrix (character physics)

Companion to `docs/MASTER_INTEGRATION_MATRIX.md`, which tracks module imports. This file tracks Phase 3 feature status.
Statuses: WORKING, PARTIAL, NOT INTEGRATED, FAILED, BLOCKED. A WORKING row names its implementation and test.

| Area | Status | Implementation | Test |
|---|---|---|---|
| Authoritative controller (Jolt CharacterVirtual) | WORKING | src/physics/world3d.ts (createCharacterController, simulateFixed) | test/character-controller.test.js, test/character-api.test.js, test/phase3-character-platform.test.js |
| Play mode uses authoritative controller | WORKING | src/game/runtime/play-session.ts | test/play-session.test.js, test/play-mode.browser.test.mjs |
| Walking and running at requested speed | WORKING | move() | "running moves faster than walking..." (phase3-character-platform.test.js); "walking and running move at the requested horizontal speed" (character-controller.test.js) |
| Jumping, falling, landing | WORKING | jump(), simulateFixed gravity | "jump starts only when grounded..." (character-controller.test.js); "collision events: ... landing once" (phase3-character-platform.test.js) |
| Ground detection | WORKING | isGroundedRec | "controller reports grounded only once it rests on a floor" (character-controller.test.js) |
| Slope limit | WORKING | maxSlopeDegrees | "a slope above the limit... cannot be climbed" (character-controller.test.js) |
| Step climbing | WORKING | stepHeight via ExtendedUpdate | "a step lower than stepHeight is climbed" (character-controller.test.js) |
| Walls (stop and slide) | WORKING | Jolt CharacterVirtual | "a wall stops the controller..." and "walking into a wall at an angle slides" (character-controller.test.js) |
| Moving-platform carry | WORKING | simulateFixed carry (GetGroundVelocity added for one step, removed after) | phase3-character-platform.test.js "moving platform: ..."; test/phase3-platform.browser.test.mjs |
| Multiple characters on one platform | WORKING | per-controller carry | "two characters on one platform are both carried" (phase3-character-platform.test.js) |
| Moving-platform detachment (jump) | WORKING | no carry while rising or off the ground | "detachment: after a jump..." (phase3-character-platform.test.js); phase3-platform.browser.test.mjs |
| Ground transition events | WORKING | characterLanded / characterLeftGround | "collision events: ... once" (phase3-character-platform.test.js); browser scenario |
| Character-vs-body contact events | WORKING | characterContact from GetActiveContacts, contact start only, skips character-vs-character | "contact events: floor and wall once each", "pushed against a dynamic box" (phase3-character-platform.test.js); "collisions in Chromium" (phase3-platform.browser.test.mjs) |
| Dynamic body pushing (opt-in) | WORKING | pushDynamicBodies option | "pushing: with pushDynamicBodies..." (phase3-character-platform.test.js); "collisions in Chromium" |
| Default: rigid body is an obstacle | WORKING | pushDynamicBodies defaults to false | "a dynamic rigid body blocks a controller..." (character-controller.test.js); "pushing is off by default" |
| Teleport / reposition | WORKING | setPosition | "teleport: setPosition moves..." (phase3-character-platform.test.js); phase3-platform.browser.test.mjs |
| Invalid inputs rejected | WORKING | requireVec, requirePositive, boolean checks | "invalid controller inputs..." and "pushDynamicBodies must be a boolean" (phase3-character-platform.test.js) |
| Disposal and repeated create/destroy | WORKING | disposeController | "repeated create/destroy cycles..." (200 cycles); "leak check: 300 cycles..." (WASM heap within 1.5x of warm baseline) |
| Character debug visualization | WORKING | debugCharacter, debugCharacters: capsule wireframe segments, state, velocity | "debug visualization: capsule segments lie on the capsule surface..." and "...lists only live controllers..." (phase3-character-platform.test.js) |
| Debug drawing in a renderer | NOT INTEGRATED | segments are data only; no renderer draws them yet | none |
| character-motor.ts (legacy motor) | WORKING | removed; behaviour tests moved to real Jolt | test/phase4-jolt-controller.test.js; mapping in docs/CHARACTER_MOTOR_MIGRATION.md |
| Stale src/physics/world3d.js | PARTIAL | not imported by any build or test; left in place | none (flagged for cleanup) |
| Desktop app copy of engine | BLOCKED | scripts/build-desktop-ui.mjs copies dist/; needs Windows and cargo | none run |
| Full monorepo TypeScript build | BLOCKED | out of memory on 3 GB machine | none |
| Windows installer and desktop smoke test | BLOCKED | no Windows or cargo here | none |
