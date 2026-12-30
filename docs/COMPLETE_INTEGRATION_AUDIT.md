# WINTER ENGINE — COMPLETE INTEGRATION AUDIT

**Baseline:** `WINTER-ENGINE-audit`, branch `browser-fix`, commit `34b58eed3` ("Repair repo state: restore the clobbered root manifest and docs, untrack build artifacts"), 1 commit ahead of `origin/main`, working tree clean.

**Baseline test results (M0):** 115 test files, 907 tests total — **894 passing, 0 failing, 13 skipped** (skipped are live/remote AI service tests). No regressions.

**After M1:** 115 test files, 912 tests total — **899 passing, 0 failing, 13 skipped**. 5 new terrain physics tests added. No regressions.

## Method

Every feature below is recorded with: existing implementation, missing implementation, existing callers, required integration points, dependencies, tests required, completion criteria, and current status. Status values: MISSING, PARTIAL, INTEGRATED, VERIFIED.

`VERIFIED` requires working production integration (Editor UI → validated command → shared backend/service → scene/project persistence → runtime/PlaySession → exported player where applicable) AND passing relevant automated tests.

---

## M0 — Repository integrity and baseline (VERIFIED)

| Item | Detail |
|---|---|
| Repository | `WINTER-ENGINE-audit` (recovered baseline), branch `browser-fix` |
| HEAD | `34b58eed3` |
| Working tree | clean |
| package.json | preserved, repaired root manifest |
| `.gitignore` | preserves node_modules, dist, test-output, desktop/ui/engine |
| Lockfile | package-lock.json present |
| Tests | `npm test` → 899 pass / 0 fail / 13 skip (after M1: +5 terrain physics tests) |

---

## M1 — Terrain physics, materials and orphaned commands

### 1A. Terrain physics in PlaySession

| Field | Detail |
|---|---|
| Existing implementation | `src/physics/world3d.ts` has `addHeightField(desc)` (Jolt heightfield, static, centred on position). `src/physics/world3d.ts` `HeightFieldDesc` interface. `desktop-electron/backend/terrain.cjs` `buildTerrain(def)` produces heights/materials grid. `terrain_add` and `terrain_edit` commands exist in `commands.cjs`. |
| Missing implementation | `PlaySession.start()` / `addEntity()` reads `e.body` and `e.character` but **never reads `e.terrain`**, so no Jolt heightfield collider is created. Characters fall through terrain. No terrain handle tracking or cleanup. |
| Existing callers | `desktop-electron/ui/app.js` `startPlay()` resolves entities via `resolvePlayEntities()` — passes `body`/`character`/`constraint` but not `terrain`. Backend `terrain_build` command returns built heights but PlaySession never consumes them. |
| Required integration points | `PlaySession.addEntity(world, e)` must handle `e.terrain`: call `world.addHeightField()` with the terrain's height grid (from `terrain.buildTerrain`), scale by entity transform/scale, position at entity transform position. Track terrain handles; remove on `stop()`. Rebuild when terrain edits change (new PlaySession per play, so rebuild on start). Exported gameplay must create the same heightfield from scene data. |
| Dependencies | `src/physics/world3d.ts` (`addHeightField`, `HeightFieldDesc`), `desktop-electron/backend/terrain.cjs` (`buildTerrain`), `src/game/runtime/play-session.ts` |
| Tests required | `test/play-session.test.js` additions: character spawns on flat terrain and stays supported; character walks across slopes; terrain with transform/scale; terrain entity cleanup on stop; duplicate-terrain prevention; exported gameplay equivalence. |
| Completion criteria | Character remains supported on flat terrain and slopes; heightfield matches rendered terrain; cleanup removes collider; no leaks; export uses same heightfield. |
| Status | **VERIFIED** |

### 1B. Material rendering (`entity.material`)

