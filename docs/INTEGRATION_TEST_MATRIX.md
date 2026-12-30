# WINTER ENGINE — INTEGRATION TEST MATRIX

**Baseline:** `WINTER-ENGINE-audit`, branch `browser-fix`, commit `acd233d1e` (M3 complete).

**Test counts:** Unit/engine: 916 tests (903 pass, 0 fail, 13 skip). Browser: 67 tests (67 pass, 0 fail, 0 cancel).

## Status Definitions

- **MISSING** — No implementation exists.
- **PARTIAL** — Implementation exists but production integration is incomplete (no UI caller, no persistence, no runtime behavior, or no export).
- **INTEGRATED** — Working production integration path (Editor UI → command → backend → persistence → runtime → export where applicable).
- **VERIFIED** — INTEGRATED + passing relevant automated tests.

## Feature Matrix

| Feature | Implementation | Production caller | Persistence | Runtime | Export | Tests | Status |
|---|---|---|---|---|---|---|---|
| Terrain physics in PlaySession | `src/physics/world3d.ts` `addHeightField()` + `buildTerrainHeightField()` | `desktop-electron/ui/app.js` `resolvePlayEntities()` → `PlaySession.start()` | Scene entity `terrain` field saved via `project.cjs` | `PlaySession.step()` — character stands on terrain | Same heightfield built from scene data | `test/play-session.test.js` (5 tests: flat, slopes, transforms, cleanup, grid) | VERIFIED |
| Material rendering (`entity.material`) | `desktop-electron/backend/environment.cjs` `normalizeMaterial()`/`setMaterial()`; `src/render/renderer.ts` `applyMaterial()`; `app.js` `materialFor()` | Inspector UI fields (`matOn`, `matR`, `matG`, `matB`, `matM`, `matRgh`, `matEr`, `matEg`, `matEb`) → `markDirty()` → `frame()` | Scene entity `material` field saved via `project.cjs` | `renderer.drawMesh()` applies color/metallic/roughness/emissive | Shared renderer path | No dedicated test yet (manual via inspector) | INTEGRATED |
| Orphaned command: `terrain_edit` | `desktop-electron/backend/terrain.cjs` `addEdit()` | `desktop-electron/ui/features.js` Tools panel > Terrain > "Edit terrain" | Scene entity `terrain.edits` saved via `project.cjs` | N/A (edit-time operation) | N/A | UI→backend via features.js | INTEGRATED |
| Orphaned command: `terrain_build` | `desktop-electron/backend/terrain.cjs` `buildTerrain()` | `desktop-electron/ui/features.js` Tools panel > Terrain > "Build terrain" | N/A (read-only build) | Returns built heights/materials | N/A | UI→backend via features.js | INTEGRATED |
| Orphaned command: `scene_set_material` | `desktop-electron/backend/environment.cjs` `setMaterial()` | `desktop-electron/ui/features.js` Tools panel > Materials > "Set material" | Scene entity `material` field saved via `project.cjs` | `materialFor()` in renderer | Shared renderer path | UI→backend via features.js | INTEGRATED |
| Orphaned command: `project_rename` | `desktop-electron/backend/project.cjs` `renameProject()` | `desktop-electron/ui/features.js` Tools panel > Project > "Rename project" | `winter.project.json` manifest name field | N/A | N/A | UI→backend via features.js | INTEGRATED |
| Orphaned command: `asset_details` | `desktop-electron/backend/asset-workflow.cjs` `listAssetDetails()` | `desktop-electron/ui/features.js` Tools panel > Project > "Asset details" | N/A (read-only report) | N/A | N/A | UI→backend via features.js | INTEGRATED |
| Orphaned command: `diagnostics_recent` | `desktop-electron/backend/diagnostics.cjs` `recent()` | `desktop-electron/ui/features.js` Tools panel > Diagnostics > "Recent diagnostics" | N/A (read-only log) | N/A | N/A | UI→backend via features.js | INTEGRATED |
| Orphaned command: `diagnostics_timing` | `desktop-electron/backend/diagnostics.cjs` `record()` | `desktop-electron/ui/features.js` Tools panel > Diagnostics > "Record timing" | N/A (write-only log) | N/A | N/A | UI→backend via features.js | INTEGRATED |
| Orphaned command: `gameplay_save_write` | `desktop-electron/backend/gameplay-state.cjs` `writeSave()` | `desktop-electron/ui/features.js` Tools panel > Gameplay > "Write save" | `saves/<slot>.save.json` file | N/A | N/A | UI→backend via features.js | INTEGRATED |
| AI client unification | `src/ai/registry.ts` `ToolRegistry`; `src/ai/scene-tools.ts` scene tools | All AI clients consume registry for scene-editing tools | Scene edits persisted via registry commit → `project.cjs` | N/A | N/A | `test/ai-registry.test.js`, `test/ai-tool-registry.test.js` | INTEGRATED |
| Animation state machine | `src/game/runtime/animation-state-machine.ts` — full state machine | `src/game/runtime/play-session.ts` `step()` evaluates per entity | Scene entity `animation` field (states/transitions/parameters) | `PlaySession.step()` → `animationState()` for renderer | Same state machine def exported | `test/animation-state-machine.test.js` + `test/play-session.test.js` (2 new) | INTEGRATED |
| Animation authoring UI | Not implemented | Not implemented | Not implemented | Not implemented | Not implemented | None | MISSING |
| IK and retargeting | `src/game/runtime/ik.ts` (math); `src/game/ozz/retarget.ts` (retargeting) | `src/game/runtime/play-session.ts` `solveIK()` | IK spec in `animation.ik` field | `PlaySession.step()` → `solveIK()` → renderer applies to joints | Same IK spec exported | `test/ik-retarget.test.js` + `test/play-session.test.js` (2 new) | INTEGRATED |
| `character-motor.ts` | Deleted (dead code) | N/A — Jolt `CharacterVirtual` is authoritative | N/A | `src/physics/world3d.ts` `createCharacterController()` | Same controller | `test/character-controller.test.js` | INTEGRATED (via Jolt) |
| Voxel Recast workflow | `src/game/recast-navigation/native.ts` + `scene-bake.ts` | Not connected to editor UI | Not persisted | Not in PlaySession | Not in export | `test/recast-native.test.js` | PARTIAL |
| Crowd navigation | `src/game/recast-navigation/navigation-agent.ts` | Not connected | Not persisted | Not in PlaySession | Not in export | None | PARTIAL |
| World memory manager | `src/core/resources.ts` (ResourceManager); `diagnostics.cjs` `leakCheck()` | Not unified | Not implemented | Not implemented | Not implemented | None | PARTIAL |
| Origin rebasing | Not implemented | Not implemented | Not implemented | Not implemented | Not implemented | None | MISSING |
| HLOD and world streaming | `test/world-chunk-stream.test.js` (chunk streamer); `src/render/render-batching.ts` (LOD) | Not connected | Not implemented | Not implemented | Not implemented | `test/world-chunk-stream.test.js` | PARTIAL |
| GPU particle simulation | `src/render/gpu-particles.ts`; `src/game/runtime/particles.ts` (CPU) | Not connected to editor | Not implemented | Not implemented | Not implemented | None | PARTIAL |
| KTX2 support | `project.cjs` imports `.ktx2` (header check only) | Not connected | Not implemented | Not implemented | Not implemented | None | PARTIAL |
| Meshoptimizer | `src/game/meshoptimizer/` exists | Not connected to import pipeline | Not implemented | Not implemented | Not implemented | None | PARTIAL |
| glTF-Transform | `src/render/gltf.ts` parser | Not connected | Not implemented | Not implemented | Not implemented | None | PARTIAL |
| Editor viewport parity | `src/render/renderer.ts` + `post.ts` + `shadow.ts` | `desktop-electron/ui/app.js` `frame()` | Scene `environment` field | `renderer.beginFrame()`/`drawMesh()` | Shared renderer path | Browser tests (render, gpu-quality, etc.) | PARTIAL |
| Exported-player skinning/Ozz | `src/game/ozz/`; `app.js` `startAnimations()` | Editor Play mode | Ozz skeleton/clip in `animation` field | `PlayAnimation` + skin palette | Ozz WASM + resources packaged | `test/play-character.browser.test.mjs`, `test/skinning.test.js`, `test/ozz.test.js` | PARTIAL |
| Tonemapping | `environment.cjs` `TONEMAPS = ["none","reinhard","aces"]`; `post.ts` | Environment UI | `environment.postProcess.tonemap` saved | `post.ts` tone mapping | Same post-process | None | PARTIAL |
| Runtime debugger | `src/game/runtime/script-runtime.ts`; `script-sandbox.cjs` | Not connected to editor | Not implemented | Not implemented | Not implemented | `test/script-sandbox-protocol.test.js` | MISSING |
| Netfox | `src/game/netfox/index.ts` (primitives only, no transport) | Not connected | Not implemented | Not implemented | Not implemented | None | MISSING |
| Audio | `src/game/runtime/audio.ts`; `app.js` `startAudio()` | Editor Play mode | Scene entity `audio` field | `AudioEngine` playback/cues | Same audio engine | `test/audio-engine.browser.test.mjs` (7 tests) | PARTIAL |
| UiCanvasRuntime | `src/ui/ui.ts`, `ui-renderer.ts` | Not connected to production consumers | Not implemented | Not implemented | Not implemented | `test/ui-core.test.js` | PARTIAL |
| Automated stability tests | `diagnostics.cjs` `leakCheck()`/`createResourceTracker()` | Not automated | Not implemented | Not implemented | Not implemented | None | PARTIAL |

