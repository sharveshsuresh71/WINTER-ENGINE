# WINTER Engine: core engine and runtime, tasks 1–10

Measured on the uploaded repo (Node 22). `npm run build:winter` emits dist/ with 7 pre-existing
type errors (src/cli/winter.ts, src/game/recast-navigation/navigation-agent.ts, src/ui/authoring.ts).
None are in the files changed here.

Baseline before changes: 85/85 on core, engine, physics, constraint, event-queue and character tests.
Round 2 (this update): 112/112 on the set above plus four new files:
test/scene-atomic-load.test.js (6), test/scene-references.test.js (5), test/physics-soak.test.js (2).

## Round 2 changes
- src/core/scene.ts: entity-reference remapping. Components declare reference fields through
  registerComponent(name, { entityFields: ["target", "members[]"] }). The loader remaps every declared
  reference to the new id after all entities exist. Dangling references (pointing at an id not in the
  scene) fail validation before anything is created. Measured fix: a reference to the leader now resolves
  to the leader after a load with shifted ids.
- src/core/scene.ts: custom component types can be registered, so their data saves and loads. Built-in
  names cannot be re-registered.
- test/physics-soak.test.js: 3000 steps of body spawn and removal. Checks body count, event queue and that
  no constraint outlives its bodies.

## Round 1 changes
- src/core/scene.ts: new validateScene(). The loader validates the whole scene before creating any entity,
  and rolls back any entities it created if cloning fails partway. Before: a malformed scene could leave a
  partial world (measured: 2 leftover entities after a failed load; now 0).
- src/engine/engine.ts: loadScene validates via validateScene before clearing the world.
- test/scene-atomic-load.test.js: duplicate ids, missing components, non-object components,
  unknown component, rollback on clone failure, and exact round-trip of a valid scene.

## Per item
1. ECS integration: NOT production-level. ecs.ts is a Map-per-component store with no archetypes,
   no change tracking, and O(n) queries (first store's keys scanned). Works for small scenes. Acceptance
   tests for real gameplay workloads do not exist.
2. Scene serialization across complex projects: FIXED for references and custom components (round 2).
   Components must declare their entity-reference fields; undeclared id fields are not remapped, so any
   component that stores entity ids must register them. The engine's loadScene does not yet expose
   registerComponent; host code calls it from src/core/scene.ts. Not verified across a large real project.
3. Resource lifecycle and reference cleanup: PARTIAL. engine.destroy() disposes owned resources and
   reports failures via AggregateError; the ECS world is cleared. Not verified: that physics handles held
   by ECS components are released on entity destroy (the ECS has no link to physics bodies).
4. Character controller on moving platforms: IMPLEMENTED with tests (carry velocity added for one move,
   not on airborne or rising characters; test/phase3-character-platform.test.js).
5. Reliable pushing of rigid bodies: PARTIAL. pushDynamicBodies option exists (src/physics/world3d.ts) and
   contact events are emitted. Pushing reliability under load and at mass ratios is not tested.
6. Physics gameplay acceptance tests: PARTIAL. Hinge, distance, character and event-queue tests exist and
   pass (test/physics-constraints.test.js, physics3d.test.js). Missing: pushing scenarios, moving-platform
   scenes inside the engine loop, and gameplay scenarios end to end.
7. Constraint authoring in the editor: NOT STARTED. Constraints exist in the API only (addConstraint with
   hinge and distance). No editor UI.
8. Constraints survive save, load, export: NOT MET. Measured: a world with a hinge has constraintCount 1,
   and the serialized scene contains no constraint data. Constraints reference live body handles, which
   change on load, so this needs a stable id scheme for bodies first.
9. Runtime error recovery and crash diagnostics: PARTIAL. Engine has an error state, onError callback,
   and ECS system errors name the failing system. Electron crash-reopen tests exist (test/electron-crash-reopen.test.js).
   Not verified in this round.
10. Stability in long-running gameplay: PARTIAL. test/physics-soak.test.js runs 3000 steps of body churn
   and checks bounded body count, bounded event queue, and no orphaned constraints. Not yet a
   full-engine soak (rendering, ECS systems, audio) and not run for hours.

## Next steps, in order of risk
1. Give bodies stable ids, then serialize constraints (items 8, then 7). Still open.
2. Expose registerComponent through the engine API so game code does not import scene.ts directly.
3. Extend the soak test to the full engine loop (ECS systems plus physics) for a longer run.
4. Replace the ECS store with a tested acceptance suite before calling it production-level (item 1).