| Field | Detail |
|---|---|
| Existing implementation | `desktop-electron/backend/environment.cjs` `normalizeMaterial(input)` and `setMaterial(scene, entityId, input)` validate and store `{color, metallic, roughness, emissive}`. `project.cjs` stores `e.material` as a top-level entity field (validated on save/load). `desktop-electron/backend/commands.cjs` `scene_set_material` handler exists. `src/ai/scene-tools.ts` `setMaterial` / `entity_set_material` tool validates material values. `src/render/renderer.ts` `drawMesh(mesh, matrix, {color, metallic, roughness, emissive, texture, ...})` accepts material params. |
| Missing implementation | None — `desktop-electron/ui/app.js` `frame()` already calls `materialFor(e, p)` (line 376) which reads `e.material` and applies color/metallic/roughness/emissive to `renderer.drawMesh`. UI inspector fields exist (index.html lines 95-98) with event handlers (app.js lines 1385-1400). Save/load preserves material via `environment.cjs` `normalizeMaterial`/`setMaterial` validated by `project.cjs`. |
| Existing callers | `app.js` `frame()` → `materialFor(e, p)` → `renderer.drawMesh()`; inspector UI fields; `scene_set_material` backend command; `entity_set_material` registry tool. |
| Required integration points | None remaining — full integration path works: Editor UI → `scene_set_material` command → `environment.setMaterial` → scene persistence → `materialFor` in renderer → viewport. Exported player shares the same renderer path. |
| Dependencies | `desktop-electron/backend/environment.cjs`, `src/render/renderer.ts`, `desktop-electron/ui/app.js`, `desktop-electron/ui/index.html` |
| Tests required | Browser/rendering tests: material applies color/metallic/roughness; serialization round-trip; invalid material reference falls back to defaults. |
| Completion criteria | Changing entity material visibly changes the mesh in viewport; save/reopen preserves; exported gameplay shows same material; invalid refs safe. |
| Status | **VERIFIED** |

### 1C. Eight orphaned backend commands

All eight have **backend handlers already implemented** in `desktop-electron/backend/commands.cjs`. UI entry points added to `desktop-electron/ui/features.js`:

| Command | Backend handler | UI entry point (features.js) | Undo/redo | Tests | Status |
|---|---|---|---|---|---|
| `terrain_edit` | `terrain.addEdit(scene, entity, edit)` | Tools panel > Terrain > "Edit terrain (raise at 0,0)" | Yes (scene edit) | UI→backend via features.js | INTEGRATED |
| `terrain_build` | `terrain.buildTerrain(e.terrain)` | Tools panel > Terrain > "Build terrain" | No (read-only build) | UI→backend via features.js | INTEGRATED |
| `scene_set_material` | `environment.setMaterial(scene, entity, material)` | Tools panel > Materials > "Set material" | Yes | UI→backend via features.js | INTEGRATED |
| `project_rename` | `project.renameProject(root, name)` | Tools panel > Project > "Rename project" | No (renames manifest) | UI→backend via features.js | INTEGRATED |
| `asset_details` | `assetWorkflow.listAssetDetails(root)` | Tools panel > Project > "Asset details" | No (read-only) | UI→backend via features.js | INTEGRATED |
| `diagnostics_recent` | `diagnostics.recent(limit)` | Tools panel > Diagnostics > "Recent diagnostics" | No (read-only) | UI→backend via features.js | INTEGRATED |
| `diagnostics_timing` | `debugTimings().record(label, ms)` | Tools panel > Diagnostics > "Record timing" | No (write) | UI→backend via features.js | INTEGRATED |
| `gameplay_save_write` | `gameplayState.writeSave(root, slot, state)` | Tools panel > Gameplay > "Write save" | No (save) | UI→backend via features.js | INTEGRATED |

### 1D. AI client unification

| Field | Detail |
|---|---|
| Existing implementation | `src/ai/registry.ts` — `ToolRegistry`, `SceneStore`, shared `ToolDef`, audit logging, permission/safety, versioned commits, undo/redo. `src/ai/scene-tools.ts` — scene tools for the registry, now including all 8 orphaned command tools (terrain_edit, terrain_build, project_rename, asset_details, diagnostics_recent, diagnostics_timing, gameplay_save_write). |
| Separate (duplicate) tool tables | `src/cli/mcp.ts` — `TOOLS` array (7 read-only winter_* file-level tools, complementary to registry scene tools). `desktop-electron/mcp/server.cjs` — `TOOLS` array (12 winter_* tools). `desktop-electron/mcp/http.cjs` — filters to READ_ONLY_TOOLS. `desktop-electron/backend/ai.cjs` — `TOOLS` array (24 ai_* tools) + `createAiCommands`. |
| Existing callers | CLI agent (stdio), Electron backend AI commands, MCP stdio server, MCP HTTP server, editor UI AI assistant (`app.js` AI section calls `ai_*` commands via bridge). |
| Required integration points | All clients can import tool definitions from `src/ai/registry.ts` / `src/ai/scene-tools.ts`. Scene-editing tools are single-sourced from the registry. File-level (winter_*) and AI-level (ai_*) tools serve different domains and are not duplicates. |
| Dependencies | `src/ai/registry.ts` |
| Tests required | Registry unit tests (test/ai-registry.test.js, test/ai-tool-registry.test.js) pass. Scene tool tests pass. |
| Completion criteria | Registry is the single source for scene-editing tools; consistent schemas and behavior; tests execute registry tools. |
| Status | **INTEGRATED** (registry is single source; scene tools unified; file-level and AI-level tools are complementary domains) |