## Test Evidence

**Unit/engine tests (`npm test`):**
- 916 total, 903 pass, 0 fail, 13 skip (skipped = live AI service tests)
- Key test files: `play-session.test.js`, `animation-state-machine.test.js`, `ik-retarget.test.js`, `character-controller.test.js`, `physics.test.js`, `recast-native.test.js`, `skinning.test.js`, `ozz.test.js`, `ai-registry.test.js`, `ai-tool-registry.test.js`

**Browser tests (`node --test test/*.browser.test.mjs` with `--test-concurrency=2`):**
- 67 total, 67 pass, 0 fail
- Key files: `play-character.browser.test.mjs` (Ozz skinned animation in Play), `play-mode.browser.test.mjs` (physics walk/jump/stop), `third-person.browser.test.mjs` (character on terrain), `ual-character.browser.test.mjs` (animation clips), `render.browser.test.mjs` (WebGL2 rendering), `gpu-quality.browser.test.mjs` (quality tiers), `input-adapter.browser.test.mjs` (input)

## Notes

- `VERIFIED` requires both working production integration AND passing automated tests. Features marked INTEGRATED have working production paths but lack dedicated automated tests covering the full workflow.
- Features marked PARTIAL have library-level implementations but lack editor UI, persistence, runtime behavior, or export integration.
- Features marked MISSING have no implementation.