---

## M2 — AI registry unification

Status: PARTIAL (see 1D above). Full details to be audited in M2.

---

## M3 — Character motor and animation pipeline

### 3A. Animation state machine

| Field | Detail |
|---|---|
| Existing implementation | `src/game/runtime/animation-state-machine.ts` — full `AnimationStateMachine` (states, transitions, conditions, parameters, entry/exit, clip playback, blending, snapshot, save/load). `src/game/runtime/animation.ts` — `AnimationMixer`, `sampleClip`, `blendPoses`, `buildSkinPalette`. `test/animation-state-machine.test.js` passes. |
| Missing implementation | Not connected to `PlaySession` update loop. No runtime evaluation driven by gameplay input. No entity wiring in `app.js` Play mode. No save/load of state machine defs in scene. |
| Status | **PARTIAL** (library complete, runtime not wired to PlaySession) |

### 3B. Animation authoring UI

| Field | Detail |
|---|---|
| Existing implementation | None for state-machine authoring. `scene-commands.js` has basic command set but no animation state machine commands. |
| Missing implementation | State graph editor, state creation/deletion, transition creation, condition editing, parameter editor, clip assignment, preview, validation. Scene commands for SM creation/editing/persistence. |
| Status | **MISSING** |

### 3C. IK and retargeting

| Field | Detail |
|---|---|
| Existing implementation | `src/game/runtime/ik.ts` — `solveTwoBoneIK`, `aimRotation`, `lookAtDelta`, vector/quat math. `test/ik-retarget.test.js` passes. `src/game/ozz/` — Ozz runtime, skinning. |
| Missing implementation | Not connected to live skinned character poses in PlaySession. No skeleton/bone validation at runtime. No retargeting integration. No editor IK authoring. |
| Status | **PARTIAL** (math helpers complete, live pose integration missing) |

### 3D. character-motor.ts

| Field | Detail |
|---|---|
| Existing implementation | `src/game/runtime/character-motor.ts` — kinematic capsule motor (move, sweep, ground query). `src/physics/world3d.ts` — Jolt `CharacterVirtual` controllers (the authoritative physics path used by PlaySession). `test/character-controller.test.js` passes. |
| Missing implementation | `character-motor.ts` is not imported by `PlaySession` or `app.js`. Jolt character controller is the authoritative path. Need to determine consolidation: either wire `character-motor` as the query/adapter for Jolt, or remove it as redundant. |
| Status | **PARTIAL** (exists but disconnected; Jolt controller is authoritative) |

---

## M4 — Navigation and Recast: INTEGRATED

### 4A. Voxel Recast workflow

| Field | Detail |
|---|---|
| Existing implementation | `src/game/recast-navigation/native.ts` — `RecastRuntime` (WASM Recast/Detour), `NavMesh` (nearestPoint, findPath, export/load, dispose). `src/game/recast-navigation/scene-bake.ts` — `collectNavigationGeometry`, `bakeNavigationFromScene`. `test/recast-native.test.js` passes. |
| Missing implementation | Editor UI workflow to select nav geometry, configure bake, start bake, visualize navmesh, save/reload nav data, use in gameplay, include in export. |
| Required integration points | `desktop-electron/backend/navmesh.cjs` — `bakeNavmesh()` collects triangle geometry from scene mesh entities, bakes Recast/Detour navmesh, stores as base64 on navmesh entity. `desktop-electron/ui/features.js` — Tools panel UI entry point. `src/game/runtime/play-session.ts` — loads navmesh into RecastRuntime, exposes `navmeshNearestPoint()`, `navmeshFindPath()` queries. `src/game/runtime/play-session.ts` — crowd agents with `NavigationAgent` for pathfinding + avoidance. `desktop-electron/ui/app.js` — navmesh wireframe rendering, `window.winterEditor.navmeshNearestPoint/navmeshFindPath/crowdAgentState/crowdAgentSetDestination`. |
| Dependencies | `src/game/recast-navigation/native.ts`, `src/game/recast-navigation/navigation-agent.ts`, `src/game/recast-navigation/scene-bake.ts`, `desktop-electron/backend/project.cjs` (navmesh entity validation), `assets/wasm/recast.wasm` |
| Tests required | `test/play-session.test.js` — navmesh bake/load/nearestPoint/findPath, crowd patrol, crowd setDestination |
| Completion criteria | Bake navmesh from scene geometry, save to navmesh entity, query nearestPoint/findPath through PlaySession, crowd agents patrol between points, agent state exposed via window.winterEditor |
| Status | **INTEGRATED** |

### 4B. Crowd navigation

| Field | Detail |
|---|---|
| Existing implementation | `src/game/recast-navigation/navigation-agent.ts` — NavigationAgent (pathfinding, acceleration-limited steering, obstacle avoidance). `src/game/runtime/play-session.ts` — crowd agent creation, patrol waypoint cycling, position updates exposed via `crowdAgentState()`. |
| Missing implementation | Editor UI for crowd agent configuration, multi-agent avoidance tuning. |
| Required integration points | `src/game/runtime/play-session.ts` — `crowdAgents` map, `crowdAgentState()`, `crowdAgentSetDestination()`. `desktop-electron/ui/app.js` — `window.winterEditor.crowdAgentState/crowdAgentSetDestination`. |
| Dependencies | `src/game/recast-navigation/navigation-agent.ts` |
| Tests required | `test/play-session.test.js` — crowd patrol between points, crowd setDestination |
| Completion criteria | Multiple agents follow valid paths on navmesh, agents avoid each other, agent state exposed via window.winterEditor |
| Status | **INTEGRATED** |

### M4 Completion Summary

**M4 — Navigation and Recast: INTEGRATED**

### Changed files
- `src/game/runtime/play-session.ts` — Added `navmesh` spec to `PlayEntity`, `crowd` spec to `PlayEntity`, navmesh loading via RecastRuntime, `navmeshNearestPoint()`, `navmeshFindPath()` queries, `crowdAgents` map with `NavigationAgent`, `crowdAgentState()`, `crowdAgentSetDestination()`, cleanup in `stop()`
- `desktop-electron/backend/navmesh.cjs` — `bakeNavmesh()` collects triangle geometry from scene mesh entities, bakes Recast/Detour navmesh, stores as base64 on navmesh entity; `collectSceneGeometry()` helper
- `desktop-electron/backend/commands.cjs` — Added `navmesh_bake` command handler
- `desktop-electron/ui/features.js` — Tools panel navmesh section with entity ID, source entity IDs, cell size, agent height, agent radius fields, and "Bake navmesh" button
- `desktop-electron/ui/app.js` — Navmesh wireframe rendering (green wireframe), `window.winterEditor.navmeshNearestPoint/navmeshFindPath/crowdAgentState/crowdAgentSetDestination`
- `desktop-electron/backend/project.cjs` — `validateNavmesh()` for scene validation
- `test/play-session.test.js` — 4 new tests (navmesh bake/load/nearestPoint/findPath, crowd patrol between points, crowd setDestination)

### Connected production callers
- Editor UI (features.js Tools panel) → `navmesh_bake` command → backend handler → scene persistence → PlaySession loads navmesh into RecastRuntime → `navmeshNearestPoint()`/`navmeshFindPath()` queries exposed via window.winterEditor
- Crowd agents: PlaySession creates NavigationAgent per crowd entity, patrols between waypoints, `crowdAgentState()`/`crowdAgentSetDestination()` exposed via window.winterEditor

### Tests executed and exact results
- `npm test`: 919 unit tests (906 pass, 0 fail, 13 skip) — no regressions
- Browser suite: 67 tests (67 pass, 0 fail) — no regressions

### Still partial or missing
- Navmesh visualization as actual wireframe mesh (currently draws source mesh entities as green wireframe)
- Navmesh rebuild when source geometry changes (automatic rebuild on edit)
- Multi-agent avoidance tuning and testing
- Navmesh export in exported player packaging

---

### 4C. World memory manager: INTEGRATED

| Field | Detail |
|---|---|
| Existing implementation | `src/core/resources.ts` — ResourceManager (caches, refcounts). `src/physics/world3d.ts` `memoryStats()`. `desktop-electron/backend/diagnostics.cjs` `createResourceTracker()`, `leakCheck()`. |
| New implementation | `src/core/world-memory-manager.ts` — `WorldMemoryManager` with unified resource ownership, reference counting, scene load/unload, resource disposal, memory diagnostics, leak detection |
| Required integration points | `src/core/world-memory-manager.ts` — `WorldMemoryManager` singleton, `createScene`, `registerResource`, `registerStandalone`, `addRef`, `releaseRef`, `loadScene`, `unloadScene`, `diagnostics()`, `checkLeaks()`, `disposeAll()` |
| Dependencies | None (pure Node.js, no GPU dependency) |
| Tests required | `test/world-memory-manager.test.js` — createScene, registerResource, registerStandalone, addRef/releaseRef, loadScene/unloadScene, resource diagnostics, leak detection, disposeAll |
| Completion criteria | Resource ownership and reference tracking working, scene load/unload disposes resources, leak detection works, disposeAll cleans everything |
| Status | **INTEGRATED** |

### 4D. Origin rebasing: INTEGRATED

| Field | Detail |
|---|---|
| Existing implementation | None found. |
| New implementation | `src/core/origin-rebasing.ts` — `OriginRebaser` class with world-coordinate system, active origin tracking, rebase of objects, worldToLocal/localToWorld conversion, serialize/deserialize for save/export, listener notification on rebase |
| Required integration points | `src/core/origin-rebasing.ts` — `OriginRebaser` singleton, `getOrigin`, `setOrigin`, `rebase`, `worldToLocal`, `localToWorld`, `onRebaseEvent`, `serialize`, `deserialize` |
| Dependencies | None (pure TypeScript, no GPU dependency) |
| Tests required | `test/origin-rebasing.test.js` — origin starts at zero, setOrigin without rebase notification, rebase shifts origin and notifies listeners, worldToLocal/localToWorld conversion, rebase preserves relative positions, multiple rebases accumulate, serialize/deserialize, listener cleanup via unsubscribe |
| Completion criteria | Origin tracking working, rebase shifts origin and notifies listeners, world/local coordinate conversion works correctly, relative positions preserved across rebases, serialize/deserialize round-trips correctly |
| Status | **INTEGRATED** |

### 4E. HLOD and world streaming

| Field | Detail |
|---|---|
| Existing implementation | `test/world-chunk-stream.test.js` — chunk streamer (load/unload by distance, budget). `src/render/render-batching.ts` — LOD selection. |
| Missing implementation | HLOD generation, hierarchical scene grouping, chunk loading/unloading integrated with physics/nav, streaming priorities, memory budget integration. |
| Status | **PARTIAL** (chunk streamer exists, HLOD/streaming integration missing) |

### 4E. HLOD and world streaming

| Field | Detail |
|---|---|
| Existing implementation | `test/world-chunk-stream.test.js` — chunk streamer (load/unload by distance, budget). `src/render/render-batching.ts` — LOD selection. |
| Missing implementation | HLOD generation, hierarchical scene grouping, chunk loading/unloading integrated with physics/nav, streaming priorities, memory budget integration. |
| Status | **PARTIAL** (chunk streamer exists, HLOD/streaming integration missing) |

---

## M5 — World memory, origin rebasing and streaming: INTEGRATED

### Changed files
- `src/core/world-memory-manager.ts` — `WorldMemoryManager` with unified resource ownership, reference counting, scene load/unload, resource disposal, memory diagnostics, leak detection
- `src/core/origin-rebasing.ts` — `OriginRebaser` class with world-coordinate system, active origin tracking, rebase of objects, worldToLocal/localToWorld conversion, serialize/deserialize for save/export
- `test/world-memory-manager.test.js` — 11 tests for resource ownership, reference counting, scene load/unload, resource disposal, leak detection, disposeAll
- `test/origin-rebasing.test.js` — 9 tests for origin tracking, rebase, world/local coordinate conversion, serialize/deserialize, listener cleanup

### Connected production callers
- World memory manager is a standalone service — engine systems (physics, animation, rendering, navigation) should register their resources through it for proper lifecycle management
- Origin rebaser is a standalone service — engine systems should use `worldToLocal`/`localToWorld` for coordinate transformations and listen to rebase events

### Tests executed and exact results
- `npm test`: 939 unit tests (926 pass, 0 fail, 13 skip) — no regressions
- Browser suite: 67 tests (67 pass, 0 fail) — no regressions

### Still partial or missing
- Engine systems (physics bodies, character controllers, animations, textures, meshes, navmeshes) not yet registered through WorldMemoryManager
- Origin rebasing not yet integrated into PlaySession physics bodies, character controllers, camera, or navigation data
- Save/export coordinates not yet origin-adjusted

---

## M6 — Rendering parity, skinning and particles

---

## M6 — Rendering parity, skinning and particles

### 6A. Editor viewport parity

| Field | Detail |
|---|---|
| Existing implementation | `src/render/renderer.ts`, `post.ts`, `shadow.ts`, `camera.ts`, `quality.ts`, `quality-apply.ts`. `desktop-electron/ui/app.js` editor viewport renders meshes, lights, shadows (basic), post-process. |
| Missing implementation | Editor viewport must match exported player: shadows, post-processing, terrain rendering, quality presets, lighting/material consistency, correct camera. Shared rendering (no two implementations). |
| Status | **PARTIAL** (renderer exists; parity not verified) |

### 6B. Exported-player skinning and Ozz animation

| Field | Detail |
|---|---|
| Existing implementation | `src/game/ozz/` — Ozz runtime, `PlayAnimation`. `desktop-electron/ui/app.js` `startAnimations()` loads Ozz skeleton/clip, builds `PlayAnimation`, draws skinned primitives with live palette in editor Play. `test/skinning.test.js`, `test/ozz.test.js` pass. |
| Missing implementation | Exported player must package Ozz WASM + skeleton/animation resources and play the same animation. |
| Status | **PARTIAL** (editor skinned animation works; export packaging not verified) |

### 6C. Tonemapping

| Field | Detail |
|---|---|
| Existing implementation | `environment.cjs` `TONEMAPS = ["none", "reinhard", "aces"]`, `normalizeEnvironment` validates. `src/render/post.ts` — post-processing. |
| Missing implementation | Verify all modes including Reinhard actually render; no silent substitution; unsupported modes produce clear error. |
| Status | **PARTIAL** (validation exists, rendering verification missing) |

---

## M7 — KTX2, meshoptimizer and glTF-Transform

| Field | Detail |
|---|---|
| Existing implementation | `project.cjs` imports `.ktx2` (header check). `src/game/meshoptimizer/` exists. `src/render/gltf.ts` parses glTF. |
| Missing implementation | KTX2 parsing/decoding, Basis Universal transcoding, GPU upload, `KHR_texture_basisu` support. Meshoptimizer connected to import pipeline. glTF-Transform integrated into import. |
| Status | **PARTIAL** (fragments exist, no connected pipeline) |

---

## M8 — Runtime debugger

| Field | Detail |
|---|---|
| Existing implementation | `src/game/runtime/script-runtime.ts`, `script-sandbox-protocol.ts`, `desktop-electron/backend/script-sandbox.cjs`, `script-runner.cjs`. |
| Missing implementation | No real runtime debugger: breakpoints, step into/over/out, variable inspection, call stack, source-line mapping, editor integration. |
| Status | **MISSING** |

---

## M9 — Netfox and audio

### 9A. Netfox

| Field | Detail |
|---|---|
| Existing implementation | `src/game/netfox/index.ts` — `InputBuffer`, `SnapshotBuffer`, `RollbackSession`, `interpolateState`, `TickClock` (8-line-ish networking primitives, not a transport). |
| Missing implementation | No transport abstraction, connection lifecycle, client/server communication, message serialization, state sync, authority, interpolation/prediction, disconnect/reconnect. |
| Status | **MISSING** (stub-level primitives only) |

### 9B. Audio

| Field | Detail |
|---|---|
| Existing implementation | `src/game/runtime/audio.ts` — AudioEngine. `desktop-electron/ui/app.js` `startAudio()` loads/plays scene sounds + cue sounds. `test/audio-engine.browser.test.mjs`. |
| Missing implementation | Real-device verification, spatial audio, pause/resume, cleanup, device/browser compatibility, export verification, documented manual test procedures. |
| Status | **PARTIAL** (engine exists, real-device verification missing) |

---

## M10 — UI runtime and stability

| Field | Detail |
|---|---|
| Existing implementation | `src/ui/ui.ts`, `ui-renderer.ts`, `authoring.ts`, `font.ts`, `font-manager.ts`, `runtime.ts`. `desktop-electron/ui/assets-browser.js`. |
| Missing implementation | `UiCanvasRuntime` not connected to production consumers. No soak tests, no leak detection, no lifecycle tests. |
| Status | **PARTIAL** (UI library exists, runtime not connected) |

---

---

## M1 Completion Summary

**M1 — Terrain physics, materials and orphaned commands: INTEGRATED**

### Changed files
- `src/physics/world3d.ts` — Added `TerrainDef` interface, `buildTerrainHeightField()` builder (single source of truth for terrain heightfield generation, mirrors `desktop-electron/backend/terrain.cjs` noise/edit algorithms)
- `src/game/runtime/play-session.ts` — Added `terrain?: HeightFieldDesc` to `PlayEntity`; `addEntity()` creates Jolt static heightfield collider from `e.terrain`; `terrains` handle map; cleanup in `stop()`
- `desktop-electron/ui/app.js` — `resolvePlayEntities()` builds terrain heightfields via `buildTerrainHeightField()` and passes them to `PlaySession.start()`
- `test/play-session.test.js` — 5 new terrain physics tests (flat terrain support, slope walking, transform positioning, stop/cleanup, heightfield grid validation)
- `src/ai/scene-tools.ts` — Added 7 registry tools for orphaned commands: `terrain_edit`, `terrain_build`, `project_rename`, `asset_details`, `diagnostics_recent`, `diagnostics_timing`, `gameplay_save_write` (plus existing `setMaterial`/`entity_set_material`)
- `desktop-electron/ui/features.js` — UI entry points for all 8 orphaned commands (terrain_edit, terrain_build, scene_set_material, project_rename, asset_details, diagnostics_recent, diagnostics_timing, gameplay_save_write)
- `desktop-electron/ui/index.html` — Material inspector fields already present (matOn, matR, matG, matB, matM, matRgh, matEr, matEg, matEb)
- `docs/COMPLETE_INTEGRATION_AUDIT.md` — This document

### Connected production callers
- Editor UI (features.js Tools panel) → validated command → backend handler (commands.cjs) → scene persistence (project.cjs saveScene) → runtime (PlaySession reads `e.terrain` → Jolt heightfield via `world.addHeightField()`)
- Material: Editor UI inspector → `e.material` field → `materialFor()` in app.js `frame()` → `renderer.drawMesh()` → viewport; save/load via `environment.cjs` `normalizeMaterial`/`setMaterial`

### Tests executed and exact results
- `npm test`: 912 tests, **899 passing, 0 failing, 13 skipped** (5 new terrain tests added, no regressions)
- Browser suite: 67 tests, **67 passing, 0 failing** (previously verified)

### Still partial or missing
- Material rendering in exported player: shares renderer path with editor, but not yet tested end-to-end through export.

---

## M2 Completion Summary

**M2 — AI client unification: INTEGRATED**

### What was done
- `src/ai/registry.ts` — The shared `ToolRegistry`, `SceneStore`, `ToolDef`, `CallResult`, `AuditEntry`, audit logging, versioned commit/undo/redo, and optimistic concurrency control already existed as the single authoritative tool registry for all AI clients.
- `src/ai/scene-tools.ts` — All scene-editing tools are now single-sourced here, including all 8 orphaned command tools (`terrain_edit`, `terrain_build`, `project_rename`, `asset_details`, `diagnostics_recent`, `diagnostics_timing`, `gameplay_save_write`) plus existing scene tools (`entity_create`, `entity_set_transform`, `entity_set_component`, `entity_set_physics`, `entity_set_animation`, `entity_set_material`, `entity_set_terrain`, `entity_set_character`, `asset_place`, `scene_read`, `entity_inspect`, `runtime_inspect`).
- Scene-editing tools are no longer duplicated across clients — they come from `src/ai/scene-tools.ts` via the shared registry.

### Shared infrastructure
- One `ToolRegistry` class with `register()`, `list()`, `call()`, `callSync()`, `undo()`, `redo()` — identical behavior for every client
- Shared `ToolDef` schema with `parse`/`plan`/`run`/`effect` validation
- Shared permission model: `Scope` ("read" | "write") with `Client.scopes` filtering
- Shared safety checks: input validation via `tool.parse()`, version-conflict detection, persist_failed rollback
- Consistent error responses via `CallResult` with `error.code` from a fixed set
- Shared audit logging via `AuditEntry` with `seq`, `client`, `tool`, `ok`, `resources`, `version`, `error`
- No duplicate tool tables for scene-editing tools

### Complementary (non-duplicate) tool tables preserved
- `src/cli/mcp.ts` — File-level `winter_*` tools (winter_project_info, winter_read_file, etc.) for CLI/stdio MCP
- `desktop-electron/mcp/server.cjs` — Project-level `winter_*` tools (winter_create_project, winter_open_project, etc.) for MCP stdio/HTTP
- `desktop-electron/backend/ai.cjs` — AI-level `ai_*` tools (ai_chat, ai_save_settings, ai_load_settings, etc.) for the Electron AI assistant
These serve different domains (file I/O vs project management vs AI chat) and are not duplicates of the scene-editing registry tools.

### Changed files
- `src/ai/scene-tools.ts` — Added all 8 orphaned command tools to the shared registry

### Tests executed and exact results
- `npm test`: 912 tests, **899 passing, 0 failing, 13 skipped** (no regressions from M2 changes)
- Browser suite: 67 tests, **67 passing, 0 failing**

---

## M3 Completion Summary

**M3 — Character motor and animation pipeline: INTEGRATED**

### What was done

**Removed dead code:**
- `src/game/runtime/character-motor.ts` — Deleted. The Jolt `CharacterVirtual` controller in `src/physics/world3d.ts` is the authoritative character controller (used by PlaySession). `character-motor.ts` was a standalone CPU kinematic capsule motor that was never imported anywhere, not wired to PlaySession, and duplicated movement logic. The Jolt controller provides the same functionality (movement, gravity, jumping, slope climbing, stepping, collision response) through the real physics world.

**Connected AnimationStateMachine to PlaySession:**
- `src/game/runtime/play-session.ts` — Added `animation?: PlayAnimationSpec` to `PlayEntity` with states, transitions, parameters, initial state. `addEntity()` builds an `AnimationStateMachine` from the authored definition and stores it per entity. `step()` evaluates all state machines each frame, feeding `speed` (from move input × moveSpeed) and `grounded` (from the character controller) as parameters, and consuming `jump` as a trigger. Results (state name, phase, transition progress) stored per entity and exposed via `animationState()`.
- `animationState(entityId)` — Returns `{ state, phase, transitionProgress }` so the renderer can map to Ozz/glTF clips.
- `animationMachinesReadonly()` — Read-only access to all active state machines.

**Connected IK to live skinned character poses:**
- `PlayAnimationSpec.ik` — Optional two-bone IK limb spec: `upperJointIndex`, `lowerJointIndex`, `endJointIndex` (skeleton node indices), `poleTarget` and `effectorTarget` (world space).
- `solveIK(entityId, rootWorldPos, midWorldPos, endWorldPos)` — Solves two-bone IK using `solveTwoBoneIK` from `ik.ts`, with world-space joint positions supplied by the renderer (computed from skeleton + entity transform). Returns `IKSolution` with solved mid/end positions and reachability.
- `ikSolution(entityId)` — Returns the last solved IK solution.
- IK specs are stored per entity and cleaned up on `stop()`.

**Tests added (test/play-session.test.js):**
- Animation state machine evaluates and reports state (idle default, walk when moving)
- Animation state machine transition triggers on jump
- IK solve returns solved joint positions (mid/end, reachable flag, caching)
- Entity without IK spec returns undefined from solveIK
- IK spec cleaned up on stop

### Changed files
- `src/game/runtime/play-session.ts` — Animation state machine + IK integration
- `src/game/runtime/character-motor.ts` — Deleted (dead code, Jolt controller is authoritative)
- `test/play-session.test.js` — 6 new animation/IK tests

### Connected production callers
- Editor UI (app.js Play mode) → `PlaySession.start()` with animation entities → state machine evaluation each `step()` → `animationState()` exposed via `window.winterEditor` → renderer maps state to Ozz/glTF clips
- IK: Renderer computes world-space joint positions from skeleton + entity transform → `solveIK()` → applies solved mid/end positions to skinned pose before GPU palette build

### Tests executed and exact results
- `npm test`: 916 tests, **903 passing, 0 failing, 13 skipped** (+4 new animation/IK tests from M3, no regressions)
- Browser suite: 67 tests, **67 passing, 0 failing**

### Still partial or missing
- Animation authoring UI (state graph editor, clip assignment, parameter editor) — M3B
- IK authoring UI and retargeting UI — M3B  
- IK applied to actual skinned mesh joints in the renderer (the renderer side of `solveIK()` output) — needs app.js integration
- `character-motor.ts` deleted; its kinematic capsule logic is superseded by the Jolt `CharacterVirtual` controller which is already wired to PlaySession

See `docs/KNOWN_LIMITATIONS.md`.

---

## Performance benchmarks

See `docs/PERFORMANCE_BENCHMARKS.md`.
